import assert from 'node:assert/strict'
import test from 'node:test'
import { signRequest } from '@nche/engine'
import type { Ruleset } from '@nche/engine'
import { createMiddleware } from '../src/index.ts'
import type { NodeRequest, NodeResponse, Transport } from '../src/index.ts'

const ruleset: Ruleset = {
  site_id: 'site_test',
  site_name: 'Example',
  config_version: 1,
  fail_mode: 'open',
  ui_prefix: '_s',
  cookie_name: 'wk',
  class_prefix: 'x',
  panic: false,
  theme: {},
  ui_classes: {},
  messages: { en: { 'block.title': 'Request blocked', 'block.body': 'This request was not accepted.' } },
  rules: [
    { id: 'rul_ua', type: 'ua', scope: 'site', action: 'block', priority: 10, enabled: true, config: { categories: ['ai_crawler', 'headless', 'scraper'] } },
    { id: 'rul_rl', type: 'rate_limit', scope: '/search*', action: 'throttle', priority: 50, enabled: true, config: { limit: 2, window_s: 60 } },
  ],
  lists: {},
  bots: [
    { id: 'bot_gpt', name: 'GPTBot', category: 'ai_crawler', ua_pattern: 'GPTBot', ip_ranges: [], verify_method: 'none' },
  ],
  timeout_ms: 300,
  plan_limit: 100,
  plan_ceiling: 500,
}

function transport(handler: (method: string, url: string, body: string) => { status: number; body: string; headers?: Record<string, string> } | Promise<never>): Transport & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    async send(method: string, url: string, _headers: Record<string, string>, body: string) {
      calls.push(`${method} ${url}`)
      const result = await handler(method, url, body)
      return { status: result.status, body: result.body, headers: result.headers || {} }
    },
  }
}

function run(middleware: ReturnType<typeof createMiddleware>, req: Partial<NodeRequest>) {
  const res: NodeResponse & { statusCode: number; body: string; headers: Record<string, string> } = {
    statusCode: 200,
    body: '',
    headers: {},
    status(code: number) { this.statusCode = code; return this },
    setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; return this },
    send(body: string) { this.body = body },
  }
  let nexted = false
  const request: NodeRequest = {
    method: 'GET',
    path: '/',
    ip: '102.89.34.10',
    headers: { 'user-agent': 'Mozilla/5.0 Chrome/120' },
    ...req,
  }
  return new Promise<{ res: typeof res; nexted: boolean }>((resolve, reject) => {
    middleware(request, res, (err) => {
      if (err) reject(err)
      nexted = true
      resolve({ res, nexted })
    }).then(() => {
      if (!nexted) resolve({ res, nexted })
    }).catch(reject)
  })
}

test('blocks a known crawler locally and does not call decide', async () => {
  const fake = transport(() => ({ status: 200, body: JSON.stringify(ruleset), headers: { etag: 'v1' } }))
  const middleware = createMiddleware({ baseUrl: 'http://api.test', keyId: 'key_test', secret: 'secret', transport: fake, refreshMs: 60_000 })
  const result = await run(middleware, { headers: { 'user-agent': 'GPTBot/1.1' }, path: '/pricing' })
  assert.equal(result.nexted, false)
  assert.equal(result.res.statusCode, 403)
  assert.match(result.res.body, /Request blocked/)
  assert.doesNotMatch(result.res.body, /nche/i)
  assert.equal(result.res.headers['cache-control'], 'private, no-store')
  assert.ok(fake.calls.every((call) => !call.includes('/v1/decide')))
})

test('calls decide for a rate-limited path and fails open when the call times out', async () => {
  let decideCalls = 0
  const fake = transport((method, url) => {
    if (url.endsWith('/v1/ruleset')) return { status: 200, body: JSON.stringify(ruleset), headers: { etag: 'v1' } }
    decideCalls += 1
    return new Promise(() => undefined) as Promise<never>
  })
  const middleware = createMiddleware({ baseUrl: 'http://api.test', keyId: 'key_test', secret: 'secret', timeoutMs: 30, transport: fake, refreshMs: 60_000 })
  const result = await run(middleware, { path: '/search' })
  assert.equal(result.nexted, true)
  assert.equal(decideCalls, 1)
})

test('opens the circuit after repeated failures', async () => {
  let decideCalls = 0
  const fake = transport((method, url) => {
    if (url.endsWith('/v1/ruleset')) return { status: 200, body: JSON.stringify({ ...ruleset, fail_mode: 'open' }), headers: { etag: 'v1' } }
    decideCalls += 1
    throw new Error('down')
  })
  const middleware = createMiddleware({ baseUrl: 'http://api.test', keyId: 'key_test', secret: 'secret', transport: fake, refreshMs: 60_000 })
  for (let i = 0; i < 6; i += 1) await run(middleware, { path: '/search' })
  assert.equal(decideCalls, 5)
})

test('signs requests with the shared HMAC vector', () => {
  assert.equal(signRequest('test-secret', 1765459200, 'post', '/v1/decide', '{"ip":"102.89.34.10"}'), '5339d35849bac489952f7ab383c22fb895f361a4daa2311fc4d3127d2d92e754')
})
