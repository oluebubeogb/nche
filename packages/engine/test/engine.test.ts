import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluate, evaluateStateless, ipMatches, loginLockStatus, MemoryCounters, recordLoginFailure, recordLoginSuccess, scopeMatches, signRequest, takeToken } from '../src/index.ts'
import type { RequestContext, Ruleset, Rule } from '../src/index.ts'

const bots = [
  { id: 'bot_gpt', name: 'GPTBot', category: 'ai_crawler' as const, ua_pattern: 'GPTBot', ip_ranges: ['1.2.3.0/24'], verify_method: 'none' as const },
  { id: 'bot_claude', name: 'ClaudeBot', category: 'ai_crawler' as const, ua_pattern: 'ClaudeBot', ip_ranges: [], verify_method: 'none' as const },
  { id: 'bot_headless', name: 'HeadlessChrome', category: 'headless' as const, ua_pattern: 'HeadlessChrome', ip_ranges: [], verify_method: 'none' as const },
  { id: 'bot_curl', name: 'curl', category: 'scraper' as const, ua_pattern: 'curl/', ip_ranges: [], verify_method: 'none' as const },
  { id: 'bot_google', name: 'Googlebot', category: 'search_good' as const, ua_pattern: 'Googlebot', ip_ranges: [], verify_method: 'rdns' as const },
  { id: 'bot_ext', name: 'Google-Extended', category: 'ai_crawler' as const, ua_pattern: 'Google-Extended', ip_ranges: [], verify_method: 'none' as const },
]

function rule(partial: Partial<Rule> & Pick<Rule, 'id' | 'type'>): Rule {
  return {
    scope: 'site',
    action: 'block',
    config: {},
    priority: 100,
    enabled: true,
    ...partial,
  }
}

function ruleset(rules: Rule[], extra: Partial<Ruleset> = {}): Ruleset {
  return {
    site_id: 'site_test',
    site_name: 'Example',
    config_version: 3,
    fail_mode: 'open',
    ui_prefix: '_s',
    cookie_name: 'wk',
    class_prefix: 'x',
    panic: false,
    theme: {},
    ui_classes: {},
    messages: { en: {} },
    rules,
    lists: {},
    bots,
    timeout_ms: 300,
    plan_limit: 10000,
    plan_ceiling: 50000,
    ...extra,
  }
}

function req(partial: Partial<RequestContext> = {}): RequestContext {
  return {
    ip: '102.89.34.10',
    method: 'GET',
    path: '/pricing',
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' },
    country: 'NG',
    ...partial,
  }
}

test('matches IPv4 and IPv6 CIDR ranges', () => {
  assert.equal(ipMatches('10.1.2.3', '10.0.0.0/8'), true)
  assert.equal(ipMatches('11.0.0.1', '10.0.0.0/8'), false)
  assert.equal(ipMatches('102.89.34.10', '102.89.34.10'), true)
  assert.equal(ipMatches('2001:db8:1::1', '2001:db8::/32'), true)
  assert.equal(ipMatches('2001:db9::1', '2001:db8::/32'), false)
})

test('path scope is sitewide or a pattern', () => {
  assert.equal(scopeMatches('site', '/admin'), true)
  assert.equal(scopeMatches('/admin/*', '/admin'), true)
  assert.equal(scopeMatches('/admin/*', '/admin/reports'), true)
  assert.equal(scopeMatches('/admin/*', '/administrator'), false)
  assert.equal(scopeMatches('/login', '/login'), true)
  assert.equal(scopeMatches('/login', '/login/next'), false)
})

test('blocks an exact IP and a CIDR, per path', () => {
  const rs = ruleset([
    rule({ id: 'rul_ip', type: 'ip', scope: '/admin/*', config: { values: ['203.0.113.8', '198.51.100.0/24'] } }),
  ])
  const blocked = evaluateStateless(rs, req({ ip: '203.0.113.8', path: '/admin/reports' }))
  assert.equal(blocked.decision?.decision, 'block')
  assert.equal(blocked.decision?.reason, 'ip_block')
  assert.equal(blocked.remote, false)
  const cidr = evaluateStateless(rs, req({ ip: '198.51.100.20', path: '/admin' }))
  assert.equal(cidr.decision?.reason, 'ip_block')
  const otherPath = evaluateStateless(rs, req({ ip: '203.0.113.8', path: '/blog' }))
  assert.equal(otherPath.decision?.decision, 'allow')
})

test('country rules and allow-only lists', () => {
  const country = ruleset([rule({ id: 'rul_c', type: 'country', config: { countries: ['CN', 'RU'] } })])
  assert.equal(evaluateStateless(country, req({ country: 'CN' })).decision?.reason, 'country_block')
  assert.equal(evaluateStateless(country, req({ country: '' })).decision?.decision, 'allow')

  const allow = ruleset([
    rule({ id: 'rul_a', type: 'allow_only', priority: 10, config: { ips: ['10.0.0.0/8'], countries: ['NG'] } }),
  ])
  assert.equal(evaluateStateless(allow, req({ ip: '8.8.8.8', country: 'US' })).decision?.reason, 'not_in_allow_list')
  assert.equal(evaluateStateless(allow, req({ ip: '8.8.8.8', country: 'NG' })).decision?.decision, 'allow')
  assert.equal(evaluateStateless(allow, req({ ip: '10.2.2.2', country: 'US' })).decision?.decision, 'allow')
})

test('lower priority number wins and disabled rules are ignored', () => {
  const rs = ruleset([
    rule({ id: 'rul_block', type: 'ip', priority: 20, config: { values: ['10.0.0.8'] } }),
    rule({ id: 'rul_allow', type: 'ip', action: 'allow', priority: 5, config: { values: ['10.0.0.8'] } }),
    rule({ id: 'rul_off', type: 'ip', priority: 1, enabled: false, config: { values: ['10.0.0.9'] } }),
  ])
  assert.equal(evaluateStateless(rs, req({ ip: '10.0.0.8' })).decision?.reason, 'ip_allow')
  assert.equal(evaluateStateless(rs, req({ ip: '10.0.0.9' })).decision?.decision, 'allow')
})

test('blocks known AI crawlers and headless browsers, allows a normal browser', () => {
  const rs = ruleset([
    rule({ id: 'rul_ua', type: 'ua', config: { categories: ['ai_crawler', 'ai_agent', 'headless', 'scraper'], allow_verified_search: true } }),
  ])
  const gpt = evaluateStateless(rs, req({ headers: { 'user-agent': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot' } }))
  assert.equal(gpt.decision?.decision, 'block')
  assert.equal(gpt.decision?.reason, 'ai_crawler')
  assert.equal(gpt.decision?.signals?.bot_name, 'GPTBot')
  const headless = evaluateStateless(rs, req({ headers: { 'user-agent': 'Mozilla/5.0 HeadlessChrome/120.0.0.0 Safari/537.36' } }))
  assert.equal(headless.decision?.reason, 'headless_browser')
  const curl = evaluateStateless(rs, req({ headers: { 'user-agent': 'curl/8.4.0' } }))
  assert.equal(curl.decision?.reason, 'scraper')
  const human = evaluateStateless(rs, req())
  assert.equal(human.decision?.decision, 'allow')
  assert.equal(human.remote, false)
})

test('flags a spoofed Googlebot and allows a verified one', async () => {
  const rs = ruleset([
    rule({ id: 'rul_ua', type: 'ua', config: { categories: ['ai_crawler', 'headless'], allow_verified_search: true } }),
  ])
  const google = req({ headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' } })
  const local = evaluateStateless(rs, google)
  assert.equal(local.remote, true)
  assert.equal(local.decision, null)
  const spoofed = await evaluate(rs, google, { verifyBot: async () => false })
  assert.equal(spoofed.decision, 'block')
  assert.equal(spoofed.reason, 'spoofed_crawler')
  assert.equal(spoofed.signals?.verified_ip, false)
  const verified = await evaluate(rs, google, { verifyBot: async () => true })
  assert.equal(verified.decision, 'allow')
  assert.equal(verified.reason, 'verified_search_bot')
})

test('marks a crawler outside its published range', () => {
  const rs = ruleset([
    rule({ id: 'rul_ua', type: 'ua', config: { categories: ['ai_crawler'] } }),
  ])
  const hit = evaluateStateless(rs, req({
    ip: '9.9.9.9',
    headers: { 'user-agent': 'GPTBot' },
  }))
  assert.equal(hit.decision?.signals?.outside_published_range, true)
  const inside = evaluateStateless(rs, req({
    ip: '1.2.3.9',
    headers: { 'user-agent': 'GPTBot' },
  }))
  assert.equal(inside.decision?.signals?.outside_published_range, false)
})

test('panic blocks before other rules', () => {
  const rs = ruleset([], { panic: true })
  assert.equal(evaluateStateless(rs, req()).decision?.reason, 'panic')
})

test('token bucket throttles after the limit and refills', async () => {
  const buckets = new Map<string, { tokens: number; ts: number }>()
  const rs = ruleset([
    rule({ id: 'rul_rl', type: 'rate_limit', action: 'throttle', config: { limit: 2, window_s: 10, subject: 'ip' } }),
  ])
  const hooks = {
    consumeRate: async (rule: Rule) => {
      const prev = buckets.get(rule.id) ?? null
      const taken = takeToken(prev, 1_000, 2, 10_000)
      buckets.set(rule.id, taken.state)
      return { allowed: taken.allowed, retryAfterS: taken.retryAfterS }
    },
  }
  assert.equal((await evaluate(rs, req(), hooks)).decision, 'allow')
  assert.equal((await evaluate(rs, req(), hooks)).decision, 'allow')
  const limited = await evaluate(rs, req(), hooks)
  assert.equal(limited.decision, 'throttle')
  assert.equal(limited.status, 429)
  assert.ok((limited.retry_after_s || 0) > 0)
  buckets.set('rul_rl', takeToken(buckets.get('rul_rl') ?? null, 12_000, 2, 10_000).state)
  const refilled = takeToken(buckets.get('rul_rl') ?? null, 12_000, 2, 10_000)
  assert.equal(refilled.allowed, true)
})

test('login brute force locks the identifier and a coarser IP counter', () => {
  const store = new MemoryCounters(() => 1_700_000_000_000)
  const cfg = { maxFailures: 5, windowS: 900, lockoutS: 900, ipMaxFailures: 20 }
  for (let i = 0; i < 4; i += 1) recordLoginFailure(store, 'site_test', 'hash-a', '102.89.34.10', cfg)
  assert.equal(loginLockStatus(store, 'site_test', 'hash-a', '102.89.34.10').locked, false)
  recordLoginFailure(store, 'site_test', 'hash-a', '102.89.34.10', cfg)
  const locked = loginLockStatus(store, 'site_test', 'hash-a', '102.89.34.10')
  assert.equal(locked.locked, true)
  assert.equal(locked.retryAfterS, 900)
  recordLoginSuccess(store, 'site_test', 'hash-a')
  assert.equal(loginLockStatus(store, 'site_test', 'hash-a', '102.89.34.10').locked, false)
  for (let i = 0; i < 20; i += 1) recordLoginFailure(store, 'site_test', `other-${i}`, '203.0.113.9', cfg)
  assert.equal(loginLockStatus(store, 'site_test', 'fresh', '203.0.113.9').locked, true)
})

test('stateful rules ask the SDK to call the decision API', () => {
  const rs = ruleset([
    rule({ id: 'rul_rl', type: 'rate_limit', action: 'throttle', priority: 50, config: { limit: 60, window_s: 60 } }),
  ])
  const result = evaluateStateless(rs, req())
  assert.equal(result.remote, true)
  assert.equal(result.decision, null)
})

test('HMAC signature matches the published vector', () => {
  const signature = signRequest('test-secret', 1765459200, 'POST', '/v1/decide', '{"ip":"102.89.34.10"}')
  assert.equal(signature, '5339d35849bac489952f7ab383c22fb895f361a4daa2311fc4d3127d2d92e754')
})
