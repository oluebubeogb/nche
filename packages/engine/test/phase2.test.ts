import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addGrant, deviceHash, evaluateStateless, grantKey, hashArgon2, honeypotNames, honeypotTripped, insideWindow, isLocked,
  issueChallenge, issuePass, leadingZeroBits, newRecoveryCode, newTotpSecret, openGrant, openGrants, powHash, readPass,
  recordFailure, recordSuccess, recoveryHash, riskScore, roundOne, roundTwo, sealGrant, solvePow, stepAt, totpAt, verifyArgon2, verifySolution,
} from '../src/index.ts'
import type { LockKey, LockSettings, RecoveryCode, Ruleset } from '../src/index.ts'

const KEY = Buffer.alloc(32, 7)
const T0 = 1_765_000_000_000

test('totp matches the RFC 6238 SHA1 vector', () => {
  const secret = Buffer.from('12345678901234567890')
  assert.equal(totpAt(secret, Math.floor(59 / 30), 8), '94287082')
  assert.equal(totpAt(secret, Math.floor(1111111109 / 30), 8), '07081804')
})

test('proof of work: solve, verify, wrong site, expiry, bad nonce', () => {
  const issued = issueChallenge(KEY, 'site_a', 0, T0, { base: 8 })
  assert.equal(issued.challenge.bits, 8)
  const nonce = solvePow(issued.challenge.salt, issued.challenge.bits)!
  assert.ok(leadingZeroBits(powHash(issued.challenge.salt, nonce)) >= 8)
  assert.equal(verifySolution(KEY, issued.token, 'site_a', { nonce }, T0).ok, true)
  assert.deepEqual(verifySolution(KEY, issued.token, 'site_b', { nonce }, T0), { ok: false, reason: 'wrong_site' })
  assert.deepEqual(verifySolution(KEY, issued.token, 'site_a', { nonce }, T0 + 10 * 60_000), { ok: false, reason: 'expired' })
  const bad = verifySolution(KEY, issued.token, 'site_a', { nonce: 'zzzz-not-it' }, T0)
  assert.equal(bad.ok, false)
  assert.equal(verifySolution(KEY, issued.token.slice(0, -2) + 'xx', 'site_a', { nonce }, T0).ok, false)
})

test('difficulty rises with risk and high risk needs the puzzle', () => {
  const low = issueChallenge(KEY, 's', 0, T0)
  const high = issueChallenge(KEY, 's', 90, T0)
  assert.ok(high.challenge.bits > low.challenge.bits)
  assert.ok(high.puzzle && high.puzzle.length === 5)
  assert.deepEqual(verifySolution(KEY, high.token, 's', { nonce: '1' }, T0), { ok: false, reason: 'puzzle_required' })
  assert.equal(verifySolution(KEY, high.token, 's', { answer: high.puzzle!.toLowerCase() }, T0).ok, true)
  assert.equal(verifySolution(KEY, high.token, 's', { answer: 'WRONG' }, T0).ok, false)
})

test('pass tokens are bound to the site and expire', () => {
  const pass = issuePass(KEY, 's', 'pow', T0, 300)
  assert.ok(readPass(KEY, pass.token, 's', T0))
  assert.equal(readPass(KEY, pass.token, 'other', T0), null)
  assert.equal(readPass(KEY, pass.token, 's', T0 + 301_000), null)
})

test('risk score flags webdriver and headless signals', () => {
  assert.ok(riskScore({ signals: { webdriver: true }, userAgent: 'HeadlessChrome', acceptLanguage: '' }).score >= 80)
  assert.ok(riskScore({ signals: { languages: 2, plugins: 3, screen_w: 1440, screen_h: 900, pointer_events: 9, fill_ms: 4000 }, userAgent: 'Mozilla/5.0', acceptLanguage: 'en' }).score < 20)
})

test('honeypot names rotate per site and week and trip when filled', () => {
  const a = honeypotNames('seed', 'site_a', T0)
  assert.ok(a.current.length > 2)
  assert.equal(honeypotTripped({ [a.current]: 'http://spam' }, [a.current]), true)
  assert.equal(honeypotTripped({ [a.current]: '' }, [a.current]), false)
  const names = new Set(Array.from({ length: 12 }, (_, i) => honeypotNames('seed', `s${i}`, T0).current))
  assert.ok(names.size > 1)
})

test('time windows in the site time zone, including overnight', () => {
  const mondayNoonLagos = Date.UTC(2026, 11, 7, 11, 0) // 12:00 in Lagos
  assert.equal(insideWindow({ days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00' }, mondayNoonLagos), true)
  assert.equal(insideWindow({ days: [6, 7], start: '08:00', end: '18:00' }, mondayNoonLagos), false)
  assert.equal(insideWindow({ start: '22:00', end: '06:00' }, Date.UTC(2026, 11, 7, 2, 0)), true)
  assert.equal(insideWindow({ start: '22:00', end: '06:00' }, mondayNoonLagos), false)
})

test('grants are opaque, site bound, device bound and die with the epoch', () => {
  const key = grantKey('sk_secret', 'site_a')
  const sealed = sealGrant(key, { s: 'site_a', k: 'key_1', m: 'duress', g: 'lock', sc: '/vault*', d: deviceHash('dev1'), e: T0 / 1000 + 60, ep: 3 })
  assert.doesNotMatch(Buffer.from(sealed, 'base64url').toString('latin1'), /duress/)
  assert.equal(openGrant(key, sealed, { site: 'site_a', nowMs: T0, epoch: 3, device: 'dev1' })?.m, 'duress')
  assert.equal(openGrant(key, sealed, { site: 'site_a', nowMs: T0, epoch: 4, device: 'dev1' }), null)
  assert.equal(openGrant(key, sealed, { site: 'site_a', nowMs: T0, epoch: 3, device: 'dev2' }), null)
  assert.equal(openGrant(key, sealed, { site: 'site_b', nowMs: T0, epoch: 3, device: 'dev1' }), null)
  assert.equal(openGrant(key, sealed, { site: 'site_a', nowMs: T0 + 120_000, epoch: 3, device: 'dev1' }), null)
  assert.equal(openGrant(grantKey('other', 'site_a'), sealed, { site: 'site_a', nowMs: T0, epoch: 3, device: 'dev1' }), null)
  assert.equal(openGrants(key, addGrant('', sealed), { site: 'site_a', nowMs: T0, epoch: 3, device: 'dev1' }).length, 1)
})

function ruleset(rules: Ruleset['rules']): Ruleset {
  return {
    site_id: 's', site_name: 'S', config_version: 1, fail_mode: 'open', ui_prefix: '_s', cookie_name: 'wk', class_prefix: 'x', panic: false,
    theme: {}, ui_classes: {}, messages: {}, rules, lists: {}, timeout_ms: 300, plan_limit: 0, plan_ceiling: 0,
    bots: [{ id: 'g', name: 'Googlebot', category: 'search_good', ua_pattern: 'Googlebot', ip_ranges: [], verify_method: 'rdns' }],
  }
}
const req = (path: string, extra: Record<string, unknown> = {}) => ({ ip: '1.2.3.4', method: 'GET', path, headers: { 'user-agent': 'Mozilla/5.0' }, ...extra })

test('decoy: allow-only returns 200 decoy, trusted device and grants pass, search bots get a block', () => {
  const rs = ruleset([{ id: 'r1', type: 'allow_only', scope: '/admin*', action: 'decoy', priority: 1, enabled: true, config: { ips: ['10.0.0.0/8'] } }])
  const d = evaluateStateless(rs, req('/admin')).decision!
  assert.equal(d.decision, 'decoy')
  assert.equal(d.status, 200)
  assert.equal(evaluateStateless(rs, req('/admin', { ip: '10.1.1.1' })).decision!.decision, 'allow')
  assert.equal(evaluateStateless(rs, req('/admin', { trusted: true })).decision!.decision, 'allow')
  assert.equal(evaluateStateless(rs, req('/admin', { grants: [{ m: 'ok', g: 'lock', sc: '/admin*' }] })).decision!.decision, 'allow')
  assert.equal(evaluateStateless(rs, req('/admin', { headers: { 'user-agent': 'Googlebot/2.1' } })).decision!.decision, 'block')
  assert.equal(evaluateStateless(rs, req('/blog')).decision!.decision, 'allow')
})

test('lock and face gates challenge until a grant; a duress grant gets the decoy', () => {
  const rs = ruleset([
    { id: 'lk', type: 'lock', scope: '/vault*', action: 'challenge', priority: 1, enabled: true, config: {} },
    { id: 'fc', type: 'face', scope: '/board*', action: 'challenge', priority: 2, enabled: true, config: {} },
  ])
  const gate = evaluateStateless(rs, req('/vault/a')).decision!
  assert.equal(gate.decision, 'challenge')
  assert.equal(gate.gate, 'lock')
  assert.equal(evaluateStateless(rs, req('/vault/a', { grants: [{ m: 'ok', g: 'lock', sc: '/vault*' }] })).decision!.decision, 'allow')
  assert.equal(evaluateStateless(rs, req('/vault/a', { grants: [{ m: 'duress', g: 'lock', sc: '/vault*' }] })).decision!.decision, 'decoy')
  assert.equal(evaluateStateless(rs, req('/board', { grants: [{ m: 'ok', g: 'lock', sc: 'site' }] })).decision!.gate, 'face')
  assert.equal(evaluateStateless({ ...rs, panic: true, panic_mode: 'decoy' }, req('/x')).decision!.decision, 'decoy')
})

// ------------------------------------------------------------------ multi-key lock
const S1 = newTotpSecret()
const S2 = newTotpSecret()
function keys(): LockKey[] {
  return [{ id: 'k1', position: 1, secret: S1, lastUsedStep: 0 }, { id: 'k2', position: 2, secret: S2, lastUsedStep: 0 }]
}
const settings: LockSettings = { windowSeconds: 120, maxFailures: 4, lockSteps: [900, 3600, 86400], minBoxes: 2, duressHash: null }
const codeAt = (secret: string, ms: number) => totpAt(secret, stepAt(ms))

test('lock: two rounds succeed only with strictly newer codes', () => {
  const ks = keys()
  const r1 = roundOne(ks, [codeAt(S1, T0), ` ${codeAt(S2, T0)} `], settings, [], T0)
  assert.ok(r1.steps.every((s) => s !== null))
  const same = roundTwo(ks, [codeAt(S1, T0), codeAt(S2, T0)], r1, settings, [], T0)
  assert.equal(same.success, false, 'same codes in round two fail')
  const later = T0 + 30_000
  const ok = roundTwo(ks, [codeAt(S1, later), codeAt(S2, later)], r1, settings, [], later)
  assert.equal(ok.success, true)
  assert.equal(ok.burn.length, 2)
})

test('lock: codes older than the window or already used fail; a wrong round one fails the attempt', () => {
  const ks = keys()
  const old = T0 - 5 * 60_000
  const r1 = roundOne(ks, [codeAt(S1, old), codeAt(S2, T0)], settings, [], T0)
  assert.equal(r1.steps[0], null)
  const used = keys().map((k) => ({ ...k, lastUsedStep: stepAt(T0) }))
  assert.ok(roundOne(used, [codeAt(S1, T0), codeAt(S2, T0)], settings, [], T0).steps.every((s) => s === null))
  const later = T0 + 30_000
  assert.equal(roundTwo(ks, [codeAt(S1, later), codeAt(S2, later)], r1, settings, [], later).success, false)
  assert.equal(roundTwo(ks, [codeAt(S1, later), codeAt(S2, later)], null, settings, [], later).success, false)
})

test('lock: recovery code satisfies its box in both rounds; duress looks like success', () => {
  const ks = keys()
  const code = newRecoveryCode()
  const codes: RecoveryCode[] = [{ id: 'rc1', keyId: 'k1', hash: recoveryHash(code), used: false }]
  const r1 = roundOne(ks, [code.toLowerCase(), codeAt(S2, T0)], settings, codes, T0)
  const later = T0 + 30_000
  const out = roundTwo(ks, ['', codeAt(S2, later)], r1, settings, codes, later)
  assert.equal(out.success, true)
  assert.deepEqual(out.recoveryUsed, ['rc1'])
  const duress = { ...settings, duressHash: hashArgon2('calm-river-42', 8192, 1) }
  assert.equal(verifyArgon2(duress.duressHash, 'calm-river-42'), true)
  assert.equal(verifyArgon2(duress.duressHash, 'calm-river-43'), false)
  const d1 = roundOne(ks, ['calm-river-42', '1'], duress, [], T0)
  assert.equal(roundTwo(ks, ['x', 'y'], d1, duress, [], later).duress, true)
})

test('lock: the 4th failure locks and escalates 15 min, 1 h, 24 h, then resets after 7 clean days', () => {
  let state = null as ReturnType<typeof recordFailure> | null
  for (let i = 0; i < 3; i++) state = recordFailure(state, settings, T0)
  assert.equal(isLocked(state, T0), false, 'three failures are tolerated')
  state = recordFailure(state, settings, T0)
  assert.equal(state.lockedUntil, T0 + 900_000)
  let t = T0 + 901_000
  for (let i = 0; i < 4; i++) state = recordFailure(state, settings, t)
  assert.equal(state.lockedUntil, t + 3_600_000)
  t += 3_601_000
  for (let i = 0; i < 4; i++) state = recordFailure(state, settings, t)
  assert.equal(state.lockedUntil, t + 86_400_000)
  const ok = recordSuccess(state, t + 86_401_000)
  const later = recordFailure(ok, settings, t + 86_401_000 + 8 * 86_400_000)
  assert.equal(later.level, 0)
  assert.equal(later.failures, 1)
})
