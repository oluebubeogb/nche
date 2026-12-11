// Smoke test against a running API backed by real Postgres and Redis.
// Usage: SMOKE_CONFIG=/path/demo.json API_URL=http://127.0.0.1:3100 node scripts/smoke-api.ts
// The config file holds a seeded site id, key id and secret; nothing secret is printed.
import { readFileSync } from 'node:fs'
import { grantKey, openGrant, signRequest, solvePow, stepAt, totpAt } from '@nche/engine'

const cfg = JSON.parse(readFileSync(process.env.SMOKE_CONFIG || 'demo.json', 'utf8'))
const base = process.env.API_URL || 'http://127.0.0.1:3100'
const edge = process.env.EDGE_SHARED_SECRET || ''
let pass = 0
let fail = 0
const check = (name: string, ok: boolean, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`) }

async function post(path: string, payload: unknown) {
  const body = JSON.stringify(payload)
  const ts = Math.floor(Date.now() / 1000)
  const res = await fetch(base + path, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-key-id': cfg.key_id, 'x-timestamp': String(ts), 'x-signature': signRequest(cfg.secret, ts, 'POST', path, body) } })
  let json: any = null
  try { json = await res.json() } catch { /* empty */ }
  return { status: res.status, json }
}
// The SDK opens sealed grant cookies locally (AES-GCM, key from the SDK secret) and sends only the claims.
const gk = grantKey(cfg.secret, cfg.site_id)
const claims = (sealed: string, device?: string, epoch = startEpoch) => {
  const g = openGrant(gk, sealed, { site: cfg.site_id, nowMs: Date.now(), epoch, device })
  return g ? [{ m: g.m, g: g.g, sc: g.sc }] : []
}
const decide = (extra: Record<string, unknown> & { ua?: string }) => {
  const { ua, ...rest } = extra
  return post('/v1/decide', { ip: '102.89.1.10', method: 'GET', headers: { 'user-agent': ua || 'Mozilla/5.0 (Windows NT 10.0) Chrome/131', 'accept-language': 'en-NG' }, ...rest })
}

async function rulesetEpoch() {
  const ts = Math.floor(Date.now() / 1000)
  const rs: any = await (await fetch(base + '/v1/ruleset', { headers: { 'x-key-id': cfg.key_id, 'x-timestamp': String(ts), 'x-signature': signRequest(cfg.secret, ts, 'GET', '/v1/ruleset', '') } })).json()
  return Number(rs?.grant_epoch ?? rs?.ruleset?.grant_epoch)
}
await post('/v1/panic', { on: false })
await new Promise((r) => setTimeout(r, 200))
const startEpoch = await rulesetEpoch()
const health = await fetch(base + '/health')
check('GET /health', health.ok, String(health.status))

const unsigned = await fetch(base + '/v1/decide', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ip: '1.2.3.4', method: 'GET', path: '/' }) })
check('unsigned /v1/decide is rejected', unsigned.status === 401, String(unsigned.status))

const home = await decide({ path: '/' })
check('decide / allows a browser', home.json?.decision === 'allow', JSON.stringify(home.json?.decision))
const gpt = await decide({ path: '/', ua: 'Mozilla/5.0 (compatible; GPTBot/1.1)' })
check('decide / blocks GPTBot', gpt.json?.decision === 'block', `${gpt.json?.decision} ${gpt.json?.reason ?? ''}`)
const login = await decide({ path: '/login' })
check('decide /login asks for captcha', login.json?.decision === 'challenge', `${login.json?.decision} ${login.json?.challenge ?? login.json?.reason ?? ''}`)
const vault = await decide({ path: '/vault/payroll' })
check('decide /vault asks for the lock', vault.json?.decision === 'challenge', `${vault.json?.decision} ${vault.json?.challenge ?? vault.json?.reason ?? ''}`)

const ch = await post('/v1/captcha/challenge', { ip: '102.89.1.10', user_agent: 'Mozilla/5.0', accept_language: 'en', signals: { languages: 2, pointer_events: 5, fill_ms: 2500, screen_w: 1280, screen_h: 800 } })
check('captcha challenge issued', ch.status === 200 && typeof ch.json?.salt === 'string', `bits=${ch.json?.bits}`)
const t0 = Date.now()
const nonce = solvePow(ch.json.salt, ch.json.bits)
const ver = await post('/v1/captcha/verify', { token: ch.json.token, nonce, ip: '102.89.1.10' })
check('captcha verify passes', ver.json?.ok === true, `solved in ${Date.now() - t0} ms`)
const replay = await post('/v1/captcha/verify', { token: ch.json.token, nonce, ip: '102.89.1.10' })
check('captcha replay rejected (Redis once)', replay.json?.ok === false, replay.json?.reason)
const loginGranted = await decide({ path: '/login', grants: claims(ver.json.grant) })
check('captcha grant opens /login', loginGranted.json?.decision === 'allow', loginGranted.json?.decision)

const codes = (offset = 0) => cfg.lock_secrets.map((s: string) => totpAt(s, stepAt(Date.now()) + offset))
const r1 = await post('/v1/lock/attempt', { ip: '102.89.1.10', device_token: 'smoke-dev', rule_id: cfg.lock_rule, round: 1, codes: codes(-1) })
check('lock round 1 accepted', r1.json?.next === 2, JSON.stringify(r1.json?.next))
const r2 = await post('/v1/lock/attempt', { ip: '102.89.1.10', device_token: 'smoke-dev', rule_id: cfg.lock_rule, round: 2, codes: codes(0), state: r1.json?.state })
check('lock round 2 opens (step burn in Postgres)', r2.json?.next === 'open', JSON.stringify(r2.json?.next))
if (r2.json?.grant) {
  const opened = await decide({ path: '/vault/payroll', grants: claims(r2.json.grant, 'smoke-dev'), device_token: 'smoke-dev' })
  check('lock grant opens /vault', opened.json?.decision === 'allow', opened.json?.decision)
  check('lock grant will not open on another device', claims(r2.json.grant, 'other-device').length === 0)
}
const wrong = await post('/v1/lock/attempt', { ip: '102.89.1.11', device_token: 'smoke-bad', rule_id: cfg.lock_rule, round: 1, codes: ['000000', '111111', '222222'] })
check('wrong lock codes look the same as right ones in round 1', wrong.json?.next === 2 && typeof wrong.json?.state === 'string')

const link = await post('/v1/links/redeem', { token: cfg.link_token, ip: '102.89.1.12' })
check('one-time link redeems', link.json?.ok === true)
const link2 = await post('/v1/links/redeem', { token: cfg.link_token, ip: '102.89.1.12' })
check('one-time link cannot be reused', link2.json?.ok === false)

const face = await post('/v1/face/challenge', { ip: '102.89.1.13', pass: 'not-a-pass' })
check('face gate needs proof of work first', face.json?.reason === 'captcha_required', face.json?.reason)

if (edge) {
  const ask = (domain: string) => fetch(`${base}/internal/tls-ask?domain=${encodeURIComponent(domain)}`, { headers: { 'x-edge-key': edge } })
  check('tls-ask allows a verified hostname', (await ask('shop.localtest.me')).status === 200)
  check('tls-ask refuses an unverified hostname', (await ask('admin.iroko.example')).status !== 200)
  check('tls-ask refuses an unknown hostname', (await ask('evil.example.com')).status !== 200)
  const noKey = await fetch(`${base}/internal/tls-ask?domain=shop.localtest.me`)
  check('tls-ask needs the edge key', noKey.status !== 200, String(noKey.status))
  const siteRes = await fetch(`${base}/internal/edge/site?host=shop.localtest.me`, { headers: { 'x-edge-key': edge } })
  const siteJson: any = await siteRes.json().catch(() => null)
  check('edge site lookup returns origin', siteRes.ok && !!siteJson?.origin_url, String(siteRes.status))
}

const panic = await post('/v1/panic', { on: true, mode: 'block' })
check('panic switch via API', panic.status === 200 && panic.json?.ok !== false, String(panic.status))
await new Promise((r) => setTimeout(r, 300))
const afterPanic = await decide({ path: '/' })
check('panic blocks everyone', afterPanic.json?.decision === 'block', afterPanic.json?.decision)
{
  const epoch = await rulesetEpoch()
  check('ruleset shows the bumped grant epoch', epoch === startEpoch + 1, `${startEpoch} -> ${epoch}`)
  check('grants from before panic stop opening', claims(ver.json.grant, undefined, epoch).length === 0)
}
const off = await post('/v1/panic', { on: false })
check('panic off via API', off.json?.ok === true)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
