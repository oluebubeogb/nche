import assert from 'node:assert/strict'
import test from 'node:test'
import { signRequest } from '@nche/engine'
import type { Ruleset } from '@nche/engine'
import { buildApp } from '../src/app.ts'
import { loadMasterKey } from '../src/crypto.ts'
import { MemoryStore } from '../src/store.ts'

const master = loadMasterKey('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
const secret = 'sk_live_test_secret'
const ruleset: Ruleset = {
  site_id: 'site_test',
  site_name: 'Example',
  config_version: 4,
  fail_mode: 'open',
  ui_prefix: '_s',
  cookie_name: 'wk',
  class_prefix: 'x',
  panic: false,
  theme: {},
  ui_classes: {},
  messages: { en: { 'block.title': 'Request blocked', 'block.body': 'This request was not accepted.' } },
  rules: [
    { id: 'rul_ua', type: 'ua', scope: 'site', action: 'block', priority: 10, enabled: true, config: { categories: ['ai_crawler', 'headless'], allow_verified_search: true } },
    { id: 'rul_login', type: 'login_guard', scope: '/login*', action: 'block', priority: 20, enabled: true, config: { max_failures: 5, window_s: 900, lockout_s: 900, ip_max_failures: 20 } },
  ],
  lists: {},
  bots: [
    { id: 'bot_gpt', name: 'GPTBot', category: 'ai_crawler', ua_pattern: 'GPTBot', ip_ranges: [], verify_method: 'none' },
    { id: 'bot_google', name: 'Googlebot', category: 'search_good', ua_pattern: 'Googlebot', ip_ranges: [], verify_method: 'rdns' },
  ],
  timeout_ms: 300,
  plan_limit: 3,
  plan_ceiling: 4,
}

function signed(method: string, path: string, body: string, timestamp = 1_765_000_000) {
  return {
    'content-type': 'application/json',
    'x-key-id': 'key_test',
    'x-timestamp': String(timestamp),
    'x-signature': signRequest(secret, timestamp, method, path, body),
  }
}

async function appFor(store = new MemoryStore()) {
  store.keys.set('key_test', { keyId: 'key_test', secret, kind: 'secret', siteId: 'site_test', revoked: false })
  store.rulesets.set('site_test', structuredClone(ruleset))
  const lines: string[] = []
  const app = await buildApp({
    store,
    master,
    keyId: 'k1',
    now: () => 1_765_000_000_000,
    verifyBot: async () => false,
    logger: { level: 'info', stream: { write: (chunk: string) => { lines.push(String(chunk)) } } },
  })
  return { app, store, lines }
}

test('rejects a bad signature, a skewed timestamp, and an unknown field', async () => {
  const { app } = await appFor()
  const body = JSON.stringify({ ip: '203.0.113.10', method: 'GET', path: '/pricing' })
  const bad = await app.inject({ method: 'POST', url: '/v1/decide', headers: { ...signed('POST', '/v1/decide', body), 'x-signature': '00' }, payload: body })
  assert.equal(bad.statusCode, 401)
  assert.equal(bad.json().error.code, 'bad_signature')
  const skewed = await app.inject({ method: 'POST', url: '/v1/decide', headers: signed('POST', '/v1/decide', body, 10), payload: body })
  assert.equal(skewed.statusCode, 401)
  assert.equal(skewed.json().error.code, 'timestamp_skew')
  const extra = JSON.stringify({ ip: '203.0.113.10', method: 'GET', path: '/pricing', email: 'a@b.test' })
  const invalid = await app.inject({ method: 'POST', url: '/v1/decide', headers: signed('POST', '/v1/decide', extra), payload: extra })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error.code, 'invalid_request')
  await app.close()
})

test('allows a bearer token only on the ruleset route', async () => {
  const { app } = await appFor()
  const denied = await app.inject({ method: 'POST', url: '/v1/decide', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, payload: { ip: '203.0.113.10', method: 'GET', path: '/' } })
  assert.equal(denied.statusCode, 401)
  const ok = await app.inject({ method: 'GET', url: '/v1/ruleset', headers: { authorization: `Bearer ${secret}` } })
  assert.equal(ok.statusCode, 200)
  assert.equal(ok.json().site_id, 'site_test')
  assert.ok(ok.headers.etag)
  const cached = await app.inject({ method: 'GET', url: '/v1/ruleset', headers: { authorization: `Bearer ${secret}`, 'if-none-match': String(ok.headers.etag) } })
  assert.equal(cached.statusCode, 304)
  await app.close()
})

test('blocks GPTBot, flags a spoofed Googlebot, and does not log the raw IP', async () => {
  const { app, store, lines } = await appFor()
  const ip = '203.0.113.77'
  const gptBody = JSON.stringify({ ip, method: 'GET', path: '/pricing', headers: { 'user-agent': 'Mozilla/5.0 compatible GPTBot/1.1' } })
  const gpt = await app.inject({ method: 'POST', url: '/v1/decide', headers: signed('POST', '/v1/decide', gptBody), payload: gptBody })
  assert.equal(gpt.statusCode, 200)
  assert.equal(gpt.json().decision, 'block')
  assert.equal(gpt.json().reason, 'ai_crawler')
  assert.equal(gpt.json().status, 403)
  assert.equal(gpt.headers.server, 'web')
  assert.equal(store.events[0]?.ipTrunc, '203.0.113.0')
  assert.equal(store.events[0]?.ipFull, ip)
  const googleBody = JSON.stringify({ ip: '198.51.100.20', method: 'GET', path: '/', headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' } })
  const google = await app.inject({ method: 'POST', url: '/v1/decide', headers: signed('POST', '/v1/decide', googleBody), payload: googleBody })
  assert.equal(google.json().reason, 'spoofed_crawler')
  assert.equal(google.json().signals.verified_ip, false)
  const logged = lines.join('\n')
  assert.equal(logged.includes(ip), false)
  assert.equal(logged.includes('GPTBot'), false)
  await app.close()
})

test('locks a login identifier and returns the plan ceiling', async () => {
  const { app, store } = await appFor()
  store.rulesets.get('site_test')!.plan_ceiling = 1
  for (let i = 0; i < 5; i += 1) {
    const body = JSON.stringify({ ip: '192.0.2.8', success: false, identifier_hash: 'abc123' })
    const report = await app.inject({ method: 'POST', url: '/v1/login/report', headers: signed('POST', '/v1/login/report', body), payload: body })
    assert.equal(report.statusCode, 200)
  }
  const decideBody = JSON.stringify({ ip: '192.0.2.8', method: 'POST', path: '/login', login_identifier_hash: 'abc123' })
  const locked = await app.inject({ method: 'POST', url: '/v1/decide', headers: signed('POST', '/v1/decide', decideBody), payload: decideBody })
  assert.equal(locked.json().reason, 'login_guard')
  const again = JSON.stringify({ ip: '192.0.2.15', method: 'GET', path: '/pricing' })
  const ceiling = await app.inject({ method: 'POST', url: '/v1/decide', headers: signed('POST', '/v1/decide', again), payload: again })
  assert.equal(ceiling.statusCode, 402)
  assert.equal(ceiling.json().error.code, 'plan_ceiling')
  await app.close()
})

test('health does not require a key', async () => {
  const { app } = await appFor()
  const health = await app.inject({ method: 'GET', url: '/health' })
  assert.equal(health.statusCode, 200)
  assert.equal(health.json().ok, true)
  await app.close()
})
