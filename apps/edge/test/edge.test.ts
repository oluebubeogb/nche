import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import type { Ruleset } from '@nche/engine'
import type { Transport } from '@nche/sdk-node'
import { createEdge } from '../src/proxy.ts'
import { isPrivateAddress, resolveOrigin } from '../src/ssrf.ts'
import { fromCapturedPage, fromTemplate } from '../src/shell.ts'

const SECRET = 'edge-shared-secret-0123456789abcdef'

test('SSRF guard rejects private, loopback, link-local, CGNAT and metadata addresses', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) assert.equal(isPrivateAddress(ip), true, ip)
  for (const ip of ['8.8.8.8', '102.89.1.1', '2a00:1450::1']) assert.equal(isPrivateAddress(ip), false, ip)
  await assert.rejects(resolveOrigin('http://169.254.169.254/latest'), /origin_private/)
  await assert.rejects(resolveOrigin('file:///etc/passwd'), /origin_scheme/)
  await assert.rejects(resolveOrigin('http://user:pw@8.8.8.8/'), /origin_credentials/)
  assert.equal((await resolveOrigin('http://127.0.0.1:9/', true)).address, '127.0.0.1')
})

test('shell: template slot and auto-capture keep the site look and drop its scripts', () => {
  assert.equal(fromTemplate('<div><!--slot--></div><script>x</script>', '<p>g</p>'), '<div><p>g</p></div>')
  const page = fromCapturedPage('<html><head><link rel="stylesheet" href="/s.css"><script>evil()</script></head><body class="site"><header>Logo</header><p>secret content</p><footer>F</footer></body></html>', '<p>gate</p>')
  assert.match(page, /href="\/s\.css"/)
  assert.match(page, /<body class="site"><header>Logo<\/header><main><p>gate<\/p><\/main><footer>F<\/footer>/)
  assert.doesNotMatch(page, /evil|secret content/)
})

function ruleset(over: Partial<Ruleset> = {}): Ruleset {
  return {
    site_id: 'site_e', site_name: 'E', config_version: 1, fail_mode: 'open', ui_prefix: '_s', cookie_name: 'wk', class_prefix: 'x', panic: false,
    theme: {}, ui_classes: {}, messages: { en: {} }, lists: {}, bots: [{ id: 'b', name: 'GPTBot', category: 'ai_crawler', ua_pattern: 'GPTBot', ip_ranges: [], verify_method: 'none' }], timeout_ms: 300, plan_limit: 0, plan_ceiling: 0, grant_epoch: 1,
    rules: [
      { id: 'rul_ua', type: 'ua', scope: 'site', action: 'block', priority: 10, enabled: true, config: { categories: ['ai_crawler'] } },
      { id: 'rul_lock', type: 'lock', scope: '/vault*', action: 'challenge', priority: 1, enabled: true, config: { boxes: 2 } },
    ],
    ...over,
  }
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  return (server.address() as AddressInfo).port
}

async function setup(rsOver: Partial<Ruleset> = {}) {
  const seen: Array<{ url: string; headers: http.IncomingHttpHeaders }> = []
  const origin = http.createServer((req, res) => {
    seen.push({ url: req.url || '', headers: req.headers })
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html', server: 'nginx/1.2' }); res.end('<html><head><style>body{font-family:Georgia}</style></head><body><header>Shop</header><p>home</p></body></html>'); return }
    res.writeHead(200, { 'content-type': 'text/html', 'x-powered-by': 'PHP', 'set-cookie': 'session=abc' })
    res.end('<html><body><p>page</p></body></html>')
  })
  const sockets = new Set<import('node:stream').Duplex>()
  origin.on('upgrade', (req, socket) => {
    sockets.add(socket)
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
    socket.on('data', (d) => socket.write(`echo:${d}`))
  })
  const originPort = await listen(origin)
  const usage: Array<{ host: string; bytes: number }> = []
  const apiCalls: Array<{ url: string; headers: Record<string, string> }> = []
  const transport: Transport = {
    async send(method, url, headers, body) {
      apiCalls.push({ url, headers })
      const u = new URL(url)
      if (headers['x-edge-key'] !== SECRET) return { status: 401, headers: {}, body: '{}' }
      if (u.pathname === '/internal/edge/site') {
        if (u.searchParams.get('host') !== 'shop.example.com') return { status: 404, headers: {}, body: '{}' }
        return { status: 200, headers: {}, body: JSON.stringify({ ok: true, site_id: 'site_e', origin_url: `http://127.0.0.1:${originPort}`, shell: { mode: 'auto' }, ruleset: ruleset(rsOver) }) }
      }
      if (u.pathname === '/internal/edge/usage') { usage.push(JSON.parse(body)); return { status: 200, headers: {}, body: '{"ok":true}' } }
      if (u.pathname === '/internal/tls-ask') return { status: u.searchParams.get('domain') === 'shop.example.com' ? 200 : 404, headers: {}, body: '' }
      if (u.pathname === '/v1/decide') {
        assert.equal(headers['x-edge-host'], 'shop.example.com')
        assert.equal(headers['x-signature'], undefined)
        const b = JSON.parse(body)
        if (b.path.startsWith('/vault')) return { status: 200, headers: {}, body: JSON.stringify({ decision: 'challenge', status: 403, reason: 'lock_required', gate: 'lock', rule_id: 'rul_lock', scope: '/vault*' }) }
        return { status: 200, headers: {}, body: JSON.stringify({ decision: 'allow', status: 200, reason: 'ok' }) }
      }
      return { status: 404, headers: {}, body: '{}' }
    },
  }
  const edge = createEdge({ apiUrl: 'http://api', edgeSecret: SECRET, allowPrivateOrigins: true, transport, usageFlushMs: 60_000 })
  const port = await listen(edge.server)
  const internalPort = await listen(edge.internal)
  const get = (path: string, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers: { host: 'shop.example.com', 'user-agent': 'Mozilla/5.0', ...headers } }, (res) => {
      let body = ''
      res.on('data', (c) => { body += c })
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body }))
    }).on('error', reject)
  })
  return { edge, port, internalPort, get, seen, usage, apiCalls, close: () => { edge.close(); origin.close(); origin.closeAllConnections(); for (const k of sockets) k.destroy() } }
}

test('edge proxies allowed traffic with clean headers and strips its own cookies before the origin', async () => {
  const s = await setup()
  try {
    const res = await s.get('/products?x=1', { cookie: 'wk_d=device-token-abcdefghijk; theme=dark; wk_g=abc', 'x-edge-key': 'spoof', 'x-forwarded-for': '6.6.6.6' })
    assert.equal(res.status, 200)
    assert.match(res.body, /page/)
    assert.equal(res.headers['x-powered-by'], undefined)
    assert.equal(res.headers.server, undefined)
    const hit = s.seen.find((x) => x.url === '/products?x=1')!
    assert.equal(hit.headers.cookie, 'theme=dark')
    assert.equal(hit.headers['x-edge-key'], undefined)
    assert.equal(hit.headers['x-forwarded-host'], 'shop.example.com')
    assert.equal(hit.headers['x-forwarded-proto'], 'https')
    assert.ok(String(res.headers['set-cookie']).includes('session=abc'))
    await s.edge.flushUsage()
    assert.ok(s.usage.some((u) => u.host === 'shop.example.com' && u.bytes > 0), 'bandwidth is metered')
  } finally { s.close() }
})

test('edge blocks crawlers, serves the lock page in the site look, and refuses unknown hosts', async () => {
  const s = await setup()
  try {
    const bot = await s.get('/', { 'user-agent': 'GPTBot/1.1' })
    assert.equal(bot.status, 403)
    const lock = await s.get('/vault/payroll')
    assert.equal(lock.status, 403)
    assert.match(lock.body, /action="\/_s\/lock"/)
    assert.match(lock.body, /font-family:Georgia/, 'auto-captured site styles')
    assert.match(lock.body, /<header>Shop<\/header>/)
    assert.doesNotMatch(lock.body, /nche/i)
    const js = await s.get('/_s/c.js')
    assert.equal(js.status, 200)
    const unknown = await s.get('/', { host: 'other.example.com' })
    assert.equal(unknown.status, 421)
  } finally { s.close() }
})

test('edge badge injection for free sites and internal TLS ask', async () => {
  const s = await setup({ badge: true })
  try {
    const page = await s.get('/about')
    assert.match(page.body, /data-x-badge/)
    assert.doesNotMatch(page.body, /nche/i)
    const ask = (domain: string) => new Promise<number>((r) => http.get({ host: '127.0.0.1', port: s.internalPort, path: `/tls-ask?domain=${domain}` }, (res) => { res.resume(); r(res.statusCode || 0) }))
    assert.equal(await ask('shop.example.com'), 200)
    assert.equal(await ask('evil.example.com'), 404)
    assert.equal(await ask('bad_domain'), 404)
  } finally { s.close() }
})

test('edge passes WebSocket upgrades through to the origin', async () => {
  const s = await setup()
  try {
    const sock = net.connect(s.port, '127.0.0.1')
    const got = await new Promise<string>((resolve) => {
      let data = ''
      sock.on('data', (d) => {
        data += d
        if (data.includes('101') && !data.includes('echo')) sock.write('ping')
        if (data.includes('echo:ping')) resolve(data)
      })
      sock.write('GET /ws HTTP/1.1\r\nHost: shop.example.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')
    })
    assert.match(got, /101 Switching Protocols/)
    sock.destroy()
  } finally { s.close() }
})
