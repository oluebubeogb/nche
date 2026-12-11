import { CircuitBreaker, evaluateStateless, isStaticAsset } from '@nche/engine'
import type { Decision, RequestContext, Ruleset } from '@nche/engine'
import { renderNotice } from '@nche/ui'
import { GuardClient, PlanCeilingError } from './client.ts'
import { GateKit, parseCookies } from './gatekit.ts'
import type { GateRequest, GateResponse } from './gatekit.ts'
import type { Transport } from './client.ts'

export interface NodeRequest {
  method?: string
  path?: string
  url?: string
  ip?: string
  headers: Record<string, string | string[] | undefined>
  socket?: { remoteAddress?: string }
  loginIdentifierHash?: string
  body?: unknown
  [Symbol.asyncIterator]?: () => AsyncIterator<unknown>
}

export interface NodeResponse {
  status(code: number): NodeResponse
  setHeader(name: string, value: string): NodeResponse
  send(body: string): void
}

export interface MiddlewareOptions {
  baseUrl?: string
  keyId: string
  secret: string
  timeoutMs?: number
  refreshMs?: number
  transport?: Transport
  layout?: (fragment: string, decision: Decision) => string
  onBlock?: (req: NodeRequest, res: NodeResponse, decision: Decision, fragment: string) => void
  onThrottle?: (req: NodeRequest, res: NodeResponse, decision: Decision, fragment: string) => void
  now?: () => number
  /** Paths that stay shut when no ruleset has ever loaded (lock/face pages fail closed). */
  closedPaths?: string[]
  /** CSP nonce for gate pages. */
  nonce?: (req: NodeRequest) => string | undefined
  /** Set false only for local http development. */
  secureCookies?: boolean
}

export function createMiddleware(options: MiddlewareOptions) {
  const baseUrl = options.baseUrl || process.env.NCHE_API_BASE_URL
  if (!baseUrl) throw new Error('Set NCHE_API_BASE_URL or pass baseUrl.')
  const client = new GuardClient({
    baseUrl,
    keyId: options.keyId,
    secret: options.secret,
    timeoutMs: options.timeoutMs ?? 300,
    transport: options.transport,
    now: options.now,
  })
  const breaker = new CircuitBreaker(5, 15_000)
  const raw = new WeakMap<GateRequest, NodeRequest>()
  const kit = new GateKit(client, {
    secret: options.secret,
    now: options.now,
    secureCookies: options.secureCookies,
    nonce: options.nonce ? (g) => options.nonce!(raw.get(g)!) : undefined,
    layout: options.layout ? (fragment, decision) => options.layout!(fragment, decision ?? { decision: 'block', status: 403, reason: 'gate' }) : undefined,
  })
  let ruleset: Ruleset | null = null
  let etag: string | undefined
  let fetchedAt = 0
  const refreshMs = options.refreshMs ?? 45_000

  return async function guard(req: NodeRequest, res: NodeResponse, next: (err?: unknown) => void): Promise<void> {
    const path = requestPath(req)
    if (isStaticAsset(path) && !path.endsWith('/c.js')) {
      next()
      return
    }
    try {
      ruleset = await loadRuleset()
    } catch {
      if (!ruleset) {
        const closed = (options.closedPaths || []).some((prefix) => path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`))
        failOpenOrClosed(closed ? ({ fail_mode: 'closed' } as Ruleset) : null, res, next)
        return
      }
    }
    const gateReq = await toGateRequest(req, path)
    raw.set(gateReq, req)
    if (path === `/${ruleset.ui_prefix}` || path.startsWith(`/${ruleset.ui_prefix}/`)) {
      const handled = await kit.route(ruleset, gateReq).catch(() => null)
      if (handled) send(res, handled)
      else next()
      return
    }
    const linked = await kit.link(ruleset, gateReq).catch(() => null)
    if (linked) {
      send(res, linked)
      return
    }
    const extras = kit.context(ruleset, gateReq)
    const context: RequestContext = { ...toContext(req, path), device_token: extras.device_token, grants: extras.grants, trusted: extras.trusted }
    const local = evaluateStateless(ruleset, context)
    let decision = local.decision
    if (local.remote && !decision) {
      if (breaker.isOpen(options.now?.())) {
        decision = failDecision(ruleset)
      } else {
        try {
          decision = await client.decide(context)
          breaker.success()
        } catch (error) {
          if (!(error instanceof PlanCeilingError)) breaker.failure(options.now?.())
          decision = failDecision(ruleset)
        }
      }
    } else if (decision && decision.decision !== 'allow') {
      void client.events([eventFrom(context, decision)]).catch(() => undefined)
    }
    if (extras.setCookies.length) appendCookies(res, extras.setCookies)
    if (!decision || decision.decision === 'allow') {
      next()
      return
    }
    if (decision.decision === 'challenge' || decision.decision === 'decoy') {
      send(res, kit.render(ruleset, gateReq, decision))
      return
    }
    const fragment = renderDecision(ruleset, decision)
    if (decision.decision === 'throttle' && options.onThrottle) {
      options.onThrottle(req, res, decision, fragment)
      return
    }
    if (options.onBlock) {
      options.onBlock(req, res, decision, fragment)
      return
    }
    const html = options.layout ? options.layout(fragment, decision) : document(fragment)
    res.status(decision.status)
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('cache-control', 'private, no-store')
    res.setHeader('x-robots-tag', 'noindex, nofollow')
    if (decision.retry_after_s) res.setHeader('retry-after', String(decision.retry_after_s))
    res.send(html)
  }

  async function loadRuleset(): Promise<Ruleset> {
    if (ruleset && (options.now ?? Date.now)() - fetchedAt < refreshMs) return ruleset
    const result = await client.ruleset(etag)
    fetchedAt = (options.now ?? Date.now)()
    if (result.notModified && ruleset) return ruleset
    if (!result.ruleset) {
      if (ruleset) return ruleset
      throw new Error('ruleset_unavailable')
    }
    etag = result.etag
    ruleset = result.ruleset
    return ruleset
  }

  function failOpenOrClosed(current: Ruleset | null, res: NodeResponse, next: (err?: unknown) => void): void {
    const mode = current?.fail_mode ?? 'open'
    if (mode === 'closed') {
      res.status(403)
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.setHeader('cache-control', 'private, no-store')
      res.send(document(renderNoticeSafe()))
      return
    }
    next()
  }
}

function appendCookies(res: NodeResponse, cookies: string[]): void {
  const target = res as NodeResponse & { getHeader?: (n: string) => unknown }
  const existing = target.getHeader?.('set-cookie')
  const list = Array.isArray(existing) ? existing.map(String) : existing ? [String(existing)] : []
  ;(res.setHeader as (n: string, v: string | string[]) => NodeResponse)('set-cookie', [...list, ...cookies])
}

function send(res: NodeResponse, out: GateResponse): void {
  res.status(out.status)
  for (const [name, value] of Object.entries(out.headers)) res.setHeader(name, value)
  if (out.cookies.length) appendCookies(res, out.cookies)
  res.send(out.body)
}

async function toGateRequest(req: NodeRequest, path: string): Promise<GateRequest> {
  const url = new URL(req.url || req.path || '/', 'http://local')
  let body: Record<string, unknown> | undefined
  if ((req.method || 'GET').toUpperCase() === 'POST') {
    if (req.body && typeof req.body === 'object') body = req.body as Record<string, unknown>
    else if (typeof req.body === 'string') body = parseBody(req.body, headerValue(req, 'content-type'))
    else if (req[Symbol.asyncIterator]) {
      let size = 0
      const chunks: Buffer[] = []
      for await (const chunk of req as AsyncIterable<Buffer | string>) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
        size += buf.length
        if (size > 4 * 1024 * 1024) break
        chunks.push(buf)
      }
      body = parseBody(Buffer.concat(chunks).toString('utf8'), headerValue(req, 'content-type'))
    }
  }
  return {
    method: (req.method || 'GET').toUpperCase(),
    path,
    query: url.searchParams,
    ip: req.ip || req.socket?.remoteAddress || '',
    header: (name) => headerValue(req, name),
    cookies: parseCookies(headerValue(req, 'cookie')),
    body,
  }
}

export function parseBody(text: string, contentType: string): Record<string, unknown> | undefined {
  if (!text) return undefined
  if (contentType.includes('application/json')) {
    try { const parsed = JSON.parse(text); return parsed && typeof parsed === 'object' ? parsed : undefined } catch { return undefined }
  }
  const out: Record<string, unknown> = {}
  for (const [key, value] of new URLSearchParams(text)) {
    if (key.endsWith('[]')) ((out[key] as string[] | undefined) ?? (out[key] = [] as string[]) as string[]).push(value)
    else out[key] = value
  }
  return out
}

function failDecision(ruleset: Ruleset): Decision {
  if (ruleset.fail_mode === 'closed') {
    return { decision: 'block', status: 403, reason: 'fail_closed', config_version: ruleset.config_version }
  }
  return { decision: 'allow', status: 200, reason: 'fail_open', config_version: ruleset.config_version }
}

function renderDecision(ruleset: Ruleset, decision: Decision): string {
  const locale = ruleset.messages.en || {}
  const throttle = decision.decision === 'throttle'
  return renderNotice({
    kind: throttle ? 'throttle' : 'block',
    title: locale[throttle ? 'throttle.title' : 'block.title'] || (throttle ? 'Slow down' : 'Request blocked'),
    body: locale[throttle ? 'throttle.body' : 'block.body'] || (throttle ? 'Too many requests. Try again in {retry_after} seconds.' : 'This request was not accepted.'),
    classPrefix: ruleset.class_prefix || 'x',
    classes: {
      card: ruleset.ui_classes.card,
      heading: ruleset.ui_classes.heading,
      body: ruleset.ui_classes.body,
    },
    theme: ruleset.theme,
    retryAfter: decision.retry_after_s,
    siteName: ruleset.site_name,
  })
}

function renderNoticeSafe(): string {
  return renderNotice({ kind: 'block', title: 'Request blocked', body: 'This request was not accepted.' })
}

function document(fragment: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${fragment}</body></html>`
}

function requestPath(req: NodeRequest): string {
  const raw = req.path || req.url || '/'
  const path = raw.split('?')[0] || '/'
  return path.startsWith('/') ? path : `/${path}`
}

function headerValue(req: NodeRequest, name: string): string {
  const value = req.headers[name] ?? req.headers[name.toLowerCase()]
  if (Array.isArray(value)) return value[0] || ''
  return value || ''
}

function toContext(req: NodeRequest, path: string): RequestContext {
  const country = headerValue(req, 'cf-ipcountry') || headerValue(req, 'x-country')
  return {
    ip: req.ip || req.socket?.remoteAddress || '',
    method: (req.method || 'GET').toUpperCase(),
    path,
    headers: {
      'user-agent': headerValue(req, 'user-agent'),
      'accept-language': headerValue(req, 'accept-language'),
      referer: headerValue(req, 'referer'),
    },
    country: country || undefined,
    login_identifier_hash: req.loginIdentifierHash,
  }
}

function eventFrom(context: RequestContext, decision: Decision): Record<string, unknown> {
  return {
    decision: decision.decision,
    reason: decision.reason,
    path: context.path,
    country: context.country,
    ua_class: String(decision.signals?.bot_category || 'browser'),
    rule_id: decision.rule_id,
    ip: context.ip,
  }
}

export function reportLogin(req: NodeRequest, identifier: string): void {
  req.loginIdentifierHash = identifier
}
