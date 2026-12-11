import { randomBytes } from 'node:crypto'
import { addGrant, deviceHash, grantKey, honeypotTripped, openGrants } from '@nche/engine'
import type { Decision, GrantLike, Ruleset } from '@nche/engine'
import { clientScript, gateDocument, renderCaptchaPage, renderDecoy, renderEnrolPage, renderFacePage, renderLockPage, renderNotice } from '@nche/ui'
import type { GateLook } from '@nche/ui'
import type { GuardClient } from './client.ts'

/** A framework-neutral request, so Express, Next.js and plain Node all share one implementation. */
export interface GateRequest {
  method: string
  path: string
  query: URLSearchParams
  ip: string
  header(name: string): string
  cookies: Record<string, string>
  /** Parsed JSON or urlencoded body, when the framework already has it. */
  body?: Record<string, unknown>
}

export interface GateResponse {
  status: number
  headers: Record<string, string>
  cookies: string[]
  body: string
}

export interface GateOptions {
  secret: string
  /** Wrap fragments in the site's own layout. */
  layout?: (fragment: string, decision: Decision | null) => string
  /** CSP nonce for the inline <style> and the script tag. */
  nonce?: (req: GateRequest) => string | undefined
  secureCookies?: boolean
  now?: () => number
}

const NO_STORE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'same-origin' }

export function parseCookies(header: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=')
    if (i < 1) continue
    const name = part.slice(0, i).trim()
    if (!(name in out)) {
      try { out[name] = decodeURIComponent(part.slice(i + 1).trim()) } catch { out[name] = part.slice(i + 1).trim() }
    }
  }
  return out
}

export class GateKit {
  private client: GuardClient
  private options: GateOptions
  constructor(client: GuardClient, options: GateOptions) {
    this.client = client
    this.options = options
  }

  private now(): number { return (this.options.now ?? Date.now)() }
  private names(r: Ruleset) { const base = (r.cookie_name || 'wk').replace(/[^a-z0-9_-]/gi, '') || 'wk'; return { grant: `${base}_g`, device: `${base}_d` } }
  private cookie(name: string, value: string, maxAge: number): string {
    return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${this.options.secureCookies === false ? '' : '; Secure'}`
  }
  private prefix(r: Ruleset): string { return (r.ui_prefix || '_s').replace(/[^a-z0-9_-]/gi, '') || '_s' }

  look(r: Ruleset, req: GateRequest): GateLook {
    return {
      classPrefix: r.class_prefix, classes: r.ui_classes as GateLook['classes'], theme: r.theme, messages: r.messages,
      locale: r.default_locale && r.default_locale !== 'en' ? r.default_locale : undefined, acceptLanguage: req.header('accept-language'), nonce: this.options.nonce?.(req),
    }
  }

  /** Device token, opened grants and the trusted flag for /v1/decide. Issues a device cookie on first visit. */
  context(r: Ruleset, req: GateRequest): { device_token: string; grants: GrantLike[]; trusted: boolean; setCookies: string[] } {
    const names = this.names(r)
    const setCookies: string[] = []
    let device = req.cookies[names.device]
    if (!device || !/^[A-Za-z0-9_-]{16,64}$/.test(device)) {
      device = randomBytes(18).toString('base64url')
      setCookies.push(this.cookie(names.device, device, 400 * 86400))
    }
    const opened = openGrants(grantKey(this.options.secret, r.site_id), req.cookies[names.grant], { site: r.site_id, nowMs: this.now(), epoch: r.grant_epoch ?? 1, device })
    const hash = deviceHash(device)
    return { device_token: device, grants: opened.map((g) => ({ m: g.m, g: g.g, sc: g.sc })), trusted: !!hash && (r.trusted_devices || []).includes(hash), setCookies }
  }

  private grantCookie(r: Ruleset, req: GateRequest, sealed: string, ttl: number): string {
    return this.cookie(this.names(r).grant, addGrant(req.cookies[this.names(r).grant], sealed), Math.max(60, Math.min(ttl, 30 * 86400)))
  }

  private respond(status: number, body: string, headers: Record<string, string> = {}, cookies: string[] = []): GateResponse {
    return { status, headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE, ...headers }, cookies, body }
  }
  private json(status: number, payload: unknown, cookies: string[] = []): GateResponse {
    return { status, headers: { 'content-type': 'application/json', ...NO_STORE }, cookies, body: JSON.stringify(payload) }
  }
  private page(r: Ruleset, req: GateRequest, fragment: string, decision: Decision | null, status: number, cookies: string[] = []): GateResponse {
    const html = this.options.layout ? this.options.layout(fragment, decision) : gateDocument(fragment, this.look(r, req))
    return this.respond(status, html, {}, cookies)
  }

  /** One-time link: any URL with ?k=<token>. Redeems once, sets the grant, then redirects without the token. */
  async link(r: Ruleset, req: GateRequest): Promise<GateResponse | null> {
    const token = req.query.get('k')
    if (!token || !/^[A-Za-z0-9_-]{16,200}$/.test(token) || req.method !== 'GET') return null
    const ctx = this.context(r, req)
    const out = await this.client.call<{ ok: boolean; grant?: string; grant_ttl_s?: number }>('/v1/links/redeem', { token, ip: req.ip, device_token: ctx.device_token }).catch(() => null)
    const query = new URLSearchParams(req.query)
    query.delete('k')
    const target = req.path + (query.toString() ? `?${query}` : '')
    const cookies = [...ctx.setCookies]
    if (out?.json?.ok && out.json.grant) cookies.push(this.grantCookie({ ...r }, req, out.json.grant, out.json.grant_ttl_s ?? 43200))
    return { status: 303, headers: { location: target, ...NO_STORE }, cookies, body: '' }
  }

  /** Renders a non-allow decision: gate pages, decoy, or the plain block notice. */
  render(r: Ruleset, req: GateRequest, decision: Decision, extraCookies: string[] = []): GateResponse {
    const look = this.look(r, req)
    const returnTo = req.path + (req.query.toString() ? `?${req.query}` : '')
    if (decision.decision === 'decoy') {
      const decoy = renderDecoy(r.decoy)
      const html = this.options.layout ? this.options.layout(decoy.html, decision) : `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${decoy.title.replace(/[<>&"]/g, '')}</title></head><body>${decoy.html}</body></html>`
      return this.respond(200, html, {}, extraCookies)
    }
    if (decision.decision === 'challenge' && decision.gate === 'captcha') {
      return this.page(r, req, renderCaptchaPage({ uiPrefix: this.prefix(r), returnTo, scope: decision.scope, look }), decision, 403, extraCookies)
    }
    if (decision.decision === 'challenge' && decision.gate === 'lock' && decision.rule_id) {
      const rule = r.rules.find((x) => x.id === decision.rule_id)
      return this.page(r, req, renderLockPage({ uiPrefix: this.prefix(r), returnTo, ruleId: decision.rule_id, boxes: Number(rule?.config?.boxes ?? 2), round: 1, honeypot: r.honeypot?.[0], look }), decision, 403, extraCookies)
    }
    if (decision.decision === 'challenge' && decision.gate === 'face' && decision.rule_id) {
      return this.page(r, req, renderFacePage({ uiPrefix: this.prefix(r), returnTo, ruleId: decision.rule_id, look }), decision, 403, extraCookies)
    }
    const throttle = decision.decision === 'throttle'
    const msgs = r.messages?.en || {}
    const fragment = renderNotice({
      kind: throttle ? 'throttle' : 'block',
      title: msgs[throttle ? 'throttle.title' : 'block.title'] || (throttle ? 'Slow down' : 'Request blocked'),
      body: msgs[throttle ? 'throttle.body' : 'block.body'] || (throttle ? 'Too many requests. Try again in {retry_after} seconds.' : 'This request was not accepted.'),
      classPrefix: r.class_prefix, classes: r.ui_classes, theme: r.theme, retryAfter: decision.retry_after_s, siteName: r.site_name, nonce: look.nonce,
    })
    const res = this.page(r, req, fragment, decision, decision.status || 403, extraCookies)
    if (decision.retry_after_s) res.headers['retry-after'] = String(decision.retry_after_s)
    return res
  }

  /** Same-origin handlers under /{ui_prefix}/. Returns null for paths it does not own. */
  async route(r: Ruleset, req: GateRequest): Promise<GateResponse | null> {
    const root = `/${this.prefix(r)}`
    if (req.path !== root && !req.path.startsWith(`${root}/`)) return null
    const sub = req.path.slice(root.length) || '/'
    if (sub === '/c.js' && req.method === 'GET') {
      return { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' }, cookies: [], body: clientScript() }
    }
    if (req.method === 'POST') {
      // Same-origin only: the browser always sends Origin on POST from a page.
      const origin = req.header('origin')
      const host = req.header('x-forwarded-host') || req.header('host')
      if (origin && host && origin.replace(/^https?:\/\//, '') !== host) return this.json(403, { ok: false })
    }
    const ctx = this.context(r, req)
    const body = req.body || {}
    const api = async <T>(path: string, payload: Record<string, unknown>) => (await this.client.call<T>(path, { ip: req.ip, device_token: ctx.device_token, ...payload }).catch(() => ({ status: 503, json: null as T | null, headers: {} })))
    switch (`${req.method} ${sub}`) {
      case 'POST /captcha/challenge': {
        const out = await api<Record<string, unknown>>('/v1/captcha/challenge', { user_agent: req.header('user-agent').slice(0, 512), accept_language: req.header('accept-language').slice(0, 200), signals: pickSignals(body.signals) })
        return this.json(out.status === 200 ? 200 : out.status, out.json ?? { ok: false }, ctx.setCookies)
      }
      case 'POST /captcha/verify': {
        const out = await api<{ ok: boolean; pass?: string; grant?: string; grant_ttl_s?: number }>('/v1/captcha/verify', { token: str(body.token, 2048), nonce: str(body.nonce, 64), answer: str(body.answer, 32), scope: str(body.scope, 200) })
        if (!out.json?.ok || !out.json.grant) return this.json(200, { ok: false }, ctx.setCookies)
        // The pass goes back to the browser only so the face gate can require it; the grant stays in an HttpOnly cookie.
        return this.json(200, { ok: true, pass: out.json.pass }, [...ctx.setCookies, this.grantCookie(r, req, out.json.grant, out.json.grant_ttl_s ?? 1800)])
      }
      case 'POST /lock': {
        const codes = Array.isArray(body['codes[]']) ? body['codes[]'] : Array.isArray(body.codes) ? body.codes : [body['codes[]'] ?? body.codes].filter(Boolean)
        const round = Number(body.round) === 2 ? 2 : 1
        const returnTo = typeof body.r === 'string' && body.r.startsWith('/') && !body.r.startsWith('//') ? body.r : '/'
        const ruleId = str(body.rule, 64) || ''
        const rule = r.rules.find((x) => x.id === ruleId && x.type === 'lock')
        const look = this.look(r, req)
        const again = (failed: boolean, state?: string, nextRound: 1 | 2 = 1) => this.page(r, req, renderLockPage({ uiPrefix: this.prefix(r), returnTo, ruleId, boxes: Number(rule?.config?.boxes ?? 2), round: nextRound, state, failed, honeypot: r.honeypot?.[0], look }), null, 403, ctx.setCookies)
        if (!rule || honeypotTripped(body, r.honeypot || [])) return again(round === 2)
        const trusted = ctx.trusted || ctx.grants.some((g) => g.g === 'face' && g.m === 'ok')
        const out = await api<{ next: 1 | 2 | 'open' | 'decoy'; state?: string; grant?: string; grant_ttl_s?: number }>('/v1/lock/attempt', { rule_id: ruleId, round, codes: codes.slice(0, 8).map((c) => str(c, 512) || ''), state: str(body.state, 4096), face_grant: trusted || undefined })
        const next = out.json?.next
        if (next === 2) return again(false, out.json?.state, 2)
        if (next === 'open' && out.json?.grant) return { status: 303, headers: { location: returnTo, ...NO_STORE }, cookies: [...ctx.setCookies, this.grantCookie(r, req, out.json.grant, out.json.grant_ttl_s ?? 43200)], body: '' }
        return again(round === 2)
      }
      case 'POST /face/challenge': {
        const out = await api<Record<string, unknown>>('/v1/face/challenge', { pass: str(body.pass, 1024) })
        return this.json(200, out.json ?? { ok: false }, ctx.setCookies)
      }
      case 'POST /face/verify': {
        const frames = Array.isArray(body.frames) ? body.frames.slice(0, 8).map((f) => str(f, 4096) || '') : []
        const out = await api<{ next?: string; grant?: string; grant_ttl_s?: number }>('/v1/face/verify', { challenge: str(body.challenge, 2048), image: str(body.image, 700_000), frames, rule_id: str(body.rule_id, 64) })
        const cookies = [...ctx.setCookies]
        if (out.json?.grant) cookies.push(this.grantCookie(r, req, out.json.grant, out.json.grant_ttl_s ?? 43200))
        // A duress or decoy outcome looks exactly like success to the visitor.
        return this.json(200, { next: out.json?.next === 'open' || out.json?.next === 'decoy' ? out.json.next : 'retry' }, cookies)
      }
      case 'GET /e': {
        const invite = req.query.get('i') || ''
        return this.page(r, req, renderEnrolPage({ uiPrefix: this.prefix(r), invite: invite.slice(0, 200), consentVersion: process.env.FACE_CONSENT_VERSION || 'v1', look: this.look(r, req) }), null, 200, ctx.setCookies)
      }
      case 'POST /face/enrol': {
        const images = Array.isArray(body.images) ? body.images.slice(0, 5).map((f) => str(f, 700_000) || '') : []
        const consent = (body.consent || {}) as Record<string, unknown>
        const out = await api<{ ok: boolean; reason?: string }>('/v1/face/enrol', { invite: str(body.invite, 200), images, consent: { accepted: consent.accepted === true, version: str(consent.version, 40) || 'v1', text_sha256: str(consent.text_sha256, 64), user_agent: req.header('user-agent').slice(0, 300) } })
        return this.json(200, { ok: !!out.json?.ok, reason: out.json?.reason }, ctx.setCookies)
      }
      default:
        return null
    }
  }
}

function str(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length <= max ? value : undefined
}
function pickSignals(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const src = raw as Record<string, unknown>
  const ints = ['languages', 'plugins', 'screen_w', 'screen_h', 'outer_w', 'fill_ms', 'pointer_events', 'key_events', 'tz_offset']
  const bools = ['webdriver', 'mobile', 'touch', 'headless_hint']
  const out: Record<string, unknown> = {}
  for (const k of ints) if (Number.isInteger(src[k])) out[k] = Math.max(-100000, Math.min(100000000, src[k] as number))
  for (const k of bools) if (typeof src[k] === 'boolean') out[k] = src[k]
  return out
}
