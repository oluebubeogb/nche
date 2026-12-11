import { matchBot } from './bots.ts'
import { header, ipInList, scopeMatches } from './net.ts'
import { insideWindow } from './timewindow.ts'
import type { Decision, GateKind, GrantLike, Hooks, RequestContext, Rule, Ruleset, StatelessResult } from './types.ts'

const REMOTE = Symbol('remote')
const STATEFUL = new Set(['rate_limit', 'login_guard'])

export function evaluateStateless(ruleset: Ruleset, req: RequestContext): StatelessResult {
  if (ruleset.panic) return { decision: tag(panicDecision(ruleset), ruleset), remote: false }
  const rules = active(ruleset)
  let remote = false
  let remoteReason: string | undefined
  for (const rule of rules) {
    if (!scopeMatches(rule.scope, req.path)) continue
    if (STATEFUL.has(rule.type)) {
      remote = true
      remoteReason = rule.type
      continue
    }
    const result = applyRule(rule, ruleset, req)
    if (result === REMOTE) {
      remote = true
      remoteReason = 'bot_verify'
      continue
    }
    if (result) return { decision: tag(result, ruleset), remote: false }
  }
  if (remote) return { decision: null, remote: true, remoteReason }
  return { decision: tag(allow('default'), ruleset), remote: false }
}

export async function evaluate(ruleset: Ruleset, req: RequestContext, hooks: Hooks = {}): Promise<Decision> {
  if (ruleset.panic) return tag(panicDecision(ruleset), ruleset)
  for (const rule of active(ruleset)) {
    if (!scopeMatches(rule.scope, req.path)) continue
    if (rule.type === 'rate_limit') {
      const limited = await applyRate(rule, req, hooks)
      if (limited) return tag(limited, ruleset)
      continue
    }
    if (rule.type === 'login_guard') {
      const locked = await applyLogin(rule, req, hooks)
      if (locked) return tag(locked, ruleset)
      continue
    }
    const result = applyRule(rule, ruleset, req)
    if (result === REMOTE) {
      const verified = await finishVerification(rule, ruleset, req, hooks)
      if (verified) return tag(verified, ruleset)
      continue
    }
    if (result) return tag(result, ruleset)
  }
  return tag(allow('default'), ruleset)
}

function active(ruleset: Ruleset): Rule[] {
  return ruleset.rules
    .filter((rule) => rule.enabled)
    .slice()
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
}

function applyRule(rule: Rule, ruleset: Ruleset, req: RequestContext): Decision | typeof REMOTE | null {
  if (rule.type === 'ip') {
    const values = listValues(rule, ruleset).filter((value) => !/^[A-Za-z]{2}$/.test(value))
    if (!ipInList(req.ip, values)) return null
    return fromAction(rule, rule.action === 'allow' ? 'ip_allow' : 'ip_block')
  }
  if (rule.type === 'country') {
    const codes = listValues(rule, ruleset).map((value) => value.toUpperCase()).filter((value) => /^[A-Z]{2}$/.test(value))
    const country = (req.country || '').toUpperCase()
    if (!country || !codes.includes(country)) return null
    return fromAction(rule, rule.action === 'allow' ? 'country_allow' : 'country_block')
  }
  if (rule.type === 'time_window') {
    const cfg = rule.config as { days?: number[]; start?: string; end?: string; tz?: string }
    if (insideWindow(cfg, req.now_ms ?? Date.now(), ruleset.timezone || 'Africa/Lagos')) return null
    if (hasGrant(req.grants, ['link'], req.path)) return null
    return guardBots(rule, ruleset, req, fromAction(rule, 'outside_hours'))
  }
  if (rule.type === 'lock' || rule.type === 'face') {
    const duress = duressGrant(req.grants, req.path)
    if (duress) return decoyDecision(rule, 'gate')
    const opens = rule.type === 'lock' ? ['lock', 'link'] : ['face', 'link']
    if (hasGrant(req.grants, opens, req.path, rule.scope)) return null
    return gateDecision(rule, rule.type, `${rule.type}_required`)
  }
  if (rule.type === 'captcha') {
    if (hasGrant(req.grants, ['captcha', 'lock', 'face', 'link'], req.path)) return null
    return gateDecision(rule, 'captcha', 'captcha_required')
  }
  if (rule.type === 'allow_only') {
    if (rule.config.accept_trusted !== false) {
      if (req.trusted) return null
      if (hasGrant(req.grants, ['lock', 'face', 'link'], req.path)) return null
    }
    if (duressGrant(req.grants, req.path)) return decoyDecision(rule, 'not_in_allow_list')
    const all = listValues(rule, ruleset)
    const ips = all.filter((value) => !/^[A-Za-z]{2}$/.test(value))
    const countries = all.filter((value) => /^[A-Za-z]{2}$/.test(value)).map((value) => value.toUpperCase())
    if (ips.length === 0 && countries.length === 0) return fromAction(rule, 'allow_only_empty')
    const ipOk = ips.length > 0 && ipInList(req.ip, ips)
    const countryOk = countries.length > 0 && countries.includes((req.country || '').toUpperCase())
    if (ipOk || countryOk) return null
    return guardBots(rule, ruleset, req, fromAction(rule, 'not_in_allow_list'))
  }
  if (rule.type === 'ua') return applyUa(rule, ruleset, req)
  return null
}

async function applyRate(rule: Rule, req: RequestContext, hooks: Hooks): Promise<Decision | null> {
  if (!hooks.consumeRate) return null
  if (rule.action === 'challenge' && hasGrant(req.grants, ['captcha', 'lock', 'face', 'link'], req.path)) return null
  const subjectKind = String(rule.config.subject || 'ip')
  const subject = subjectKind === 'device' && req.device_token ? `d:${req.device_token}` : `ip:${req.ip}`
  const limit = numberConfig(rule, 'limit', 60)
  const windowS = numberConfig(rule, 'window_s', 60)
  const taken = await hooks.consumeRate(rule, `${subjectKind}:${subject}:${limit}:${windowS}`)
  if (taken.allowed) return null
  if (rule.action === 'challenge') {
    const gate = gateDecision(rule, 'captcha', 'rate_limit')
    gate.retry_after_s = taken.retryAfterS
    return gate
  }
  const decision = fromAction(rule.action === 'block' ? { ...rule, action: 'block' } : { ...rule, action: 'throttle' }, 'rate_limit')
  decision.retry_after_s = taken.retryAfterS
  decision.ttl_s = taken.retryAfterS
  if (decision.decision === 'throttle') decision.status = 429
  return decision
}

async function applyLogin(rule: Rule, req: RequestContext, hooks: Hooks): Promise<Decision | null> {
  if (!hooks.loginLocked) return null
  const status = await hooks.loginLocked(rule, req.login_identifier_hash, req.ip)
  if (!status.locked) return null
  const decision = fromAction(rule, 'login_guard')
  decision.retry_after_s = status.retryAfterS
  decision.ttl_s = Math.min(status.retryAfterS || 60, 60)
  return decision
}

async function finishVerification(rule: Rule, ruleset: Ruleset, req: RequestContext, hooks: Hooks): Promise<Decision | null> {
  const bot = matchBot(header(req, 'user-agent'), ruleset.bots)
  if (!bot) return null
  const ok = hooks.verifyBot ? await hooks.verifyBot(bot, req.ip) : false
  const signals = { bot_name: bot.name, bot_category: bot.category, verified_ip: ok }
  if (!ok) return withSignals(fromAction({ ...rule, action: 'block' }, 'spoofed_crawler'), signals)
  return withSignals(allow('verified_search_bot', rule.id), signals)
}

function applyUa(rule: Rule, ruleset: Ruleset, req: RequestContext): Decision | typeof REMOTE | null {
  const bot = matchBot(header(req, 'user-agent'), ruleset.bots)
  if (!bot) return null
  const categories = Array.isArray(rule.config.categories)
    ? rule.config.categories.map(String)
    : ['ai_crawler', 'ai_agent', 'headless', 'scraper']
  const allowSearch = rule.config.allow_verified_search !== false
  const signals = { bot_name: bot.name, bot_category: bot.category, verified_ip: false }
  if (bot.category === 'search_good') {
    if (!allowSearch) return withSignals(fromAction(rule, 'search_bot'), signals)
    if (bot.verify_method === 'rdns' || bot.verify_method === 'ip_range') return REMOTE
    return withSignals(allow('search_bot_ua', rule.id), signals)
  }
  if (!categories.includes(bot.category)) return null
  const outside = bot.ip_ranges.length > 0 && !ipInList(req.ip, bot.ip_ranges)
  const reason = bot.category === 'headless' ? 'headless_browser' : bot.category === 'scraper' ? 'scraper' : bot.category === 'ai_agent' ? 'ai_agent' : 'ai_crawler'
  return withSignals(fromAction({ ...rule, action: rule.action === 'allow' ? 'block' : rule.action }, reason), {
    ...signals,
    verified_ip: bot.ip_ranges.length > 0 ? !outside : false,
    outside_published_range: outside,
  })
}

function listValues(rule: Rule, ruleset: Ruleset): string[] {
  const values: string[] = []
  for (const key of ['values', 'ips', 'countries', 'cidrs']) {
    const entry = rule.config[key]
    if (Array.isArray(entry)) values.push(...entry.map(String))
  }
  const ids: string[] = []
  if (typeof rule.config.list_id === 'string') ids.push(rule.config.list_id)
  if (Array.isArray(rule.config.list_ids)) ids.push(...rule.config.list_ids.map(String))
  for (const id of ids) values.push(...(ruleset.lists[id] || []))
  return values.map((value) => value.trim()).filter(Boolean)
}

function fromAction(rule: Rule, reason: string): Decision {
  if (rule.action === 'allow') return allow(reason, rule.id)
  if (rule.action === 'decoy') return decoyDecision(rule, reason)
  if (rule.action === 'challenge') return gateDecision(rule, 'captcha', reason)
  if (rule.action === 'throttle') {
    const retry = numberConfig(rule, 'retry_after_s', 60)
    return { decision: 'throttle', status: 429, reason, rule_id: rule.id, retry_after_s: retry, ttl_s: retry, cache_scope: 'ip' }
  }
  return { decision: 'block', status: 403, reason, rule_id: rule.id, ttl_s: 60, cache_scope: 'ip' }
}

function allow(reason: string, ruleId?: string): Decision {
  return { decision: 'allow', status: 200, reason, rule_id: ruleId, ttl_s: 30, cache_scope: 'ip' }
}

function panicDecision(ruleset: Ruleset): Decision {
  if (ruleset.panic_mode === 'decoy') return { decision: 'decoy', status: 200, reason: 'panic', ttl_s: 15, cache_scope: 'ip', config_version: ruleset.config_version }
  return { decision: 'block', status: 403, reason: 'panic', ttl_s: 15, cache_scope: 'ip', config_version: ruleset.config_version }
}

function decoyDecision(rule: Rule, reason: string): Decision {
  return { decision: 'decoy', status: 200, reason, rule_id: rule.id, ttl_s: 0, cache_scope: 'none' }
}

function gateDecision(rule: Rule, gate: GateKind, reason: string): Decision {
  return { decision: 'challenge', status: 200, reason, rule_id: rule.id, gate, scope: rule.scope, ttl_s: 0, cache_scope: 'none' }
}

/** A decoy is never served to something claiming to be a search bot: it gets a plain block instead. */
function guardBots(rule: Rule, ruleset: Ruleset, req: RequestContext, decision: Decision): Decision {
  if (decision.decision !== 'decoy') return decision
  const bot = matchBot(header(req, 'user-agent'), ruleset.bots)
  if (bot && bot.category === 'search_good') return { decision: 'block', status: 403, reason: 'decoy_withheld_from_bot', rule_id: rule.id, ttl_s: 60, cache_scope: 'ip' }
  return decision
}

export function grantCovers(scope: string, path: string): boolean {
  return scope === 'site' || scope === '*' || scopeMatches(scope, path)
}

function hasGrant(grants: GrantLike[] | undefined, kinds: string[], path: string, ruleScope?: string): boolean {
  if (!grants || grants.length === 0) return false
  return grants.some((g) => g.m === 'ok' && kinds.includes(g.g) && (grantCovers(g.sc, path) || (ruleScope !== undefined && g.sc === ruleScope)))
}

function duressGrant(grants: GrantLike[] | undefined, path: string): boolean {
  return !!grants && grants.some((g) => g.m === 'duress' && grantCovers(g.sc, path))
}

function withSignals(decision: Decision, signals: Record<string, unknown>): Decision {
  decision.signals = signals
  return decision
}

function tag(decision: Decision, ruleset: Ruleset): Decision {
  decision.config_version = ruleset.config_version
  return decision
}

function numberConfig(rule: Rule, key: string, fallback: number): number {
  const value = Number(rule.config[key])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

export function isStaticAsset(path: string): boolean {
  return /\.(?:css|js|mjs|map|png|jpe?g|gif|webp|svg|ico|avif|woff2?|ttf|eot|mp4|webm|txt|xml|json)$/i.test(path.split('?')[0] || '')
}
