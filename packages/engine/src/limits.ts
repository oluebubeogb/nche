import { createHash } from 'node:crypto'

export interface BucketState {
  tokens: number
  ts: number
}

export function takeToken(
  prev: BucketState | null,
  nowMs: number,
  limit: number,
  windowMs: number,
): { state: BucketState; allowed: boolean; retryAfterS: number } {
  const capacity = Math.max(1, limit)
  const window = Math.max(1, windowMs)
  const rate = capacity / window
  let tokens = prev ? prev.tokens : capacity
  const ts = prev ? prev.ts : nowMs
  const delta = Math.max(0, nowMs - ts)
  tokens = Math.min(capacity, tokens + delta * rate)
  let allowed = false
  let retryAfterS = 0
  if (tokens >= 1) {
    tokens -= 1
    allowed = true
  } else {
    retryAfterS = Math.max(1, Math.ceil((1 - tokens) / rate / 1000))
  }
  return { state: { tokens, ts: nowMs }, allowed, retryAfterS }
}

export class MemoryCounters {
  private kv = new Map<string, { value: number; exp: number }>()
  private now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  private live(key: string): { value: number; exp: number } | null {
    const row = this.kv.get(key)
    if (!row) return null
    if (row.exp && row.exp <= this.now()) {
      this.kv.delete(key)
      return null
    }
    return row
  }

  incr(key: string, windowS: number): number {
    const row = this.live(key)
    if (!row) {
      this.kv.set(key, { value: 1, exp: this.now() + windowS * 1000 })
      return 1
    }
    row.value += 1
    return row.value
  }

  ttl(key: string): number {
    const row = this.live(key)
    if (!row?.exp) return 0
    return Math.max(0, Math.ceil((row.exp - this.now()) / 1000))
  }

  setex(key: string, ttlS: number, value: number): void {
    this.kv.set(key, { value, exp: this.now() + ttlS * 1000 })
  }

  del(key: string): void {
    this.kv.delete(key)
  }
}

export class CircuitBreaker {
  private failures = 0
  private openedAt = 0
  private threshold: number
  private cooldownMs: number

  constructor(threshold = 5, cooldownMs = 15_000) {
    this.threshold = threshold
    this.cooldownMs = cooldownMs
  }

  isOpen(now = Date.now()): boolean {
    if (this.openedAt === 0) return false
    if (now - this.openedAt >= this.cooldownMs) {
      this.openedAt = 0
      this.failures = 0
      return false
    }
    return true
  }

  success(): void {
    this.failures = 0
    this.openedAt = 0
  }

  failure(now = Date.now()): void {
    this.failures += 1
    if (this.failures >= this.threshold) this.openedAt = now
  }
}

export interface CounterStore {
  incr(key: string, windowS: number): number
  ttl(key: string): number
  setex(key: string, ttlS: number, value: number): void
  del(key: string): void
}

export interface LoginConfig {
  maxFailures: number
  windowS: number
  lockoutS: number
  ipMaxFailures: number
}

export function subjectKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32)
}

export function recordLoginFailure(store: CounterStore, siteId: string, ident: string | undefined, ip: string, cfg: LoginConfig): void {
  if (ident) {
    const count = store.incr(`lg:id:${siteId}:${subjectKey(ident)}`, cfg.windowS)
    if (count >= cfg.maxFailures) store.setex(`lg:lock:id:${siteId}:${subjectKey(ident)}`, cfg.lockoutS, 1)
  }
  const ipCount = store.incr(`lg:ip:${siteId}:${subjectKey(ip)}`, cfg.windowS)
  if (ipCount >= cfg.ipMaxFailures) store.setex(`lg:lock:ip:${siteId}:${subjectKey(ip)}`, cfg.lockoutS, 1)
}

export function recordLoginSuccess(store: CounterStore, siteId: string, ident: string | undefined): void {
  if (!ident) return
  const key = subjectKey(ident)
  store.del(`lg:id:${siteId}:${key}`)
  store.del(`lg:lock:id:${siteId}:${key}`)
}

export function loginLockStatus(store: CounterStore, siteId: string, ident: string | undefined, ip: string): { locked: boolean; retryAfterS: number } {
  const identTtl = ident ? store.ttl(`lg:lock:id:${siteId}:${subjectKey(ident)}`) : 0
  const ipTtl = store.ttl(`lg:lock:ip:${siteId}:${subjectKey(ip)}`)
  if (identTtl > 0 || ipTtl > 0) return { locked: true, retryAfterS: Math.max(identTtl, ipTtl) }
  return { locked: false, retryAfterS: 0 }
}
