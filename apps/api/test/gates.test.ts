import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { grantKey, newTotpSecret, openGrant, recoveryHash, signRequest, solvePow, stepAt, totpAt } from '@nche/engine'
import type { Ruleset } from '@nche/engine'
import { buildApp } from '../src/app.ts'
import { loadMasterKey } from '../src/crypto.ts'
import { createFaceProvider, FRAME_SIZE } from '../src/face.ts'
import type { FaceProvider } from '../src/face.ts'
import { MemoryStore } from '../src/store.ts'

const master = loadMasterKey('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
const secret = 'sk_live_gate_secret'
const EDGE = 'edge-shared-secret-0123456789abcdef'
let clock = 1_765_000_000_000
const S1 = newTotpSecret()
const S2 = newTotpSecret()
const RECOVERY = 'ABCDEF-GHIJKL-MNOPQR-STUVWX'

function baseRuleset(): Ruleset {
  return {
    site_id: 'site_g', site_name: 'G', config_version: 1, fail_mode: 'open', ui_prefix: '_s', cookie_name: 'wk', class_prefix: 'x',
    panic: false, theme: {}, ui_classes: {}, messages: {}, lists: {}, bots: [], timeout_ms: 300, plan_limit: 0, plan_ceiling: 0,
    grant_epoch: 1, grant_ttl_s: 3600, trusted_devices: [],
    features: { captcha: true, decoy: true, links: true, lock: true, face: true, proxy: true },
    rules: [
      { id: 'rul_lock', type: 'lock', scope: '/vault*', action: 'challenge', priority: 1, enabled: true, config: {} },
      { id: 'rul_face', type: 'face', scope: '/board*', action: 'challenge', priority: 2, enabled: true, config: {} },
    ],
  }
}

class FakeFace implements FaceProvider {
  readonly name = 'fake'
  readonly model = 'Facenet512'
  calls = 0
  async capabilities() { return { antiSpoofing: true, models: ['Facenet512'] } }
  async represent(image: string) {
    this.calls++
    const v = image === 'stranger' ? Array.from({ length: 128 }, (_, i) => (i % 2 ? 1 : -1)) : Array.from({ length: 128 }, () => 1)
    return { embedding: v, model: 'Facenet512', detector: 'retinaface' }
  }
}

async function setup(opts: { floor?: number; face?: FaceProvider } = {}) {
  const store = new MemoryStore()
  store.keys.set('key_g', { keyId: 'key_g', secret, kind: 'secret', siteId: 'site_g', revoked: false })
  store.rulesets.set('site_g', baseRuleset())
  store.locks.set('site_g:rul_lock', {
    configId: 'lck_1', ruleId: 'rul_lock', scope: '/vault*', grantTtlS: 3600,
    settings: { windowSeconds: 120, maxFailures: 4, lockSteps: [900, 3600, 86400], minBoxes: 2, duressHash: null },
    keys: [{ id: 'k1', position: 1, secret: S1, lastUsedStep: 0 }, { id: 'k2', position: 2, secret: S2, lastUsedStep: 0 }],
    recovery: [{ id: 'rc1', keyId: 'k1', hash: recoveryHash(RECOVERY), used: false }],
  })
  const face = opts.face ?? new FakeFace()
  const app = await buildApp({ store, master, keyId: 'k1', now: () => clock, logger: false, face, edgeSecret: EDGE, lockFloorMs: opts.floor ?? 0, verifyBot: async () => false })
  const post = async (path: string, payload: unknown) => {
    const body = JSON.stringify(payload)
    const ts = Math.floor(clock / 1000)
    const res = await app.inject({ method: 'POST', url: path, payload: body, headers: { 'content-type': 'application/json', 'x-key-id': 'key_g', 'x-timestamp': String(ts), 'x-signature': signRequest(secret, ts, 'POST', path, body) } })
    return { status: res.statusCode, json: res.json() as Record<string, any>, raw: res }
  }
  return { app, store, post, face }
}

const code = (s: string, ms = clock) => totpAt(s, stepAt(ms))
const gk = grantKey(secret, 'site_g')
const open = (g: string, device?: string) => openGrant(gk, g, { site: 'site_g', nowMs: clock, epoch: 1, device })

async function attempt(post: Awaited<ReturnType<typeof setup>>['post'], r1: string[], r2: string[], extra: Record<string, unknown> = {}) {
  const first = await post('/v1/lock/attempt', { ip: '5.6.7.8', device_token: 'dev1', rule_id: 'rul_lock', round: 1, codes: r1, ...extra })
  assert.equal(first.json.next, 2)
  clock += 30_000
  const second = await post('/v1/lock/attempt', { ip: '5.6.7.8', device_token: 'dev1', rule_id: 'rul_lock', round: 2, codes: r2(), state: first.json.state, ...extra } as never)
  return second.json
}
type R2 = () => string[]
const fresh: R2 = () => [code(S1), code(S2)]

test('captcha: issue, solve, single-use token, replay rejected, redeem once', async () => {
  const { post } = await setup()
  const ch = await post('/v1/captcha/challenge', { ip: '1.1.1.1', user_agent: 'Mozilla/5.0', accept_language: 'en', signals: { languages: 2, pointer_events: 4, fill_ms: 3000, screen_w: 1200, screen_h: 800 } })
  assert.equal(ch.status, 200)
  assert.equal(ch.json.puzzle, null)
  const nonce = solvePow(ch.json.salt, ch.json.bits)!
  const ok = await post('/v1/captcha/verify', { token: ch.json.token, nonce, ip: '1.1.1.1' })
  assert.equal(ok.json.ok, true)
  const replay = await post('/v1/captcha/verify', { token: ch.json.token, nonce, ip: '1.1.1.1' })
  assert.deepEqual(replay.json, { ok: false, reason: 'replayed' })
  assert.equal((await post('/v1/captcha/redeem', { pass: ok.json.pass })).json.ok, true)
  assert.equal((await post('/v1/captcha/redeem', { pass: ok.json.pass })).json.ok, false)
  assert.equal(open(ok.json.grant)?.g, 'captcha')
  const bot = await post('/v1/captcha/challenge', { ip: '1.1.1.1', user_agent: 'HeadlessChrome', signals: { webdriver: true } })
  assert.ok(bot.json.puzzle, 'headless risk gets the puzzle fallback')
  assert.ok(bot.json.bits > ch.json.bits)
})

test('lock: correct codes in both rounds open with a device-bound grant; codes are never reusable', async () => {
  const { post, store } = await setup()
  const out = await attempt(post, [code(S1), code(S2)], fresh)
  assert.equal(out.next, 'open')
  assert.equal(open(out.grant, 'dev1')?.sc, '/vault*')
  assert.equal(open(out.grant, 'dev2'), null)
  assert.equal(store.alerts.some((a) => a.kind === 'new_device'), true)
  // Replay the same round-two codes immediately: they are burned.
  const again = await attempt(post, [code(S1, clock - 30_000), code(S2, clock - 30_000)], () => [code(S1, clock - 30_000), code(S2, clock - 30_000)])
  assert.equal(again.next, 1)
})

test('lock: wrong codes give the same response shape in both rounds (no cue)', async () => {
  const { post } = await setup()
  const good1 = await post('/v1/lock/attempt', { ip: '9.9.9.9', device_token: 'a', rule_id: 'rul_lock', round: 1, codes: [code(S1), code(S2)] })
  const bad1 = await post('/v1/lock/attempt', { ip: '9.9.9.9', device_token: 'a', rule_id: 'rul_lock', round: 1, codes: ['000000', 'nope'] })
  assert.deepEqual(Object.keys(good1.json).sort(), Object.keys(bad1.json).sort())
  assert.equal(good1.json.state.length > 40, true)
  assert.equal(Math.abs(good1.json.state.length - bad1.json.state.length) < 80, true)
  const missing = await post('/v1/lock/attempt', { ip: '9.9.9.9', device_token: 'a', rule_id: 'rul_unknown', round: 1, codes: ['1', '2'] })
  assert.deepEqual(Object.keys(missing.json).sort(), ['next', 'state'])
})

test('lock: round two needs newer codes than round one', async () => {
  const { post } = await setup()
  const r1 = [code(S1), code(S2)]
  const first = await post('/v1/lock/attempt', { ip: '5.5.5.5', device_token: 'z', rule_id: 'rul_lock', round: 1, codes: r1 })
  const second = await post('/v1/lock/attempt', { ip: '5.5.5.5', device_token: 'z', rule_id: 'rul_lock', round: 2, codes: r1, state: first.json.state })
  assert.equal(second.json.next, 1)
})

test('lock: 4th failure locks silently per device+IP; correct codes then fail; other devices unaffected; trusted bypass skips counter', async () => {
  const { post, store } = await setup()
  for (let i = 0; i < 4; i++) assert.equal((await attempt(post, ['1', '2'], () => ['3', '4'])).next, 1)
  assert.equal(store.alerts.some((a) => a.kind === 'lockout'), true)
  assert.equal((await attempt(post, [code(S1), code(S2)], fresh)).next, 1, 'locked: right codes still fail silently')
  const other = await post('/v1/lock/attempt', { ip: '5.6.7.8', device_token: 'dev-other', rule_id: 'rul_lock', round: 1, codes: [code(S1), code(S2)] })
  clock += 30_000
  const otherOut = await post('/v1/lock/attempt', { ip: '5.6.7.8', device_token: 'dev-other', rule_id: 'rul_lock', round: 2, codes: fresh(), state: other.json.state })
  assert.equal(otherOut.json.next, 'open')
  clock += 16 * 60_000
  const { post: post2, store: store2 } = await setup()
  for (let i = 0; i < 6; i++) await attempt(post2, ['1', '2'], () => ['3', '4'], { face_grant: true })
  assert.equal([...store2.subjects.values()].length, 0, 'trusted attempts are not counted')
  assert.equal((await attempt(post2, [code(S1), code(S2)], fresh, { face_grant: true })).next, 'open')
})

test('lock: recovery code works once; duress returns a duress grant and a silent alert', async () => {
  const { post, store } = await setup()
  const out = await attempt(post, [RECOVERY, code(S2)], () => ['', code(S2)])
  assert.equal(out.next, 'open')
  assert.equal(store.alerts.some((a) => a.kind === 'recovery_used'), true)
  clock += 60_000
  assert.equal((await attempt(post, [RECOVERY, code(S2)], () => ['', code(S2)])).next, 1, 'burned recovery code fails')
  const { hashArgon2 } = await import('@nche/engine')
  store.locks.get('site_g:rul_lock')!.settings.duressHash = hashArgon2('quiet-harbour', 8192, 1)
  clock += 60_000
  const d = await attempt(post, ['quiet-harbour', '1'], () => ['x', 'y'])
  assert.equal(d.next, 'open')
  assert.equal(open(d.grant, 'dev1')?.m, 'duress')
  assert.equal(store.alerts.some((a) => a.kind === 'duress'), true)
})

test('lock: responses are padded so timing spread stays small', async () => {
  const { post } = await setup({ floor: 120 })
  const times: number[] = []
  for (const codes of [[code(S1), code(S2)], ['1', '2'], ['999999', ''], [code(S1), '0']]) {
    const t = performance.now()
    await post('/v1/lock/attempt', { ip: '7.7.7.7', device_token: 't', rule_id: 'rul_lock', round: 1, codes })
    times.push(performance.now() - t)
  }
  assert.ok(Math.min(...times) >= 115)
  assert.ok(Math.max(...times) - Math.min(...times) < 60, `spread ${Math.max(...times) - Math.min(...times)}`)
})

test('one-time links are single use and scoped', async () => {
  const { post, store } = await setup()
  store.links.set(createHash('sha256').update('tok-123').digest('hex'), { siteId: 'site_g', scope: '/vault*', maxUses: 1, uses: 0, expiresAt: clock + 60_000 })
  const first = await post('/v1/links/redeem', { token: 'tok-123', ip: '1.1.1.1' })
  assert.equal(first.json.ok, true)
  assert.equal(open(first.json.grant)?.g, 'link')
  assert.equal((await post('/v1/links/redeem', { token: 'tok-123', ip: '1.1.1.1' })).json.ok, false)
  const [a, b] = await Promise.all([post('/v1/links/redeem', { token: 'tok-123', ip: '1.1.1.1' }), post('/v1/links/redeem', { token: 'tok-123', ip: '1.1.1.1' })])
  assert.equal([a.json.ok, b.json.ok].filter(Boolean).length, 0)
})

function frames(moving: boolean): string[] {
  return Array.from({ length: 4 }, (_, f) => Buffer.from(Array.from({ length: FRAME_SIZE * FRAME_SIZE }, (_, p) => (moving ? (p * 7 + f * 40) % 256 : 128))).toString('base64'))
}

async function facePass(post: Awaited<ReturnType<typeof setup>>['post']) {
  const ch = await post('/v1/captcha/challenge', { ip: '3.3.3.3', user_agent: 'Mozilla', accept_language: 'en' })
  const v = await post('/v1/captcha/verify', { token: ch.json.token, nonce: solvePow(ch.json.salt, ch.json.bits)!, ip: '3.3.3.3' })
  return v.json.pass as string
}

test('face: needs proof-of-work first, enrolled face opens, stranger and still photo get the decoy, enrolment needs consent', async () => {
  const face = new FakeFace()
  const { post, store } = await setup({ face })
  assert.equal((await post('/v1/face/challenge', { ip: '3.3.3.3', pass: 'bogus' })).json.reason, 'captcha_required')
  store.invites.set(createHash('sha256').update('inv-1').digest('hex'), { id: 'fi1', siteId: 'site_g', subjectId: 'fs1', expiresAt: clock + 3600_000, used: false })
  assert.equal((await post('/v1/face/enrol', { ip: '3.3.3.3', invite: 'inv-1', consent: { accepted: false, version: 'v1' }, images: ['a', 'b'] })).json.ok, false)
  assert.equal((await post('/v1/face/enrol', { ip: '3.3.3.3', invite: 'inv-1', consent: { accepted: true, version: 'v1' }, images: ['a', 'b'] })).json.ok, true)
  assert.equal((await post('/v1/face/enrol', { ip: '3.3.3.3', invite: 'inv-1', consent: { accepted: true, version: 'v1' }, images: ['a', 'b'] })).json.ok, false, 'invite is single use')
  assert.equal(store.consents.length, 1)
  const run = async (image: string, moving: boolean) => {
    const c = await post('/v1/face/challenge', { ip: '3.3.3.3', device_token: 'fd', pass: await facePass(post) })
    assert.equal(c.json.ok, true)
    clock += 2000
    return (await post('/v1/face/verify', { ip: '3.3.3.3', device_token: 'fd', challenge: c.json.challenge, image, frames: frames(moving), rule_id: 'rul_face' })).json
  }
  const pass = await run('me', true)
  assert.equal(pass.next, 'open')
  assert.equal(open(pass.grant, 'fd')?.g, 'face')
  assert.equal((await run('stranger', true)).next, 'decoy')
  const before = face.calls
  assert.equal((await run('me', false)).next, 'decoy', 'a still image fails liveness')
  assert.equal(face.calls, before, 'liveness failure costs no provider call')
})

test('face adapter: deepface.dev request shape, spoof 422, 429 backoff within budget', async () => {
  const seen: Array<{ url: string; headers: Record<string, string>; body?: string }> = []
  let n = 0
  const fetcher = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    seen.push({ url, headers: init.headers, body: init.body })
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => ({ status, headers: { get: (k: string) => headers[k] ?? null }, text: async () => JSON.stringify(body) })
    if (url.endsWith('/capabilities')) return reply(200, { models: ['Facenet512'], features: { anti_spoofing: true } })
    n++
    if (n === 1) return reply(429, { error: 'rate' }, { 'retry-after': '0' })
    if (n === 2) return reply(200, { results: [{ embedding: Array.from({ length: 512 }, () => 0.1) }] })
    return reply(422, { error: 'spoof_detected' })
  }
  const provider = createFaceProvider({ FACE_PROVIDER: 'deepface_dev', DEEPFACE_API_KEY: 'test-key', DEEPFACE_BASE_URL: 'https://api.example.test' }, fetcher)!
  const rep = await provider.represent('aGVsbG8=')
  assert.equal(rep.embedding.length, 512)
  const call = seen.find((s) => s.url.endsWith('/represent'))!
  assert.equal(call.headers['x-api-key'], 'test-key')
  const body = JSON.parse(call.body!)
  assert.equal(body.model_name, 'Facenet512')
  assert.equal(body.anti_spoofing, true)
  assert.match(body.img, /^data:image\/jpeg;base64,/)
  await assert.rejects(provider.represent('aGVsbG8='), /spoof_detected/)
  assert.equal(createFaceProvider({ FACE_PROVIDER: 'deepface_dev' }), null, 'no key, no provider: face gate fails closed')
})

test('tls ask: only verified, active, proxy-plan hostnames; needs the edge secret', async () => {
  const { app, store } = await setup()
  store.hostnames.set('www.client.test', { hostname: 'www.client.test', siteId: 'site_g', verified: true, active: true, siteActive: true, proxyAllowed: true, originUrl: 'https://origin.client.test' })
  store.hostnames.set('new.client.test', { hostname: 'new.client.test', siteId: 'site_g', verified: false, active: true, siteActive: true, proxyAllowed: true, originUrl: null })
  const ask = (domain: string, key = EDGE) => app.inject({ method: 'GET', url: `/internal/tls-ask?domain=${domain}`, headers: { 'x-edge-key': key } })
  assert.equal((await ask('www.client.test')).statusCode, 200)
  assert.equal((await ask('new.client.test')).statusCode, 404)
  assert.equal((await ask('evil.test')).statusCode, 404)
  assert.equal((await ask('www.client.test', 'wrong')).statusCode, 401)
  store.edgeSites.set('site_g', { siteId: 'site_g', originUrl: 'https://origin.client.test', shellMode: 'template', shellRef: null, shellTemplate: '<main><!--slot--></main>', cacheEnabled: false })
  const site = await app.inject({ method: 'GET', url: '/internal/edge/site?host=www.client.test', headers: { 'x-edge-key': EDGE } })
  assert.equal(site.json().site_id, 'site_g')
})

test('panic API revokes grants by bumping the epoch', async () => {
  const { post, store } = await setup()
  const res = await post('/v1/panic', { on: true, mode: 'decoy' })
  assert.equal(res.json.ok, true)
  assert.equal(store.rulesets.get('site_g')!.grant_epoch, 2)
  assert.equal(store.rulesets.get('site_g')!.panic_mode, 'decoy')
})
