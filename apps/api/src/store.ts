import { loginLockStatus, MemoryCounters, recordLoginFailure, recordLoginSuccess, takeToken } from '@nche/engine'
import type { BucketState, LockKey, LockSettings, LoginConfig, RecoveryCode, Ruleset, SubjectState } from '@nche/engine'

export interface LockBundle {
  configId: string
  ruleId: string | null
  scope: string
  settings: LockSettings
  grantTtlS: number
  keys: LockKey[]
  recovery: RecoveryCode[]
}

export interface FaceTemplateRow {
  subjectId: string
  provider: string
  model: string
  embedding: number[]
}

export interface FaceInviteRow {
  id: string
  siteId: string
  subjectId: string
  expiresAt: number
  used: boolean
}

export interface HostnameRow {
  hostname: string
  siteId: string
  verified: boolean
  active: boolean
  siteActive: boolean
  proxyAllowed: boolean
  originUrl: string | null
}

export interface SiteEdgeInfo {
  siteId: string
  originUrl: string | null
  shellMode: string | null
  shellRef: string | null
  shellTemplate: string | null
  cacheEnabled: boolean
}

export type UsageField = 'captcha_solves' | 'face_checks' | 'bytes_proxied'

export interface StoredKey {
  keyId: string
  secret: string
  kind: 'secret' | 'public'
  siteId: string
  revoked: boolean
}

export interface EventWrite {
  id: string
  siteId: string
  ts: string
  kind: string
  decision: string
  reason: string
  ruleId: string | null
  path: string
  ipTrunc: string
  ipHmac: string
  ipFull: string | null
  country: string | null
  uaClass: string
  latencyMs: number
  requestId: string
}

export interface Store {
  ready(): Promise<{ db: boolean; redis: boolean }>
  getKey(keyId: string): Promise<StoredKey | null>
  getKeyBySecret(secret: string): Promise<StoredKey | null>
  getRuleset(siteId: string): Promise<Ruleset | null>
  touchKey(keyId: string): Promise<void>
  writeEvents(rows: EventWrite[]): Promise<void>
  addRollup(siteId: string, minute: string, decision: string): Promise<void>
  incrementUsage(siteId: string, period: string, amount: number): Promise<number>
  consumeRate(key: string, limit: number, windowMs: number, nowMs: number): Promise<{ allowed: boolean; retryAfterS: number }>
  recordLogin(siteId: string, ident: string | undefined, ip: string, success: boolean, cfg: LoginConfig): Promise<void>
  loginStatus(siteId: string, ident: string | undefined, ip: string): Promise<{ locked: boolean; retryAfterS: number }>
  preauth(ip: string, nowMs: number): Promise<{ allowed: boolean; retryAfterS: number }>
  /** Phase 2 */
  once(key: string, ttlS: number): Promise<boolean>
  bump(key: string, ttlS: number): Promise<number>
  peek(key: string): Promise<number>
  getLock(siteId: string, ruleId: string): Promise<LockBundle | null>
  getSubject(siteId: string, subject: string): Promise<SubjectState | null>
  putSubject(siteId: string, subject: string, state: SubjectState): Promise<void>
  /** Atomic: every key moves forward or nothing does. */
  burnSteps(burns: Array<{ keyId: string; step: number }>): Promise<boolean>
  useRecovery(ids: string[]): Promise<boolean>
  redeemLink(siteId: string, tokenHash: string, nowMs: number): Promise<{ scope: string } | null>
  seeDevice(siteId: string, deviceHash: string, source: string): Promise<'new' | 'pending' | 'trusted' | 'revoked'>
  queueAlert(siteId: string, kind: string, summary: string, meta?: Record<string, unknown>): Promise<void>
  addUsage(siteId: string, period: string, field: UsageField, amount: number): Promise<number>
  setPanic(siteId: string, on: boolean, mode: 'block' | 'decoy'): Promise<void>
  /** Phase 3 */
  faceTemplates(siteId: string): Promise<FaceTemplateRow[]>
  faceInvite(siteId: string, tokenHash: string): Promise<FaceInviteRow | null>
  enrolFace(invite: FaceInviteRow, consent: Record<string, unknown>, templates: Array<{ provider: string; model: string; detector: string; embedding: number[] }>): Promise<boolean>
  hostname(host: string): Promise<HostnameRow | null>
  edgeSite(siteId: string): Promise<SiteEdgeInfo | null>
}

export class MemoryStore implements Store {
  keys = new Map<string, StoredKey>()
  onceKeys = new Set<string>()
  kv = new Map<string, number>()
  locks = new Map<string, LockBundle>()
  subjects = new Map<string, SubjectState>()
  links = new Map<string, { siteId: string; scope: string; maxUses: number; uses: number; expiresAt: number }>()
  devices = new Map<string, 'pending' | 'trusted' | 'revoked'>()
  alerts: Array<{ siteId: string; kind: string; summary: string; meta?: Record<string, unknown> }> = []
  usageFields = new Map<string, number>()
  panic = new Map<string, { on: boolean; mode: string }>()
  templates = new Map<string, FaceTemplateRow[]>()
  invites = new Map<string, FaceInviteRow>()
  consents: Array<Record<string, unknown>> = []
  hostnames = new Map<string, HostnameRow>()
  edgeSites = new Map<string, SiteEdgeInfo>()
  rulesets = new Map<string, Ruleset>()
  events: EventWrite[] = []
  rollups: { siteId: string; decision: string }[] = []
  usage = new Map<string, number>()
  private counters = new MemoryCounters()
  private buckets = new Map<string, BucketState>()
  readyState = { db: true, redis: true }

  async ready(): Promise<{ db: boolean; redis: boolean }> {
    return this.readyState
  }

  async getKey(keyId: string): Promise<StoredKey | null> {
    const key = this.keys.get(keyId)
    if (!key || key.revoked) return null
    return key
  }

  async getKeyBySecret(secret: string): Promise<StoredKey | null> {
    for (const key of this.keys.values()) {
      if (!key.revoked && key.kind === 'secret' && key.secret === secret) return key
    }
    return null
  }

  async getRuleset(siteId: string): Promise<Ruleset | null> {
    return this.rulesets.get(siteId) ?? null
  }

  async touchKey(_keyId: string): Promise<void> {}

  async writeEvents(rows: EventWrite[]): Promise<void> {
    this.events.push(...rows)
  }

  async addRollup(siteId: string, _minute: string, decision: string): Promise<void> {
    this.rollups.push({ siteId, decision })
  }

  async incrementUsage(siteId: string, period: string, amount: number): Promise<number> {
    const key = `${siteId}:${period}`
    const next = (this.usage.get(key) ?? 0) + amount
    this.usage.set(key, next)
    return next
  }

  async consumeRate(key: string, limit: number, windowMs: number, nowMs: number): Promise<{ allowed: boolean; retryAfterS: number }> {
    const taken = takeToken(this.buckets.get(key) ?? null, nowMs, limit, windowMs)
    this.buckets.set(key, taken.state)
    return { allowed: taken.allowed, retryAfterS: taken.retryAfterS }
  }

  async recordLogin(siteId: string, ident: string | undefined, ip: string, success: boolean, cfg: LoginConfig): Promise<void> {
    if (success) recordLoginSuccess(this.counters, siteId, ident)
    else recordLoginFailure(this.counters, siteId, ident, ip, cfg)
  }

  async loginStatus(siteId: string, ident: string | undefined, ip: string): Promise<{ locked: boolean; retryAfterS: number }> {
    return loginLockStatus(this.counters, siteId, ident, ip)
  }

  async preauth(ip: string, nowMs: number): Promise<{ allowed: boolean; retryAfterS: number }> {
    return this.consumeRate(`pre:${ip}`, 120, 60_000, nowMs)
  }

  async once(key: string, _ttlS: number): Promise<boolean> {
    if (this.onceKeys.has(key)) return false
    this.onceKeys.add(key)
    return true
  }

  async bump(key: string, _ttlS: number): Promise<number> {
    const next = (this.kv.get(key) ?? 0) + 1
    this.kv.set(key, next)
    return next
  }

  async peek(key: string): Promise<number> {
    return this.kv.get(key) ?? 0
  }

  async getLock(siteId: string, ruleId: string): Promise<LockBundle | null> {
    const bundle = this.locks.get(`${siteId}:${ruleId}`)
    return bundle ? structuredClone(bundle) : null
  }

  async getSubject(siteId: string, subject: string): Promise<SubjectState | null> {
    return this.subjects.get(`${siteId}:${subject}`) ?? null
  }

  async putSubject(siteId: string, subject: string, state: SubjectState): Promise<void> {
    this.subjects.set(`${siteId}:${subject}`, state)
  }

  async burnSteps(burns: Array<{ keyId: string; step: number }>): Promise<boolean> {
    const all = [...this.locks.values()].flatMap((bundle) => bundle.keys)
    for (const burn of burns) {
      const key = all.find((item) => item.id === burn.keyId)
      if (!key || key.lastUsedStep >= burn.step) return false
    }
    for (const burn of burns) {
      for (const key of all) if (key.id === burn.keyId) key.lastUsedStep = burn.step
    }
    return true
  }

  async useRecovery(ids: string[]): Promise<boolean> {
    const all = [...this.locks.values()].flatMap((bundle) => bundle.recovery)
    if (ids.some((id) => all.find((code) => code.id === id)?.used !== false)) return false
    for (const code of all) if (ids.includes(code.id)) code.used = true
    return true
  }

  async redeemLink(siteId: string, tokenHash: string, nowMs: number): Promise<{ scope: string } | null> {
    const link = this.links.get(tokenHash)
    if (!link || link.siteId !== siteId || link.uses >= link.maxUses || link.expiresAt < nowMs) return null
    link.uses += 1
    return { scope: link.scope }
  }

  async seeDevice(siteId: string, deviceHash: string, _source: string): Promise<'new' | 'pending' | 'trusted' | 'revoked'> {
    const key = `${siteId}:${deviceHash}`
    const status = this.devices.get(key)
    if (!status) {
      this.devices.set(key, 'pending')
      return 'new'
    }
    return status
  }

  async queueAlert(siteId: string, kind: string, summary: string, meta?: Record<string, unknown>): Promise<void> {
    this.alerts.push({ siteId, kind, summary, meta })
  }

  async addUsage(siteId: string, period: string, field: UsageField, amount: number): Promise<number> {
    const key = `${siteId}:${period}:${field}`
    const next = (this.usageFields.get(key) ?? 0) + amount
    this.usageFields.set(key, next)
    return next
  }

  async setPanic(siteId: string, on: boolean, mode: 'block' | 'decoy'): Promise<void> {
    this.panic.set(siteId, { on, mode })
    const ruleset = this.rulesets.get(siteId)
    if (ruleset) {
      ruleset.panic = on
      ruleset.panic_mode = mode
      ruleset.grant_epoch = (ruleset.grant_epoch ?? 1) + (on ? 1 : 0)
    }
  }

  async faceTemplates(siteId: string): Promise<FaceTemplateRow[]> {
    return this.templates.get(siteId) ?? []
  }

  async faceInvite(siteId: string, tokenHash: string): Promise<FaceInviteRow | null> {
    const invite = this.invites.get(tokenHash)
    return invite && invite.siteId === siteId ? { ...invite } : null
  }

  async enrolFace(invite: FaceInviteRow, consent: Record<string, unknown>, templates: Array<{ provider: string; model: string; detector: string; embedding: number[] }>): Promise<boolean> {
    for (const [hash, row] of this.invites) {
      if (row.id === invite.id) {
        if (row.used) return false
        this.invites.set(hash, { ...row, used: true })
      }
    }
    this.consents.push({ subjectId: invite.subjectId, ...consent })
    const list = this.templates.get(invite.siteId) ?? []
    for (const template of templates) list.push({ subjectId: invite.subjectId, provider: template.provider, model: template.model, embedding: template.embedding })
    this.templates.set(invite.siteId, list)
    return true
  }

  async hostname(host: string): Promise<HostnameRow | null> {
    return this.hostnames.get(host.toLowerCase()) ?? null
  }

  async edgeSite(siteId: string): Promise<SiteEdgeInfo | null> {
    return this.edgeSites.get(siteId) ?? null
  }
}
