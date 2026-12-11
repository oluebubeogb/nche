import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import { evaluateStateless, isStaticAsset } from '@nche/engine'
import type { Decision, Ruleset } from '@nche/engine'
import { renderBadge, renderNotice } from '@nche/ui'
import { FetchTransport, GateKit, GuardClient, parseBody, parseCookies } from '@nche/sdk-node'
import type { GateRequest, GateResponse, Transport } from '@nche/sdk-node'
import { resolveOrigin } from './ssrf.ts'
import type { ResolvedOrigin } from './ssrf.ts'
import { fromCapturedPage, fromTemplate, injectBeforeBodyEnd } from './shell.ts'

export interface EdgeOptions {
  apiUrl: string
  edgeSecret: string
  allowPrivateOrigins?: boolean
  siteTtlMs?: number
  usageFlushMs?: number
  transport?: Transport
  now?: () => number
}

interface SiteInfo { site_id: string; origin_url: string; shell: { mode?: string | null; ref?: string | null; template?: string | null }; cache_enabled?: boolean; ruleset: Ruleset }

const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authorization', 'proxy-authenticate'])
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** Edge transport: replaces SDK HMAC headers with the shared edge key plus the verified hostname. */
class EdgeTransport implements Transport {
  private inner: Transport
  private secret: string
  private host: string
  constructor(inner: Transport, secret: string, host: string) { this.inner = inner; this.secret = secret; this.host = host }
  send(method: string, url: string, headers: Record<string, string>, body: string, timeoutMs: number) {
    const { 'x-key-id': _k, 'x-signature': _s, 'x-timestamp': _t, ...rest } = headers
    return this.inner.send(method, url, { ...rest, 'x-edge-key': this.secret, 'x-edge-host': this.host }, body, timeoutMs)
  }
}

export function createEdge(o: EdgeOptions) {
  const now = o.now ?? Date.now
  const transport = o.transport ?? new FetchTransport()
  const sites = new Map<string, { at: number; info: SiteInfo | null }>()
  const shells = new Map<string, { at: number; html: string }>()
  const usage = new Map<string, number>()
  const tunnels = new Set<net.Socket>()

  async function site(host: string): Promise<SiteInfo | null> {
    const hit = sites.get(host)
    if (hit && now() - hit.at < (o.siteTtlMs ?? 15_000)) return hit.info
    try {
      const res = await transport.send('GET', `${o.apiUrl.replace(/\/$/, '')}/internal/edge/site?host=${encodeURIComponent(host)}`, { 'x-edge-key': o.edgeSecret }, '', 3000)
      const info = res.status === 200 ? (JSON.parse(res.body) as SiteInfo) : null
      sites.set(host, { at: now(), info })
      if (sites.size > 5000) sites.delete(sites.keys().next().value!)
      return info
    } catch {
      return hit?.info ?? null // API down: keep serving the last known config.
    }
  }

  function meter(host: string, bytes: number) { usage.set(host, (usage.get(host) || 0) + bytes) }
  async function flushUsage() {
    const batch = [...usage.entries()]
    usage.clear()
    for (const [host, bytes] of batch) {
      if (bytes <= 0) continue
      await transport.send('POST', `${o.apiUrl.replace(/\/$/, '')}/internal/edge/usage`, { 'x-edge-key': o.edgeSecret, 'content-type': 'application/json' }, JSON.stringify({ host, bytes }), 3000).catch(() => usage.set(host, (usage.get(host) || 0) + bytes))
    }
  }
  const timer = setInterval(() => { void flushUsage() }, o.usageFlushMs ?? 30_000)
  timer.unref()

  function originRequest(origin: ResolvedOrigin, path: string, method: string, headers: http.OutgoingHttpHeaders) {
    const secure = origin.url.protocol === 'https:'
    const lib = secure ? https : http
    return lib.request({
      host: origin.address, family: origin.family, port: origin.url.port || (secure ? 443 : 80), method, path, headers,
      servername: secure && !net.isIP(origin.url.hostname) ? origin.url.hostname : undefined, timeout: 30_000,
    })
  }

  async function fetchText(origin: ResolvedOrigin, path: string): Promise<string> {
    return new Promise((resolve) => {
      const req = originRequest(origin, path, 'GET', { host: origin.url.host, 'accept-encoding': 'identity', 'user-agent': 'Mozilla/5.0 (compatible; site-shell)' })
      req.on('response', (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => { if (data.length < 400_000) data += c })
        res.on('end', () => resolve(res.statusCode && res.statusCode < 400 ? data : ''))
      })
      req.on('error', () => resolve(''))
      req.on('timeout', () => { req.destroy(); resolve('') })
      req.end()
    })
  }

  async function layoutFor(info: SiteInfo, origin: ResolvedOrigin): Promise<(fragment: string) => string> {
    const mode = info.shell?.mode || 'auto'
    if (mode === 'template' && info.shell.template) return (f) => fromTemplate(info.shell.template!, f)
    const ref = mode === 'url' && info.shell.ref ? info.shell.ref : '/'
    const key = `${info.site_id}:${ref}`
    let cached = shells.get(key)
    if (!cached || now() - cached.at > 600_000) {
      cached = { at: now(), html: await fetchText(origin, ref) }
      shells.set(key, cached)
    }
    const page = cached.html
    return page ? (f) => fromCapturedPage(page, f) : (f) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"></head><body>${f}</body></html>`
  }

  function hostOf(req: http.IncomingMessage): string {
    return String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
  }
  function clientIp(req: http.IncomingMessage): string {
    // Caddy sets X-Forwarded-For; only the left-most hop from Caddy is trusted because the edge is not exposed directly.
    return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || ''
  }
  function send(res: http.ServerResponse, out: GateResponse, host: string) {
    const headers: http.OutgoingHttpHeaders = { ...out.headers }
    if (out.cookies.length) headers['set-cookie'] = out.cookies
    res.writeHead(out.status, headers)
    res.end(out.body)
    meter(host, Buffer.byteLength(out.body))
  }

  async function decideFor(info: SiteInfo, kit: GateKit, client: GuardClient, gateReq: GateRequest): Promise<{ decision: Decision | null; cookies: string[] }> {
    const r = info.ruleset
    const extras = kit.context(r, gateReq)
    const context = { ip: gateReq.ip, method: gateReq.method, path: gateReq.path, headers: { 'user-agent': gateReq.header('user-agent'), 'accept-language': gateReq.header('accept-language'), referer: gateReq.header('referer') }, device_token: extras.device_token, grants: extras.grants, trusted: extras.trusted, country: gateReq.header('cf-ipcountry') || undefined }
    const local = evaluateStateless(r, context)
    let decision = local.decision
    if (local.remote && !decision) {
      try { decision = await client.decide(context) } catch { decision = r.fail_mode === 'closed' ? { decision: 'block', status: 403, reason: 'fail_closed' } : null }
    }
    return { decision, cookies: extras.setCookies }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const host = hostOf(req)
    if (req.url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return }
    if (!HOSTNAME.test(host)) { res.writeHead(400); res.end(); return }
    const info = await site(host)
    if (!info) { res.writeHead(421, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end('Misdirected request'); return }
    let origin: ResolvedOrigin
    try { origin = await resolveOrigin(info.origin_url, o.allowPrivateOrigins) } catch { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Bad gateway'); return }
    const r = info.ruleset
    const client = new GuardClient({ baseUrl: o.apiUrl, keyId: 'edge', secret: o.edgeSecret, timeoutMs: r.timeout_ms || 300, transport: new EdgeTransport(transport, o.edgeSecret, host) })
    const url = new URL(req.url || '/', 'http://edge')
    const prefix = `/${r.ui_prefix || '_s'}`
    const ownsPath = url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)
    let body: Record<string, unknown> | undefined
    if (ownsPath && req.method === 'POST') {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) { size += chunk.length; if (size > 4 * 1024 * 1024) break; chunks.push(chunk) }
      body = parseBody(Buffer.concat(chunks).toString('utf8'), String(req.headers['content-type'] || ''))
    }
    const gateReq: GateRequest = {
      method: (req.method || 'GET').toUpperCase(), path: url.pathname, query: url.searchParams, ip: clientIp(req),
      header: (n) => { const v = req.headers[n.toLowerCase()]; return Array.isArray(v) ? v[0] || '' : v || '' },
      cookies: parseCookies(String(req.headers.cookie || '')), body,
    }
    const layout = await layoutFor(info, origin)
    const kit = new GateKit(client, { secret: o.edgeSecret, layout: (f) => layout(f) })
    if (ownsPath) {
      const out = await kit.route(r, gateReq).catch(() => null)
      if (out) return send(res, out, host)
    }
    const linked = await kit.link(r, gateReq).catch(() => null)
    if (linked) return send(res, linked, host)
    const { decision, cookies } = isStaticAsset(url.pathname) && !r.panic ? { decision: null, cookies: [] } : await decideFor(info, kit, client, gateReq)
    if (decision && decision.decision !== 'allow') {
      if (decision.decision === 'challenge' || decision.decision === 'decoy') return send(res, kit.render(r, gateReq, decision, cookies), host)
      const throttle = decision.decision === 'throttle'
      const msgs = r.messages?.en || {}
      const html = layout(renderNotice({ kind: throttle ? 'throttle' : 'block', title: msgs[throttle ? 'throttle.title' : 'block.title'] || (throttle ? 'Slow down' : 'Request blocked'), body: msgs[throttle ? 'throttle.body' : 'block.body'] || (throttle ? 'Too many requests. Try again in {retry_after} seconds.' : 'This request was not accepted.'), classPrefix: r.class_prefix, classes: r.ui_classes, theme: r.theme, retryAfter: decision.retry_after_s, siteName: r.site_name }))
      return send(res, { status: decision.status || 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', ...(decision.retry_after_s ? { 'retry-after': String(decision.retry_after_s) } : {}) }, cookies, body: html }, host)
    }
    proxyThrough(req, res, info, origin, host, cookies, body)
  }

  function forwardHeaders(req: http.IncomingMessage, info: SiteInfo, origin: ResolvedOrigin, host: string): http.OutgoingHttpHeaders {
    const out: http.OutgoingHttpHeaders = {}
    const connectionTokens = String(req.headers.connection || '').toLowerCase().split(',').map((s) => s.trim())
    for (const [k, v] of Object.entries(req.headers)) {
      const key = k.toLowerCase()
      if (HOP.has(key) || connectionTokens.includes(key) || key.startsWith('x-edge-') || key === 'x-forwarded-for' || key === 'x-forwarded-host' || key === 'x-forwarded-proto' || key === 'x-real-ip') continue
      out[key] = v
    }
    // Our device and grant cookies never reach the origin.
    const base = info.ruleset.cookie_name || 'wk'
    if (typeof out.cookie === 'string') {
      const kept = out.cookie.split(';').map((s) => s.trim()).filter((c) => c && !c.startsWith(`${base}_g=`) && !c.startsWith(`${base}_d=`))
      if (kept.length) out.cookie = kept.join('; ')
      else delete out.cookie
    }
    out.host = origin.url.host
    out['x-forwarded-for'] = clientIp(req)
    out['x-forwarded-host'] = host
    out['x-forwarded-proto'] = 'https'
    return out
  }

  function proxyThrough(req: http.IncomingMessage, res: http.ServerResponse, info: SiteInfo, origin: ResolvedOrigin, host: string, cookies: string[], buffered?: Record<string, unknown>) {
    const headers = forwardHeaders(req, info, origin, host)
    const inject = !!info.ruleset.badge && (req.method === 'GET')
    if (inject) headers['accept-encoding'] = 'identity'
    const upstream = originRequest(origin, (origin.url.pathname.replace(/\/$/, '') || '') + (req.url || '/'), req.method || 'GET', headers)
    upstream.on('response', (up) => {
      const out: http.OutgoingHttpHeaders = {}
      for (const [k, v] of Object.entries(up.headers)) if (!HOP.has(k) && k !== 'server' && k !== 'x-powered-by') out[k] = v
      if (cookies.length) out['set-cookie'] = [...(Array.isArray(out['set-cookie']) ? out['set-cookie'] : out['set-cookie'] ? [String(out['set-cookie'])] : []), ...cookies]
      const isHtml = String(up.headers['content-type'] || '').includes('text/html') && !up.headers['content-encoding']
      if (inject && isHtml) {
        let html = ''
        up.setEncoding('utf8')
        up.on('data', (c: string) => { html += c })
        up.on('end', () => {
          const bodyOut = injectBeforeBodyEnd(html, `<div style="position:fixed;right:10px;bottom:10px;z-index:2147483647">${renderBadge({ classPrefix: info.ruleset.class_prefix })}</div>`)
          delete out['content-length']
          res.writeHead(up.statusCode || 502, out)
          res.end(bodyOut)
          meter(host, Buffer.byteLength(bodyOut))
        })
        return
      }
      res.writeHead(up.statusCode || 502, out)
      up.on('data', (c: Buffer) => meter(host, c.length))
      up.pipe(res)
    })
    upstream.on('timeout', () => upstream.destroy(new Error('timeout')))
    upstream.on('error', () => { if (!res.headersSent) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Bad gateway') } else res.destroy() })
    if (buffered) upstream.end(new URLSearchParams(buffered as Record<string, string>).toString())
    else req.pipe(upstream)
  }

  /** WebSockets: same decision as a GET, then a raw pipe to the pinned origin address. */
  async function upgrade(req: http.IncomingMessage, socket: net.Socket, head: Buffer) {
    const host = hostOf(req)
    const info = HOSTNAME.test(host) ? await site(host) : null
    const deny = (code: number) => { socket.end(`HTTP/1.1 ${code} ${code === 421 ? 'Misdirected Request' : 'Forbidden'}\r\nConnection: close\r\n\r\n`) }
    if (!info) return deny(421)
    let origin: ResolvedOrigin
    try { origin = await resolveOrigin(info.origin_url, o.allowPrivateOrigins) } catch { return deny(403) }
    const url = new URL(req.url || '/', 'http://edge')
    const client = new GuardClient({ baseUrl: o.apiUrl, keyId: 'edge', secret: o.edgeSecret, transport: new EdgeTransport(transport, o.edgeSecret, host) })
    const kit = new GateKit(client, { secret: o.edgeSecret })
    const gateReq: GateRequest = { method: 'GET', path: url.pathname, query: url.searchParams, ip: clientIp(req), header: (n) => String(req.headers[n.toLowerCase()] || ''), cookies: parseCookies(String(req.headers.cookie || '')) }
    const { decision } = await decideFor(info, kit, client, gateReq)
    if (decision && decision.decision !== 'allow') return deny(403)
    const secure = origin.url.protocol === 'https:'
    const port = Number(origin.url.port || (secure ? 443 : 80))
    const upstream = secure ? tls.connect({ host: origin.address, port, servername: origin.url.hostname }) : net.connect({ host: origin.address, port })
    upstream.on('connect', () => {
      const headers = forwardHeaders(req, info, origin, host)
      headers.connection = 'Upgrade'
      headers.upgrade = String(req.headers.upgrade || 'websocket')
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`
      for (const [k, v] of Object.entries(headers)) for (const value of Array.isArray(v) ? v : [v]) if (value !== undefined) raw += `${k}: ${value}\r\n`
      upstream.write(raw + '\r\n')
      if (head.length) upstream.write(head)
      upstream.on('data', (c: Buffer) => meter(host, c.length))
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    tunnels.add(socket); tunnels.add(upstream)
    const drop = () => { tunnels.delete(socket); tunnels.delete(upstream) }
    socket.on('close', drop); upstream.on('close', drop)
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
  }

  const server = http.createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) { res.writeHead(502); res.end() } }) })
  server.on('upgrade', (req, socket, head) => { upgrade(req, socket as net.Socket, head).catch(() => socket.destroy()) })
  server.headersTimeout = 15_000
  server.requestTimeout = 60_000

  /** Internal listener for Caddy's on-demand TLS check. Never exposed publicly. */
  const internal = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://internal')
    if (url.pathname === '/healthz') { res.writeHead(200); res.end('ok'); return }
    if (url.pathname !== '/tls-ask') { res.writeHead(404); res.end(); return }
    const domain = (url.searchParams.get('domain') || '').toLowerCase()
    if (!HOSTNAME.test(domain)) { res.writeHead(404); res.end(); return }
    try {
      const out = await transport.send('GET', `${o.apiUrl.replace(/\/$/, '')}/internal/tls-ask?domain=${encodeURIComponent(domain)}`, { 'x-edge-key': o.edgeSecret }, '', 3000)
      res.writeHead(out.status === 200 ? 200 : 404)
    } catch { res.writeHead(503) }
    res.end()
  })

  return { server, internal, flushUsage, close: () => { clearInterval(timer); for (const t of tunnels) t.destroy(); server.close(); internal.close(); server.closeAllConnections(); internal.closeAllConnections() } }
}
