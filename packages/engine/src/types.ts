export type FailMode = 'open' | 'closed'
export type DecisionName = 'allow' | 'block' | 'throttle' | 'challenge' | 'decoy'
export type RuleType = 'ip' | 'country' | 'ua' | 'rate_limit' | 'login_guard' | 'allow_only' | 'time_window' | 'lock' | 'face' | 'captcha'
export type GateKind = 'captcha' | 'lock' | 'face'
export type RuleAction = 'allow' | 'block' | 'throttle' | 'challenge' | 'decoy'

export interface BotSignature {
  id: string
  name: string
  category: 'ai_crawler' | 'ai_agent' | 'headless' | 'scraper' | 'search_good'
  ua_pattern: string
  ip_ranges: string[]
  verify_method: 'rdns' | 'ip_range' | 'ua_only' | 'none'
}

export interface Rule {
  id: string
  type: RuleType
  scope: string
  action: RuleAction
  config: Record<string, unknown>
  priority: number
  enabled: boolean
  name?: string
}

export interface Ruleset {
  site_id: string
  site_name: string
  config_version: number
  fail_mode: FailMode
  ui_prefix: string
  cookie_name: string
  class_prefix: string
  panic: boolean
  theme: Record<string, string>
  ui_classes: Record<string, string>
  messages: Record<string, Record<string, string>>
  rules: Rule[]
  lists: Record<string, string[]>
  bots: BotSignature[]
  timeout_ms: number
  plan_limit: number
  plan_ceiling: number
  /** Phase 2 fields. All optional so a Phase 1 ruleset still works. */
  panic_mode?: 'block' | 'decoy'
  grant_epoch?: number
  grant_ttl_s?: number
  trusted_devices?: string[]
  honeypot?: string[]
  badge?: boolean
  timezone?: string
  default_locale?: string
  decoy?: { kind: 'html' | 'origin_path'; html?: string; origin_path?: string; title?: string } | null
  lock_boxes?: Record<string, number>
  features?: Record<string, boolean>
}

export interface GrantLike {
  m: 'ok' | 'duress'
  g: string
  sc: string
}

export interface RequestContext {
  ip: string
  method: string
  path: string
  headers: Record<string, string>
  country?: string
  device_token?: string
  login_identifier_hash?: string
  /** Grants the SDK already opened locally from the grant cookie. */
  grants?: GrantLike[]
  /** sha256 device hash is in ruleset.trusted_devices */
  trusted?: boolean
  now_ms?: number
}

export interface Decision {
  decision: DecisionName
  status: number
  reason: string
  rule_id?: string
  ttl_s?: number
  cache_scope?: string
  retry_after_s?: number
  signals?: Record<string, unknown>
  config_version?: number
  gate?: GateKind
  /** Rule scope the gate protects, so the grant can be scoped to it. */
  scope?: string
}

export interface StatelessResult {
  decision: Decision | null
  remote: boolean
  remoteReason?: string
}

export interface Hooks {
  consumeRate?: (rule: Rule, subject: string) => Promise<{ allowed: boolean; retryAfterS: number }>
  loginLocked?: (rule: Rule, ident: string | undefined, ip: string) => Promise<{ locked: boolean; retryAfterS: number }>
  verifyBot?: (bot: BotSignature, ip: string) => Promise<boolean>
}

export interface LoginConfig {
  maxFailures: number
  windowS: number
  lockoutS: number
  ipMaxFailures: number
}
