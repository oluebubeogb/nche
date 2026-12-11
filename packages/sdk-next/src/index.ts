import { evaluateStateless, isStaticAsset } from '@nche/engine'
import type { Decision, Ruleset } from '@nche/engine'
import { GateKit, GuardClient, PlanCeilingError, parseBody, parseCookies } from '@nche/sdk-node'
import type { GateRequest, GateResponse, Transport } from '@nche/sdk-node'
import { renderNotice } from '@nche/ui'

export interface NextLikeRequest {
  method: string
  nextUrl: { pathname: string }
  url: string
  ip?: string
  headers: { get(name: string): string | null }
  loginIdentifierHash?: string
  /** NextRequest.text(); used for same-origin gate POSTs. */
  text?: () => Promise<string>
}

export interface NextDecision {
  action: 'next' | 'rewrite' | 'html' | 'redirect' | 'json' | 'script'
  status?: number
  pathname?: string
  html?: string
  /** Body for redirect/json/script actions. */
  body?: string
  headers: Record<string, string>
  /** Set-Cookie values to append (device and grant cookies). */
  cookies?: string[]
}

export interface NextGuardOptions {
  baseUrl?: string
  keyId: string
  secret: string
  timeoutMs?: number
  refreshMs?: number
  transport?: Transport
  holdPath?: string
  closedPaths?: string[]
  nonce?: string
  secureCookies?: boolean
}

function fromGate(out: GateResponse): NextDecision {
  const type = out.headers['content-type'] || ''
  const action: NextDecision['action'] = out.status >= 300 && out.status < 400 ? 'redirect' : type.startsWith('application/json') ? 'json' : type.startsWith('text/javascript') ? 'script' : 'html'
  return { action, status: out.status, html: action === 'html' ? out.body : undefined, body: out.body, headers: out.headers, cookies: out.cookies }
}

/** Converts a NextDecision into a standard Response (use it from middleware.ts). */
export function toResponse(d: NextDecision): Response | null {
  if (d.action === 'next' || d.action === 'rewrite') return null
  const headers = new Headers(d.headers)
  for (const c of d.cookies || []) headers.append('set-cookie', c)
  return new Response(d.action === 'html' ? d.html ?? '' : d.body ?? '', { status: d.status ?? 200, headers })
}

const cache = new Map<string, { ruleset: Ruleset; etag?: string; at: number }>()

export async function decideNext(request: NextLikeRequest, options: NextGuardOptions): Promise<NextDecision> {
  const path = request.nextUrl.pathname
  if (isStaticAsset(path) && !path.endsWith('/c.js')) return { action: 'next', headers: {} }
  const baseUrl = options.baseUrl || process.env.NCHE_API_BASE_URL
  if (!baseUrl) return { action: 'next', headers: {} }
  const client = new GuardClient({ baseUrl, keyId: options.keyId, secret: options.secret, timeoutMs: options.timeoutMs ?? 300, transport: options.transport })
  const key = options.keyId
  let entry = cache.get(key)
  if (!entry || Date.now() - entry.at > (options.refreshMs ?? 45_000)) {
    try {
      const loaded = await client.ruleset(entry?.etag)
      if (loaded.ruleset) entry = { ruleset: loaded.ruleset, etag: loaded.etag, at: Date.now() }
      else if (entry) entry = { ...entry, at: Date.now() }
      if (entry) cache.set(key, entry)
    } catch {
      // Fall through: closed paths stay shut when no ruleset has ever loaded.
    }
  }
  if (!entry) {
    const closed = (options.closedPaths || []).some((prefix) => path === prefix || path.startsWith(`${prefix.replace(/\/$/, '')}/`))
    return closed ? { action: 'html', status: 403, html: renderNotice({ kind: 'block', title: 'Request blocked', body: 'This request was not accepted.' }), headers: { 'cache-control': 'private, no-store' } } : { action: 'next', headers: {} }
  }
  const ruleset = entry.ruleset
  const kit = new GateKit(client, { secret: options.secret, secureCookies: options.secureCookies, nonce: () => options.nonce })
  const url = new URL(request.url)
  let body: Record<string, unknown> | undefined
  if (request.method.toUpperCase() === 'POST' && request.text && path.startsWith(`/${ruleset.ui_prefix}/`)) {
    body = parseBody(await request.text().catch(() => ''), request.headers.get('content-type') || '')
  }
  const gateReq: GateRequest = {
    method: request.method.toUpperCase(), path, query: url.searchParams, ip: request.ip || request.headers.get('x-real-ip') || '',
    header: (name) => request.headers.get(name) || '', cookies: parseCookies(request.headers.get('cookie')), body,
  }
  if (path === `/${ruleset.ui_prefix}` || path.startsWith(`/${ruleset.ui_prefix}/`)) {
    const handled = await kit.route(ruleset, gateReq).catch(() => null)
    return handled ? fromGate(handled) : { action: 'next', headers: {} }
  }
  const linked = await kit.link(ruleset, gateReq).catch(() => null)
  if (linked) return fromGate(linked)
  const extras = kit.context(ruleset, gateReq)
  const context = {
    device_token: extras.device_token,
    grants: extras.grants,
    trusted: extras.trusted,
    ip: request.ip || request.headers.get('x-real-ip') || '',
    method: request.method,
    path,
    headers: {
      'user-agent': request.headers.get('user-agent') || '',
      'accept-language': request.headers.get('accept-language') || '',
      referer: request.headers.get('referer') || '',
    },
    country: request.headers.get('cf-ipcountry') || undefined,
    login_identifier_hash: request.loginIdentifierHash,
  }
  const local = evaluateStateless(ruleset, context)
  let decision = local.decision
  if (local.remote && !decision) {
    try {
      decision = await client.decide(context)
    } catch (error) {
      if (error instanceof PlanCeilingError || ruleset.fail_mode !== 'closed') return { action: 'next', headers: {} }
      decision = { decision: 'block', status: 403, reason: 'fail_closed' }
    }
  }
  if (!decision || decision.decision === 'allow') return { action: 'next', headers: {}, cookies: extras.setCookies }
  if (decision.decision === 'challenge' || decision.decision === 'decoy') {
    const out = fromGate(kit.render(ruleset, gateReq, decision))
    return { ...out, cookies: [...extras.setCookies, ...(out.cookies || [])] }
  }
  const hold = options.holdPath || `/${ruleset.ui_prefix}/hold`
  const headers = gateHeaders(ruleset, decision)
  if (path === hold) return { action: 'html', status: decision.status, html: renderDecision(ruleset, decision), headers }
  return { action: 'rewrite', pathname: hold, status: decision.status, headers }
}

export function Gate(props: { title: string; body: string; kind?: 'block' | 'throttle'; retryAfter?: number; classPrefix?: string }): string {
  return renderNotice({
    kind: props.kind || 'block',
    title: props.title,
    body: props.body,
    retryAfter: props.retryAfter,
    classPrefix: props.classPrefix || 'x',
  })
}

function renderDecision(ruleset: Ruleset, decision: Decision): string {
  const locale = ruleset.messages.en || {}
  const throttle = decision.decision === 'throttle'
  return renderNotice({
    kind: throttle ? 'throttle' : 'block',
    title: locale[throttle ? 'throttle.title' : 'block.title'] || (throttle ? 'Slow down' : 'Request blocked'),
    body: locale[throttle ? 'throttle.body' : 'block.body'] || (throttle ? 'Too many requests. Try again in {retry_after} seconds.' : 'This request was not accepted.'),
    classPrefix: ruleset.class_prefix,
    theme: ruleset.theme,
    retryAfter: decision.retry_after_s,
    siteName: ruleset.site_name,
  })
}

function gateHeaders(ruleset: Ruleset, decision: Decision): Record<string, string> {
  const locale = ruleset.messages.en || {}
  const throttle = decision.decision === 'throttle'
  return {
    'x-gate-kind': throttle ? 'throttle' : 'block',
    'x-gate-title': locale[throttle ? 'throttle.title' : 'block.title'] || (throttle ? 'Slow down' : 'Request blocked'),
    'x-gate-body': locale[throttle ? 'throttle.body' : 'block.body'] || (throttle ? 'Too many requests. Try again in {retry_after} seconds.' : 'This request was not accepted.'),
    'cache-control': 'private, no-store',
    'x-robots-tag': 'noindex, nofollow',
  }
}
