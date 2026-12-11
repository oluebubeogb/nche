import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import {
  deviceHash, grantKey, isLocked, issueChallenge, issuePass, readPass, recordFailure, recordSuccess, riskScore,
  roundOne, roundTwo, sealGrant, sign, subjectHash, unsign, verifySolution,
} from '@nche/engine'
import type { ClientSignals, Grant, RoundOne, Ruleset } from '@nche/engine'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { decryptString, deriveKey, encryptString } from './crypto.ts'
import { bestMatch, FACE_PROMPTS, FaceError, framesLookLive } from './face.ts'
import type { FaceProvider } from './face.ts'
import type { Store } from './store.ts'

export interface Auth {
  siteId: string
  keyId: string
  secret: string
}

export interface GateOptions {
  store: Store
  master: Buffer
  keyId: string
  now: () => number
  face: FaceProvider | null
  loadRuleset: (siteId: string) => Promise<Ruleset | null>
  guard: (req: FastifyRequest, reply: FastifyReply) => Promise<Auth | null>
  /** Minimum time for every lock response, ms. */
  lockFloorMs?: number
  sleep?: (ms: number) => Promise<void>
  faceThreshold?: number
  faceDailySiteCap?: number
  faceMonthlyCap?: number
  edgeSecret?: string
}

const str = (max: number) => ({ type: 'string', maxLength: max }) as const

const lockBody = {
  type: 'object',
  additionalProperties: false,
  required: ['ip', 'rule_id', 'round', 'codes'],
  properties: {
    ip: { type: 'string', minLength: 2, maxLength: 80 },
    device_token: str(128),
    rule_id: str(64),
    round: { type: 'integer', enum: [1, 2] },
    codes: { type: 'array', maxItems: 8, items: str(512) },
    state: str(4096),
    pass: str(1024),
    face_grant: { type: 'boolean' },
  },
} as const

const signalsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    webdriver: { type: 'boolean' }, languages: { type: 'integer' }, plugins: { type: 'integer' }, mobile: { type: 'boolean' },
    screen_w: { type: 'integer' }, screen_h: { type: 'integer' }, outer_w: { type: 'integer' }, fill_ms: { type: 'integer' },
    pointer_events: { type: 'integer' }, key_events: { type: 'integer' }, touch: { type: 'boolean' }, tz_offset: { type: 'integer' },
    headless_hint: { type: 'boolean' },
  },
} as const

const captchaChallengeBody = {
  type: 'object',
  additionalProperties: false,
  required: ['ip'],
  properties: {
    ip: { type: 'string', minLength: 2, maxLength: 80 },
    device_token: str(128),
    user_agent: str(512),
    accept_language: str(200),
    signals: signalsSchema,
  },
} as const

const captchaVerifyBody = {
  type: 'object',
  additionalProperties: false,
  required: ['token', 'ip'],
  properties: {
    token: str(2048),
    ip: { type: 'string', minLength: 2, maxLength: 80 },
    nonce: str(64),
    answer: str(32),
    device_token: str(128),
    scope: str(200),
  },
} as const

const passBody = { type: 'object', additionalProperties: false, required: ['pass'], properties: { pass: str(1024) } } as const

const linkBody = {
  type: 'object',
  additionalProperties: false,
  required: ['token', 'ip'],
  properties: { token: str(200), ip: { type: 'string', minLength: 2, maxLength: 80 }, device_token: str(128) },
} as const

const faceChallengeBody = {
  type: 'object',
  additionalProperties: false,
  required: ['ip', 'pass'],
  properties: { ip: { type: 'string', minLength: 2, maxLength: 80 }, device_token: str(128), pass: str(1024) },
} as const

const faceVerifyBody = {
  type: 'object',
  additionalProperties: false,
  required: ['ip', 'challenge', 'image', 'frames', 'rule_id'],
  properties: {
    ip: { type: 'string', minLength: 2, maxLength: 80 },
    device_token: str(128),
    challenge: str(2048),
    image: str(700_000),
    frames: { type: 'array', minItems: 3, maxItems: 8, items: str(4096) },
    rule_id: str(64),
  },
} as const

const faceEnrolBody = {
  type: 'object',
  additionalProperties: false,
  required: ['ip', 'invite', 'consent', 'images'],
  properties: {
    ip: { type: 'string', minLength: 2, maxLength: 80 },
    invite: str(200),
    consent: {
      type: 'object',
      additionalProperties: false,
      required: ['accepted', 'version'],
      properties: { accepted: { type: 'boolean' }, version: str(40), text_sha256: str(64), user_agent: str(300) },
    },
    images: { type: 'array', minItems: 2, maxItems: 5, items: str(700_000) },
  },
} as const

const panicBody = {
  type: 'object',
  additionalProperties: false,
  required: ['on'],
  properties: { on: { type: 'boolean' }, mode: { type: 'string', enum: ['block', 'decoy'] } },
} as const

export function period(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 7)
}

function day(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

function h(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32)
}

export function registerGates(app: FastifyInstance, o: GateOptions): void {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const floor = o.lockFloorMs ?? 350
  const faceThreshold = o.faceThreshold ?? 0.3
  const bigBody = { bodyLimit: 4 * 1024 * 1024 }

  async function pad(started: number, minMs = floor): Promise<void> {
    const spent = Date.now() - started
    const wait = minMs + randomInt(0, 25) - spent
    if (wait > 0) await sleep(wait)
  }

  function captchaKey(auth: Auth): Buffer {
    return deriveKey(o.master, o.keyId, `captcha:${auth.siteId}`)
  }

  function grantFor(auth: Auth, ruleset: Ruleset, partial: Pick<Grant, 'm' | 'g' | 'sc'> & { d?: string; ttl?: number }): string {
    const grant: Grant = {
      s: auth.siteId,
      k: auth.keyId,
      m: partial.m,
      g: partial.g,
      sc: partial.sc,
      d: partial.d,
      e: Math.floor(o.now() / 1000) + (partial.ttl ?? ruleset.grant_ttl_s ?? 43200),
      ep: ruleset.grant_epoch ?? 1,
    }
    return sealGrant(grantKey(auth.secret, auth.siteId), grant)
  }

  async function context(req: FastifyRequest, reply: FastifyReply): Promise<{ auth: Auth; ruleset: Ruleset } | null> {
    const auth = await o.guard(req, reply)
    if (!auth) return null
    const ruleset = await o.loadRuleset(auth.siteId)
    if (!ruleset) {
      reply.code(403).send({ error: { code: 'site_inactive', message: 'This site is not active.' }, request_id: req.id })
      return null
    }
    return { auth, ruleset }
  }

  // ---------------------------------------------------------------- captcha
  app.post('/v1/captcha/challenge', { schema: { body: captchaChallengeBody } }, async (req, reply) => {
    const ctx = await context(req, reply)
    if (!ctx) return
    const body = req.body as { ip: string; device_token?: string; user_agent?: string; accept_language?: string; signals?: ClientSignals }
    const recent = await o.store.bump(`cap:n:${ctx.auth.siteId}:${h(body.device_token || body.ip)}:${Math.floor(o.now() / 600_000)}`, 900)
    if (recent > 40) return reply.code(429).header('retry-after', '120').send({ error: { code: 'slow_down', message: 'Too many challenges.' }, request_id: req.id })
    const risk = riskScore({ signals: body.signals, userAgent: body.user_agent, acceptLanguage: body.accept_language, recentChallenges: recent })
    const issued = issueChallenge(captchaKey(ctx.auth), ctx.auth.siteId, risk.score, o.now())
    return {
      token: issued.token,
      salt: issued.challenge.salt,
      bits: issued.challenge.bits,
      exp: issued.challenge.exp,
      puzzle: issued.puzzle ?? null,
      risk: risk.score,
    }
  })

  app.post('/v1/captcha/verify', { schema: { body: captchaVerifyBody } }, async (req, reply) => {
    const ctx = await context(req, reply)
    if (!ctx) return
    const body = req.body as { token: string; ip: string; nonce?: string; answer?: string; device_token?: string; scope?: string }
    const key = captchaKey(ctx.auth)
    const result = verifySolution(key, body.token, ctx.auth.siteId, { nonce: body.nonce, answer: body.answer }, o.now())
    if (!result.ok) return { ok: false, reason: result.reason }
    if (!(await o.store.once(`cap:c:${result.challenge.id}`, 300))) return { ok: false, reason: 'replayed' }
    await o.store.addUsage(ctx.auth.siteId, period(o.now()), 'captcha_solves', 1)
    const pass = issuePass(key, ctx.auth.siteId, result.challenge.p ? 'puzzle' : 'pow', o.now(), 300)
    const grant = grantFor(ctx.auth, ctx.ruleset, { m: 'ok', g: 'captcha', sc: 'site', d: deviceHash(body.device_token), ttl: 1800 })
    return { ok: true, pass: pass.token, exp: pass.pass.exp, grant, grant_ttl_s: 1800 }
  })

  app.post('/v1/captcha/redeem', { schema: { body: passBody } }, async (req, reply) => {
    const ctx = await context(req, reply)
    if (!ctx) return
    const pass = readPass(captchaKey(ctx.auth), (req.body as { pass: string }).pass, ctx.auth.siteId, o.now())
    if (!pass) return { ok: false }
    const fresh = await o.store.once(`cap:p:${pass.id}`, 600)
    return { ok: fresh }
  })

  // ---------------------------------------------------------------- multi-key lock
  app.post('/v1/lock/attempt', { schema: { body: lockBody } }, async (req, reply) => {
    const started = Date.now()
    const ctx = await context(req, reply)
    if (!ctx) return
    const body = req.body as { ip: string; device_token?: string; rule_id: string; round: 1 | 2; codes: string[]; state?: string; pass?: string; face_grant?: boolean }
    const { auth, ruleset } = ctx
    const now = o.now()
    const rule = ruleset.rules.find((item) => item.id === body.rule_id && item.type === 'lock' && item.enabled)
    const bundle = rule && ruleset.features?.lock !== false ? await o.store.getLock(auth.siteId, body.rule_id) : null
    const subject = subjectHash(body.device_token, body.ip)
    const purpose = `lock_state:${auth.siteId}`
    const back = async (payload: Record<string, unknown>) => {
      await pad(started)
      return payload
    }
    if (!bundle) {
      // Fail closed. Same shape as a normal round so nothing leaks.
      roundOne([], body.codes, { windowSeconds: 120, maxFailures: 4, lockSteps: [], minBoxes: 2 }, [], now)
      return back(body.round === 1 ? { next: 2, state: encryptString(o.master, o.keyId, purpose, JSON.stringify({ x: randomBytes(8).toString('hex') })) } : { next: 1 })
    }
    if (body.round === 1) {
      const first = roundOne(bundle.keys, body.codes, bundle.settings, bundle.recovery, now)
      const spike = (await o.store.peek(`lk:sitefail:${auth.siteId}:${Math.floor(now / 600_000)}`)) >= 30
      let passOk = true
      if (spike) {
        const pass = body.pass ? readPass(captchaKey(auth), body.pass, auth.siteId, now) : null
        passOk = !!pass && (await o.store.once(`cap:p:${pass.id}`, 600))
      }
      const state = encryptString(o.master, o.keyId, purpose, JSON.stringify({ r1: passOk ? first : null, sub: subject, rule: body.rule_id, exp: now + 10 * 60_000 }))
      return back({ next: 2, state })
    }
    let first: RoundOne | null = null
    try {
      const parsed = JSON.parse(decryptString(o.master, purpose, body.state || '')) as { r1: RoundOne | null; sub: string; rule: string; exp: number }
      if (parsed.sub === subject && parsed.rule === body.rule_id && parsed.exp > now) first = parsed.r1
    } catch {
      first = null
    }
    const outcome = roundTwo(bundle.keys, body.codes, first, bundle.settings, bundle.recovery, now)
    const prior = await o.store.getSubject(auth.siteId, subject)
    const ipKey = `lk:ip:${auth.siteId}:${h(body.ip)}:${Math.floor(now / 3_600_000)}`
    const ipLocked = (await o.store.peek(ipKey)) >= 12
    const locked = isLocked(prior, now) || ipLocked
    const dev = deviceHash(body.device_token)
    const trusted = !!body.face_grant || (!!dev && (ruleset.trusted_devices ?? []).includes(dev))

    if (outcome.duress) {
      await o.store.queueAlert(auth.siteId, 'duress', 'A duress code was used on a locked page.', { scope: bundle.scope })
      const grant = grantFor(auth, ruleset, { m: 'duress', g: 'lock', sc: bundle.scope, d: dev, ttl: bundle.grantTtlS })
      return back({ next: 'open', grant, grant_ttl_s: bundle.grantTtlS })
    }
    let success = outcome.success && !locked
    if (success && outcome.burn.length) success = await o.store.burnSteps(outcome.burn)
    if (success && outcome.recoveryUsed.length) success = await o.store.useRecovery(outcome.recoveryUsed)
    if (success) {
      await o.store.putSubject(auth.siteId, subject, recordSuccess(prior, now))
      if (dev) {
        const seen = await o.store.seeDevice(auth.siteId, dev, 'lock')
        if (seen === 'new') await o.store.queueAlert(auth.siteId, 'new_device', 'A new device opened a locked page. Approve it in the dashboard to trust it.', { scope: bundle.scope })
      }
      if (outcome.recoveryUsed.length) await o.store.queueAlert(auth.siteId, 'recovery_used', 'A recovery code was used. Re-enrol the lost authenticator.', { count: outcome.recoveryUsed.length })
      const grant = grantFor(auth, ruleset, { m: 'ok', g: 'lock', sc: bundle.scope, d: dev, ttl: bundle.grantTtlS })
      return back({ next: 'open', grant, grant_ttl_s: bundle.grantTtlS })
    }
    if (!trusted) {
      const next = recordFailure(prior, bundle.settings, now)
      await o.store.putSubject(auth.siteId, subject, next)
      await o.store.bump(ipKey, 3600)
      if (next.lockedUntil > now && !isLocked(prior, now)) {
        await o.store.queueAlert(auth.siteId, 'lockout', `A visitor was locked out after repeated failed attempts (level ${next.level}).`, { level: next.level })
      }
      const siteFails = await o.store.bump(`lk:sitefail:${auth.siteId}:${Math.floor(now / 600_000)}`, 900)
      if (siteFails === 30) await o.store.queueAlert(auth.siteId, 'lock_spike', 'Failed lock attempts are spiking. Proof-of-work is now required before the lock.', {})
    }
    return back({ next: 1 })
  })

  // ---------------------------------------------------------------- one-time links
  app.post('/v1/links/redeem', { schema: { body: linkBody } }, async (req, reply) => {
    const started = Date.now()
    const ctx = await context(req, reply)
    if (!ctx) return
    const body = req.body as { token: string; ip: string; device_token?: string }
    const tries = await o.store.bump(`lnk:${ctx.auth.siteId}:${h(body.ip)}:${Math.floor(o.now() / 600_000)}`, 900)
    if (tries > 20 || ctx.ruleset.features?.links === false) {
      await pad(started, 150)
      return { ok: false }
    }
    const link = await o.store.redeemLink(ctx.auth.siteId, h64(body.token), o.now())
    await pad(started, 150)
    if (!link) return { ok: false }
    const grant = grantFor(ctx.auth, ctx.ruleset, { m: 'ok', g: 'link', sc: link.scope, d: deviceHash(body.device_token) })
    return { ok: true, grant, scope: link.scope, grant_ttl_s: ctx.ruleset.grant_ttl_s ?? 43200 }
  })

  // ---------------------------------------------------------------- face gate
  function faceKey(auth: Auth): Buffer {
    return deriveKey(o.master, o.keyId, `face:${auth.siteId}`)
  }

  app.post('/v1/face/challenge', { schema: { body: faceChallengeBody } }, async (req, reply) => {
    const ctx = await context(req, reply)
    if (!ctx) return
    const { auth, ruleset } = ctx
    const body = req.body as { ip: string; device_token?: string; pass: string }
    if (!ruleset.features?.face) return { ok: false, reason: 'not_available' }
    // Proof-of-work first: an attacker must not be able to burn the provider quota.
    const pass = readPass(captchaKey(auth), body.pass, auth.siteId, o.now())
    if (!pass || !(await o.store.once(`cap:p:${pass.id}`, 600))) return { ok: false, reason: 'captcha_required' }
    const limited = await faceLimited(auth.siteId, body.ip, body.device_token)
    if (limited) return { ok: false, reason: 'limited' }
    const prompt = FACE_PROMPTS[randomInt(0, FACE_PROMPTS.length)]
    const challenge = sign(faceKey(auth), { id: randomBytes(12).toString('base64url'), site: auth.siteId, prompt, iat: o.now(), exp: o.now() + 90_000, dev: deviceHash(body.device_token) || '' })
    return { ok: true, challenge, prompt }
  })

  async function faceLimited(siteId: string, ip: string, device?: string): Promise<boolean> {
    const d = day(o.now())
    const perDevice = await o.store.bump(`fc:d:${siteId}:${h(device || ip)}:${d}`, 90_000)
    const perIp = await o.store.bump(`fc:i:${siteId}:${h(ip)}:${d}`, 90_000)
    const perSite = await o.store.bump(`fc:s:${siteId}:${d}`, 90_000)
    return perDevice > 6 || perIp > 12 || perSite > (o.faceDailySiteCap ?? 200)
  }

  app.post('/v1/face/verify', { ...bigBody, schema: { body: faceVerifyBody } }, async (req, reply) => {
    const started = Date.now()
    const ctx = await context(req, reply)
    if (!ctx) return
    const { auth, ruleset } = ctx
    const body = req.body as { ip: string; device_token?: string; challenge: string; image: string; frames: string[]; rule_id: string }
    const decoy = async () => {
      await pad(started, 600)
      return { next: 'decoy' }
    }
    const rule = ruleset.rules.find((item) => item.id === body.rule_id && item.type === 'face' && item.enabled)
    if (!rule || !ruleset.features?.face) return decoy()
    const challenge = unsign<{ id: string; site: string; prompt: string; iat: number; exp: number; dev: string }>(faceKey(auth), body.challenge)
    const now = o.now()
    if (!challenge || challenge.site !== auth.siteId || challenge.exp < now || challenge.dev !== (deviceHash(body.device_token) || '')) return decoy()
    if (now - challenge.iat < 1200) return decoy()
    if (!(await o.store.once(`fc:c:${challenge.id}`, 300))) return decoy()
    if (!framesLookLive(body.frames).ok) {
      await o.store.queueAlert(auth.siteId, 'face_liveness', 'A face check failed the liveness layer.', {})
      return decoy()
    }
    if (!o.face) return decoy()
    const monthly = await o.store.addUsage(auth.siteId, period(now), 'face_checks', 1)
    const cap = o.faceMonthlyCap ?? 1000
    if (monthly > cap) return decoy()
    if (monthly === Math.ceil(cap * 0.8)) await o.store.queueAlert(auth.siteId, 'face_spend', `Face checks reached 80% of the monthly cap (${cap}).`, { used: monthly })
    try {
      const rep = await o.face.represent(body.image)
      const templates = await o.store.faceTemplates(auth.siteId)
      const match = bestMatch(rep.embedding, templates, rep.model, faceThreshold)
      if (!match) return decoy()
      const dev = deviceHash(body.device_token)
      if (dev) await o.store.seeDevice(auth.siteId, dev, 'face')
      const grant = grantFor(auth, ruleset, { m: 'ok', g: 'face', sc: rule.scope, d: dev })
      await pad(started, 600)
      return { next: 'open', grant, grant_ttl_s: ruleset.grant_ttl_s ?? 43200 }
    } catch (error) {
      if (error instanceof FaceError && error.code === 'spoof_detected') await o.store.queueAlert(auth.siteId, 'face_spoof', 'The face provider flagged a spoof attempt.', {})
      return decoy()
    }
  })

  app.post('/v1/face/enrol', { ...bigBody, schema: { body: faceEnrolBody } }, async (req, reply) => {
    const ctx = await context(req, reply)
    if (!ctx) return
    const { auth, ruleset } = ctx
    const body = req.body as { ip: string; invite: string; consent: { accepted: boolean; version: string; text_sha256?: string; user_agent?: string }; images: string[] }
    if (!ruleset.features?.face) return { ok: false, reason: 'not_available' }
    if (!body.consent.accepted) return { ok: false, reason: 'consent_required' }
    const tries = await o.store.bump(`fe:${auth.siteId}:${h(body.ip)}:${day(o.now())}`, 90_000)
    if (tries > 10) return { ok: false, reason: 'limited' }
    const invite = await o.store.faceInvite(auth.siteId, h64(body.invite))
    if (!invite || invite.used || invite.expiresAt < o.now()) return { ok: false, reason: 'invite_invalid' }
    if (!o.face) return { ok: false, reason: 'provider_unavailable' }
    const templates: Array<{ provider: string; model: string; detector: string; embedding: number[] }> = []
    for (const image of body.images) {
      try {
        const rep = await o.face.represent(image)
        await o.store.addUsage(auth.siteId, period(o.now()), 'face_checks', 1)
        templates.push({ provider: o.face.name, model: rep.model, detector: rep.detector, embedding: rep.embedding })
      } catch (error) {
        return { ok: false, reason: error instanceof FaceError ? error.code : 'provider_error' }
      }
    }
    const ipTrunc = body.ip.includes('.') ? body.ip.split('.').slice(0, 3).join('.') + '.0' : body.ip.split(':').slice(0, 3).join(':') + '::/48'
    const ok = await o.store.enrolFace(invite, {
      consent_at: new Date(o.now()).toISOString(),
      consent_version: body.consent.version,
      evidence: { text_sha256: body.consent.text_sha256 || null, ip_trunc: ipTrunc, user_agent: (body.consent.user_agent || '').slice(0, 300), images_kept: false, frames: body.images.length },
    }, templates)
    return { ok }
  })

  // ---------------------------------------------------------------- panic (one signed API call)
  app.post('/v1/panic', { schema: { body: panicBody } }, async (req, reply) => {
    const auth = await o.guard(req, reply)
    if (!auth) return
    if (auth.keyId === 'edge') return reply.code(403).send({ error: { code: 'forbidden', message: 'Not allowed.' }, request_id: req.id })
    const body = req.body as { on: boolean; mode?: 'block' | 'decoy' }
    await o.store.setPanic(auth.siteId, body.on, body.mode || 'block')
    await o.store.queueAlert(auth.siteId, 'panic', body.on ? 'The panic switch was turned on by API.' : 'The panic switch was turned off by API.', {})
    ;(app as FastifyInstance & { dropSite?: (id: string) => void }).dropSite?.(auth.siteId)
    return { ok: true, panic: body.on }
  })
}

export function h64(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function safeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(createHash('sha256').update(a).digest())
  const right = Buffer.from(createHash('sha256').update(b).digest())
  return timingSafeEqual(left, right)
}
