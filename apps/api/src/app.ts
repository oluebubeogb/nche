import { createHash } from 'node:crypto'
import { evaluate, safeEqualHex, sha256Hex, signRequest, subjectKey } from '@nche/engine'
import type { BotSignature, Decision, RequestContext, Ruleset } from '@nche/engine'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { verifySearchBot } from './dns.ts'
import type { FaceProvider } from './face.ts'
import { registerGates, safeEqualString } from './gates.ts'
import type { Auth } from './gates.ts'
import { registerInternal } from './internal.ts'
import { hmacIp, truncateIp } from './crypto.ts'
import { prefixedId } from './ids.ts'
import type { Store } from './store.ts'

interface BuildOptions {
  store: Store
  master: Buffer
  keyId?: string
  now?: () => number
  verifyBot?: (bot: BotSignature, ip: string) => Promise<boolean>
  logger?: false | { level: string; stream: { write: (chunk: string) => void } }
  face?: FaceProvider | null
  edgeSecret?: string
  lockFloorMs?: number
  sleep?: (ms: number) => Promise<void>
  faceMonthlyCap?: number
  faceDailySiteCap?: number
  faceThreshold?: number
}

type RawRequest = FastifyRequest & { rawBody?: string }

export interface GuardApp extends FastifyInstance {
  dropSite: (siteId: string) => void
}

const decideBody = {
  type: 'object',
  additionalProperties: false,
  required: ['ip', 'method', 'path'],
  properties: {
    ip: { type: 'string', minLength: 2, maxLength: 80 },
    method: { type: 'string', minLength: 3, maxLength: 10 },
    path: { type: 'string', minLength: 1, maxLength: 512 },
    headers: {
      type: 'object',
      additionalProperties: false,
      properties: {
        'user-agent': { type: 'string', maxLength: 512 },
        'accept-language': { type: 'string', maxLength: 200 },
        referer: { type: 'string', maxLength: 512 },
      },
    },
    device_token: { type: 'string', maxLength: 128 },
    country: { type: 'string', maxLength: 2 },
    login_identifier_hash: { type: 'string', maxLength: 128 },
    trusted: { type: 'boolean' },
    grants: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['m', 'g', 'sc'],
        properties: { m: { type: 'string', enum: ['ok', 'duress'] }, g: { type: 'string', maxLength: 16 }, sc: { type: 'string', maxLength: 200 } },
      },
    },
  },
} as const

const eventsBody = {
  type: 'object',
  additionalProperties: false,
  required: ['events'],
  properties: {
    events: {
      type: 'array',
      maxItems: 50,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['decision', 'path'],
        properties: {
          decision: { type: 'string', enum: ['allow', 'block', 'throttle', 'challenge', 'decoy'] },
          reason: { type: 'string', maxLength: 64 },
          path: { type: 'string', maxLength: 512 },
          country: { type: 'string', maxLength: 2 },
          ua_class: { type: 'string', maxLength: 64 },
          rule_id: { type: 'string', maxLength: 40 },
          ip: { type: 'string', maxLength: 80 },
          latency_ms: { type: 'integer', minimum: 0, maximum: 60000 },
        },
      },
    },
  },
} as const

const loginBody = {
  type: 'object',
  additionalProperties: false,
  required: ['ip', 'success'],
  properties: {
    ip: { type: 'string', minLength: 2, maxLength: 80 },
    success: { type: 'boolean' },
    identifier_hash: { type: 'string', maxLength: 128 },
  },
} as const

export async function buildApp(options: BuildOptions): Promise<GuardApp> {
  const app = (Fastify as unknown as (opts: Record<string, unknown>) => FastifyInstance)({
    logger: options.logger === false ? false : options.logger ?? { level: process.env.LOG_LEVEL || 'info' },
    disableRequestLogging: true,
    bodyLimit: Number(process.env.API_BODY_LIMIT || 32768),
    genReqId: () => prefixedId('req'),
    ajv: { customOptions: { removeAdditional: false, allErrors: false } },
  }) as unknown as GuardApp
  const cache = new Map<string, { at: number; ruleset: Ruleset }>()
  app.dropSite = (siteId: string) => cache.delete(siteId)
  const now = () => options.now?.() ?? Date.now()
  const keyId = options.keyId || process.env.NCHE_KEY_ID || 'k1'

  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8')
    ;(req as RawRequest).rawBody = text
    if (!text) {
      done(null, {})
      return
    }
    try {
      done(null, JSON.parse(text) as unknown)
    } catch (error) {
      done(error as Error, undefined)
    }
  })

  app.setErrorHandler((err, req, reply) => {
    const error = err as { validation?: unknown; statusCode?: number }
    const validation = !!error.validation
    const status = validation ? 400 : error.statusCode || 500
    reply.status(status).send({
      error: {
        code: validation ? 'invalid_request' : 'error',
        message: validation ? 'Request does not match the schema.' : 'Request failed.',
      },
      request_id: req.id,
    })
  })

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id)
  })
  app.addHook('onSend', async (_req, reply) => {
    reply.header('server', 'web')
  })
  app.addHook('onResponse', async (req, reply) => {
    req.log.info({
      request_id: req.id,
      method: req.method,
      path: requestPath(req.url),
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    })
  })

  app.get('/health', async () => ({ ok: true }))
  app.get('/ready', async (_req, reply) => {
    const status = await options.store.ready()
    if (!status.db || !status.redis) return reply.code(503).send({ ok: false, ...status })
    return { ok: true, ...status }
  })

  app.get('/v1/ruleset', async (req, reply) => {
    const auth = await guard(req, reply)
    if (!auth) return
    const ruleset = await loadRuleset(auth.siteId)
    if (!ruleset) return inactive(reply, req.id)
    const tag = etagFor(ruleset)
    reply.header('etag', tag)
    reply.header('cache-control', 'private, max-age=30')
    if (header(req, 'if-none-match') === tag) return reply.code(304).send()
    void options.store.touchKey(auth.keyId)
    return ruleset
  })

  app.post('/v1/decide', { schema: { body: decideBody } }, async (req, reply) => {
    const started = now()
    const auth = await guard(req, reply)
    if (!auth) return
    const ruleset = await loadRuleset(auth.siteId)
    if (!ruleset) return inactive(reply, req.id)
    const body = req.body as {
      ip: string
      method: string
      path: string
      headers?: Record<string, string>
      device_token?: string
      country?: string
      login_identifier_hash?: string
      trusted?: boolean
      grants?: Array<{ m: 'ok' | 'duress'; g: string; sc: string }>
    }
    const used = await options.store.incrementUsage(auth.siteId, period(now()), 1)
    if (ruleset.plan_ceiling > 0 && used > ruleset.plan_ceiling) {
      return reply.code(402).send({
        error: { code: 'plan_ceiling', message: 'Monthly decision ceiling reached.' },
        request_id: req.id,
      })
    }
    const context: RequestContext = {
      ip: body.ip,
      method: body.method.toUpperCase(),
      path: body.path.split('?')[0],
      headers: {
        'user-agent': body.headers?.['user-agent'] || '',
        'accept-language': body.headers?.['accept-language'] || '',
        referer: body.headers?.referer || '',
      },
      country: body.country || undefined,
      device_token: body.device_token,
      login_identifier_hash: body.login_identifier_hash,
      trusted: body.trusted,
      grants: body.grants,
      now_ms: now(),
    }
    const decision = await evaluate(ruleset, context, {
      consumeRate: (rule, subject) => options.store.consumeRate(
        `rl:${ruleset.site_id}:${rule.id}:${subjectKey(subject)}`,
        Number(rule.config.limit ?? 60),
        Number(rule.config.window_s ?? 60) * 1000,
        now(),
      ),
      loginLocked: (_rule, ident, ip) => options.store.loginStatus(ruleset.site_id, ident, ip),
      verifyBot: options.verifyBot ?? verifySearchBot,
    })
    await record(options, ruleset, context, decision, req.id, now() - started, keyId)
    void options.store.touchKey(auth.keyId)
    if (decision.retry_after_s) reply.header('retry-after', String(decision.retry_after_s))
    return compact({ request_id: req.id, ...decision })
  })

  app.post('/v1/events', { schema: { body: eventsBody } }, async (req, reply) => {
    const auth = await guard(req, reply)
    if (!auth) return
    const ruleset = await loadRuleset(auth.siteId)
    if (!ruleset) return inactive(reply, req.id)
    const body = req.body as { events: Array<Record<string, unknown>> }
    await options.store.incrementUsage(auth.siteId, period(now()), body.events.length)
    for (const event of body.events) {
      const decision = String(event.decision)
      const context: RequestContext = {
        ip: String(event.ip || ''),
        method: 'GET',
        path: String(event.path || '/').split('?')[0],
        headers: {},
        country: event.country ? String(event.country) : undefined,
      }
      await record(options, ruleset, context, {
        decision: decision as Decision['decision'],
        status: decision === 'block' ? 403 : decision === 'throttle' ? 429 : 200,
        reason: String(event.reason || 'local'),
        rule_id: event.rule_id ? String(event.rule_id) : undefined,
        signals: { bot_category: event.ua_class || 'browser' },
      }, prefixedId('req'), Number(event.latency_ms || 0), keyId)
    }
    return { ok: true }
  })

  app.post('/v1/login/report', { schema: { body: loginBody } }, async (req, reply) => {
    const auth = await guard(req, reply)
    if (!auth) return
    const ruleset = await loadRuleset(auth.siteId)
    if (!ruleset) return inactive(reply, req.id)
    const body = req.body as { ip: string; success: boolean; identifier_hash?: string }
    const rule = ruleset.rules.find((item) => item.enabled && item.type === 'login_guard')
    await options.store.recordLogin(auth.siteId, body.identifier_hash, body.ip, body.success, {
      maxFailures: Number(rule?.config.max_failures ?? 5),
      windowS: Number(rule?.config.window_s ?? 900),
      lockoutS: Number(rule?.config.lockout_s ?? 900),
      ipMaxFailures: Number(rule?.config.ip_max_failures ?? 20),
    })
    return { ok: true }
  })

  async function loadRuleset(siteId: string): Promise<Ruleset | null> {
    const hit = cache.get(siteId)
    if (hit && now() - hit.at < 30_000) return hit.ruleset
    const ruleset = await options.store.getRuleset(siteId)
    if (!ruleset) {
      cache.delete(siteId)
      return null
    }
    cache.set(siteId, { at: now(), ruleset })
    return ruleset
  }

  async function guard(req: FastifyRequest, reply: FastifyReply): Promise<Auth | null> {
    const ip = (req.ip || '').replace('::ffff:', '')
    const limit = await options.store.preauth(ip || 'unknown', now())
    if (!limit.allowed) {
      reply.code(429).header('retry-after', String(limit.retryAfterS)).send({
        error: { code: 'slow_down', message: 'Too many requests.' },
        request_id: req.id,
      })
      return null
    }
    const auth = await authenticate(req as RawRequest, options.store, now(), options.edgeSecret)
    if ('error' in auth) {
      reply.code(401).send({ error: { code: auth.error, message: 'Request could not be authenticated.' }, request_id: req.id })
      return null
    }
    return auth
  }

  registerGates(app, {
    store: options.store,
    master: options.master,
    keyId,
    now,
    face: options.face ?? null,
    loadRuleset,
    guard,
    lockFloorMs: options.lockFloorMs,
    sleep: options.sleep,
    faceThreshold: options.faceThreshold,
    faceMonthlyCap: options.faceMonthlyCap,
    faceDailySiteCap: options.faceDailySiteCap,
  })
  registerInternal(app, { store: options.store, master: options.master, now, loadRuleset, edgeSecret: options.edgeSecret })

  return app
}

async function authenticate(req: RawRequest, store: Store, nowMs: number, edgeSecret?: string): Promise<Auth | { error: string }> {
  const path = requestPath(req.url)
  const edgeKey = header(req, 'x-edge-key')
  if (edgeKey) {
    if (!edgeSecret || edgeSecret.length < 24 || !safeEqualString(edgeKey, edgeSecret)) return { error: 'unknown_key' }
    const host = header(req, 'x-edge-host').toLowerCase()
    const row = host ? await store.hostname(host) : null
    if (!row || !row.verified || !row.active || !row.siteActive) return { error: 'unknown_host' }
    return { siteId: row.siteId, keyId: 'edge', secret: edgeSecret }
  }
  const keyId = header(req, 'x-key-id')
  const timestamp = header(req, 'x-timestamp')
  const signature = header(req, 'x-signature')
  if (keyId && timestamp && signature) {
    const key = await store.getKey(keyId)
    if (!key || key.kind !== 'secret') return { error: 'unknown_key' }
    const ts = Number(timestamp)
    if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > 300) return { error: 'timestamp_skew' }
    const expected = signRequest(key.secret, ts, req.method, path, req.rawBody ?? '')
    if (!safeEqualHex(expected, signature)) return { error: 'bad_signature' }
    return { siteId: key.siteId, keyId: key.keyId, secret: key.secret }
  }
  const authorization = header(req, 'authorization')
  if (req.method === 'GET' && path === '/v1/ruleset' && authorization.toLowerCase().startsWith('bearer ')) {
    const key = await store.getKeyBySecret(authorization.slice(7).trim())
    if (!key) return { error: 'unknown_key' }
    return { siteId: key.siteId, keyId: key.keyId, secret: key.secret }
  }
  return { error: 'unauthorized' }
}

async function record(
  options: BuildOptions,
  ruleset: Ruleset,
  context: RequestContext,
  decision: Decision,
  requestId: string,
  latencyMs: number,
  keyId: string,
): Promise<void> {
  const minute = new Date().toISOString().slice(0, 16) + ':00.000Z'
  await options.store.addRollup(ruleset.site_id, minute, decision.decision)
  if (!keepEvent(decision.decision, requestId)) return
  const keepFullIp = decision.decision === 'block' || decision.decision === 'throttle'
  await options.store.writeEvents([{
    id: prefixedId('evt'),
    siteId: ruleset.site_id,
    ts: new Date().toISOString(),
    kind: 'decision',
    decision: decision.decision,
    reason: decision.reason,
    ruleId: decision.rule_id ?? null,
    path: context.path.split('?')[0],
    ipTrunc: truncateIp(context.ip),
    ipHmac: hmacIp(options.master, keyId, ruleset.site_id, context.ip),
    ipFull: keepFullIp ? context.ip : null,
    country: context.country || null,
    uaClass: String(decision.signals?.bot_category || 'browser'),
    latencyMs: Math.max(0, Math.round(latencyMs)),
    requestId,
  }])
}

function keepEvent(decision: string, requestId: string): boolean {
  if (decision !== 'allow') return true
  const sample = Number.parseInt(createHash('sha256').update(requestId).digest('hex').slice(0, 8), 16)
  return sample % 100 === 0
}

function etagFor(ruleset: Ruleset): string {
  return `W/"${ruleset.config_version}-${sha256Hex(JSON.stringify(ruleset.bots)).slice(0, 12)}"`
}

function period(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 7)
}

function requestPath(url: string): string {
  const query = url.indexOf('?')
  return query === -1 ? url : url.slice(0, query)
}

function header(req: FastifyRequest, name: string): string {
  const value = req.headers[name]
  if (Array.isArray(value)) return value[0] || ''
  return value || ''
}

function inactive(reply: FastifyReply, requestId: string) {
  return reply.code(403).send({ error: { code: 'site_inactive', message: 'This site is not active.' }, request_id: requestId })
}

function compact(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined))
}
