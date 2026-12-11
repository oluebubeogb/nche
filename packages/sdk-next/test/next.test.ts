import assert from 'node:assert/strict'
import test from 'node:test'
import type { Ruleset } from '@nche/engine'
import { decideNext, toResponse } from '../src/index.ts'

const ruleset: Ruleset = {
  site_id: 'site_n', site_name: 'N', config_version: 1, fail_mode: 'open', ui_prefix: '_s', cookie_name: 'wk', class_prefix: 'x', panic: false,
  theme: {}, ui_classes: {}, messages: { en: {} }, lists: {}, bots: [], timeout_ms: 300, plan_limit: 0, plan_ceiling: 0, grant_epoch: 1,
  rules: [{ id: 'rul_lock', type: 'lock', scope: '/vault*', action: 'challenge', priority: 1, enabled: true, config: { boxes: 2 } }],
}
const transport = { async send(method: string, url: string) { return url.endsWith('/v1/ruleset') ? { status: 200, headers: { etag: '"1"' }, body: JSON.stringify(ruleset) } : { status: 200, headers: {}, body: '{}' } } }
const reqFor = (path: string, init: { method?: string; cookie?: string; body?: string } = {}) => ({
  method: init.method || 'GET', nextUrl: { pathname: path }, url: `https://shop.test${path}`, ip: '1.2.3.4',
  headers: { get: (n: string) => ({ host: 'shop.test', origin: 'https://shop.test', cookie: init.cookie || '', 'content-type': 'application/x-www-form-urlencoded' } as Record<string, string>)[n.toLowerCase()] ?? null },
  text: async () => init.body || '',
})

test('next: lock gate renders a white-label page, serves the client script, and sets a device cookie', async () => {
  const opts = { baseUrl: 'http://api', keyId: 'key_next_1', secret: 'sk', transport }
  const gate = await decideNext(reqFor('/vault/a'), opts)
  assert.equal(gate.action, 'html')
  assert.equal(gate.status, 403)
  assert.match(gate.html!, /action="\/_s\/lock"/)
  assert.doesNotMatch(gate.html!, /nche/i)
  assert.ok(gate.cookies?.some((c) => c.startsWith('wk_d=')))
  const res = toResponse(gate)!
  assert.equal(res.status, 403)
  const js = await decideNext(reqFor('/_s/c.js'), opts)
  assert.equal(js.action, 'script')
  const open = await decideNext(reqFor('/about'), opts)
  assert.equal(open.action, 'next')
})

test('next: unknown ruleset keeps closed paths shut and lets the rest through', async () => {
  const down = { async send() { throw new Error('down') } }
  const opts = { baseUrl: 'http://api', keyId: 'key_next_down', secret: 'sk', transport: down, closedPaths: ['/vault'] }
  assert.equal((await decideNext(reqFor('/vault/x'), opts)).status, 403)
  assert.equal((await decideNext(reqFor('/'), opts)).action, 'next')
})
