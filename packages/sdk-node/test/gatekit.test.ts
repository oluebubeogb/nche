import assert from 'node:assert/strict'
import test from 'node:test'
import { deviceHash, grantKey, openGrants, sealGrant } from '@nche/engine'
import type { Ruleset } from '@nche/engine'
import { GateKit, GuardClient, parseBody, parseCookies } from '../src/index.ts'
import type { GateRequest, Transport } from '../src/index.ts'

const SECRET = 'sk_live_kit'
const rs: Ruleset = {
  site_id: 'site_k', site_name: 'K', config_version: 1, fail_mode: 'open', ui_prefix: '_s', cookie_name: 'wk', class_prefix: 'x', panic: false,
  theme: {}, ui_classes: {}, messages: { en: {} }, lists: {}, bots: [], timeout_ms: 300, plan_limit: 0, plan_ceiling: 0, grant_epoch: 3, trusted_devices: [],
  honeypot: ['website', 'fax'],
  rules: [{ id: 'rul_lock', type: 'lock', scope: '/vault*', action: 'challenge', priority: 1, enabled: true, config: { boxes: 2 } }],
  decoy: { kind: 'html', html: '<h1>Back soon</h1><script>x</script>', title: 'Soon' },
}
const gk = grantKey(SECRET, 'site_k')
const seal = (g: string, sc: string, d?: string, ep = 3) => sealGrant(gk, { s: 'site_k', k: 'k', m: 'ok', g: g as 'lock', sc, d, e: Math.floor(Date.now() / 1000) + 600, ep })

function kit(reply: (path: string, body: any) => unknown) {
  const calls: Array<{ path: string; body: any }> = []
  const transport: Transport = {
    async send(_m, url, _h, body) {
      const path = new URL(url).pathname
      const parsed = JSON.parse(body || '{}')
      calls.push({ path, body: parsed })
      return { status: 200, headers: {}, body: JSON.stringify(reply(path, parsed)) }
    },
  }
  return { k: new GateKit(new GuardClient({ baseUrl: 'http://api', keyId: 'key', secret: SECRET, transport }), { secret: SECRET }), calls }
}
function req(over: Partial<GateRequest> & { cookie?: string; headers?: Record<string, string> } = {}): GateRequest {
  const headers: Record<string, string> = { host: 'shop.test', 'user-agent': 'Mozilla', ...(over.headers || {}) }
  return { method: 'GET', path: '/', query: new URLSearchParams(), ip: '1.2.3.4', header: (n) => headers[n.toLowerCase()] || '', cookies: parseCookies(over.cookie), ...over }
}
const DEV = 'device-token-abcdefghijkl'

test('context issues a device cookie once and opens only valid grants bound to this device and epoch', () => {
  const { k } = kit(() => ({}))
  const fresh = k.context(rs, req())
  assert.equal(fresh.setCookies.length, 1)
  assert.match(fresh.setCookies[0], /^wk_d=.+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/)
  const cookie = `wk_d=${DEV}; wk_g=${[seal('lock', '/vault*', deviceHash(DEV)), seal('lock', '/vault*', deviceHash('other')), seal('captcha', 'site', undefined, 2)].join('~')}`
  const ctx = k.context({ ...rs, trusted_devices: [deviceHash(DEV)!] }, req({ cookie }))
  assert.equal(ctx.setCookies.length, 0)
  assert.deepEqual(ctx.grants, [{ m: 'ok', g: 'lock', sc: '/vault*' }])
  assert.equal(ctx.trusted, true)
})

test('captcha verify keeps the grant in an HttpOnly cookie and never returns it to the page', async () => {
  const sealed = seal('captcha', 'site')
  const { k, calls } = kit((path) => (path === '/v1/captcha/verify' ? { ok: true, pass: 'p1', grant: sealed, grant_ttl_s: 1800 } : {}))
  const out = (await k.route(rs, req({ method: 'POST', path: '/_s/captcha/verify', cookie: `wk_d=${DEV}`, headers: { origin: 'https://shop.test' }, body: { token: 't', nonce: 'n' } })))!
  assert.equal(out.status, 200)
  assert.deepEqual(JSON.parse(out.body), { ok: true, pass: 'p1' })
  assert.ok(out.cookies.some((c) => c.startsWith('wk_g=') && c.includes('HttpOnly')))
  assert.equal(calls[0].body.ip, '1.2.3.4')
  assert.equal(calls[0].body.device_token, DEV)
})

test('cross-origin POSTs are refused before reaching the API', async () => {
  const { k, calls } = kit(() => ({ ok: true }))
  const out = (await k.route(rs, req({ method: 'POST', path: '/_s/captcha/challenge', headers: { origin: 'https://evil.test' }, body: {} })))!
  assert.equal(out.status, 403)
  assert.equal(calls.length, 0)
})

test('lock: round one shows round two with state, success redirects with a grant, honeypot fails silently', async () => {
  const sealed = seal('lock', '/vault*', deviceHash(DEV))
  const { k, calls } = kit((_p, body) => (body.round === 1 ? { next: 2, state: 'st' } : { next: 'open', grant: sealed, grant_ttl_s: 3600 }))
  const r1 = (await k.route(rs, req({ method: 'POST', path: '/_s/lock', cookie: `wk_d=${DEV}`, body: { 'codes[]': ['111111', '222222'], rule: 'rul_lock', round: '1', r: '/vault/pay' } })))!
  assert.equal(r1.status, 403)
  assert.match(r1.body, /name="state" value="st"/)
  const r2 = (await k.route(rs, req({ method: 'POST', path: '/_s/lock', cookie: `wk_d=${DEV}`, body: { 'codes[]': ['333333', '444444'], rule: 'rul_lock', round: '2', state: 'st', r: '/vault/pay' } })))!
  assert.equal(r2.status, 303)
  assert.equal(r2.headers.location, '/vault/pay')
  assert.ok(r2.cookies.some((c) => c.startsWith('wk_g=')))
  const before = calls.length
  const trap = (await k.route(rs, req({ method: 'POST', path: '/_s/lock', body: { 'codes[]': ['1', '2'], rule: 'rul_lock', round: '1', website: 'spam' } })))!
  assert.equal(trap.status, 403)
  assert.equal(calls.length, before, 'honeypot never reaches the API')
  const evil = (await k.route(rs, req({ method: 'POST', path: '/_s/lock', cookie: `wk_d=${DEV}`, body: { 'codes[]': ['3', '4'], rule: 'rul_lock', round: '2', state: 'st', r: '//evil.test' } })))!
  assert.equal(evil.headers.location, '/')
})

test('one-time link redeems, sets the grant and strips the token from the URL', async () => {
  const sealed = seal('link', '/vault*', undefined)
  const { k } = kit(() => ({ ok: true, grant: sealed, grant_ttl_s: 600 }))
  const out = (await k.link(rs, req({ path: '/vault', query: new URLSearchParams('k=abcdefghijklmnopqrstuvwx&tab=2'), cookie: `wk_d=${DEV}` })))!
  assert.equal(out.status, 303)
  assert.equal(out.headers.location, '/vault?tab=2')
  const grantCookie = decodeURIComponent(out.cookies.find((c) => c.startsWith('wk_g='))!.split(';')[0].slice(5))
  assert.equal(openGrants(gk, grantCookie, { site: 'site_k', nowMs: Date.now(), epoch: 3 }).length, 1)
})

test('render: decoy is a calm 200 without scripts; gates are 403 no-store pages; face verify hides duress', async () => {
  const { k } = kit(() => ({ next: 'decoy' }))
  const decoy = k.render(rs, req(), { decision: 'decoy', status: 200, reason: 'x' })
  assert.equal(decoy.status, 200)
  assert.match(decoy.body, /Back soon/)
  assert.doesNotMatch(decoy.body, /<script/)
  const lock = k.render(rs, req({ path: '/vault' }), { decision: 'challenge', status: 403, reason: 'lock_required', gate: 'lock', rule_id: 'rul_lock' })
  assert.equal(lock.status, 403)
  assert.equal(lock.headers['cache-control'], 'private, no-store')
  const face = (await k.route(rs, req({ method: 'POST', path: '/_s/face/verify', body: { challenge: 'c', image: 'i', frames: ['a', 'b', 'c'], rule_id: 'rul_f' } })))!
  assert.deepEqual(JSON.parse(face.body), { next: 'decoy' })
  const js = (await k.route(rs, req({ path: '/_s/c.js' })))!
  assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8')
})

test('parseBody handles urlencoded arrays and JSON', () => {
  assert.deepEqual(parseBody('codes%5B%5D=1&codes%5B%5D=2&rule=r', 'application/x-www-form-urlencoded'), { 'codes[]': ['1', '2'], rule: 'r' })
  assert.deepEqual(parseBody('{"a":1}', 'application/json'), { a: 1 })
})
