import { argon2Sync, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { base32Encode, matchStep, sameString, stepAt, TOTP_PERIOD_S } from './totp.ts'

export interface LockKey {
  id: string
  position: number
  secret: string
  lastUsedStep: number
}

export interface RecoveryCode {
  id: string
  keyId: string
  hash: string
  used: boolean
}

export interface LockSettings {
  windowSeconds: number
  maxFailures: number
  lockSteps: number[]
  duressHash?: string | null
  minBoxes: number
}

export interface RoundOne {
  steps: Array<number | null>
  recovery: Array<string | null>
  duress: boolean
  at: number
  n: number
}

export interface AttemptOutcome {
  success: boolean
  duress: boolean
  burn: Array<{ keyId: string; step: number }>
  recoveryUsed: string[]
}

export interface SubjectState {
  failures: number
  level: number
  lockedUntil: number // unix ms, 0 = not locked
  updatedAt: number // unix ms
}

export const DEFAULT_LOCK_STEPS = [900, 3600, 86400]
export const ESCALATION_RESET_MS = 7 * 24 * 3600 * 1000
export const MAX_INPUT = 256

export function clampWindow(seconds: number | undefined): number {
  const value = Number(seconds || 120)
  if (!Number.isFinite(value)) return 120
  return Math.max(30, Math.min(300, Math.round(value)))
}

export function normalizeInput(value: unknown): string {
  return String(value ?? '').slice(0, MAX_INPUT).trim()
}

export function recoveryHash(code: string): string {
  return createHash('sha256').update(`recovery:${code.trim().toUpperCase().replace(/[\s-]/g, '')}`).digest('hex')
}

export function newRecoveryCode(): string {
  const raw = base32Encode(randomBytes(15)) // 24 chars, 120 bits
  return raw.match(/.{1,6}/g)!.join('-')
}

/** Verifies a PHP/Laravel style $argon2id$ hash with node's built-in argon2. */
export function verifyArgon2(encoded: string | null | undefined, input: string): boolean {
  if (!encoded) {
    // Same shape of work so a missing duress string does not change timing much.
    argon2Sync('argon2id', { message: input || 'x', nonce: Buffer.alloc(16), parallelism: 1, tagLength: 32, memory: 8192, passes: 1 })
    return false
  }
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(encoded)
  if (!match) return false
  const [, m, t, p, saltB64, hashB64] = match
  const want = Buffer.from(hashB64, 'base64')
  const got = argon2Sync('argon2id', {
    message: input,
    nonce: Buffer.from(saltB64, 'base64'),
    parallelism: Number(p),
    tagLength: want.length,
    memory: Number(m),
    passes: Number(t),
  })
  return want.length === got.length && timingSafeEqual(want, got)
}

export function hashArgon2(input: string, memory = 19456, passes = 2): string {
  const salt = randomBytes(16)
  const tag = argon2Sync('argon2id', { message: input, nonce: salt, parallelism: 1, tagLength: 32, memory, passes })
  const b64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '')
  return `$argon2id$v=19$m=${memory},t=${passes},p=1$${b64(salt)}$${b64(tag)}`
}

function recoveryMatch(codes: RecoveryCode[], keyId: string, input: string): string | null {
  const hash = Buffer.from(recoveryHash(input))
  let found: string | null = null
  for (const code of codes) {
    const same = timingSafeEqual(Buffer.from(code.hash.padEnd(64, '0').slice(0, 64)), hash)
    if (same && code.keyId === keyId && !code.used) found = code.id
  }
  return found
}

/**
 * Round one. Every box is checked against every allowed step, every recovery code and the duress hash.
 * Nothing exits early and nothing about the result is shown to the visitor.
 */
export function roundOne(keys: LockKey[], inputs: unknown[], settings: LockSettings, codes: RecoveryCode[], nowMs: number): RoundOne {
  const now = stepAt(nowMs)
  const back = Math.ceil(clampWindow(settings.windowSeconds) / TOTP_PERIOD_S)
  const sorted = keys.slice().sort((a, b) => a.position - b.position)
  const steps: Array<number | null> = []
  const recovery: Array<string | null> = []
  let duress = false
  for (let i = 0; i < Math.max(sorted.length, inputs.length); i++) {
    const input = normalizeInput(inputs[i])
    const key = sorted[i]
    const step = key ? matchStep(key.secret, input, now - back, now + 1) : null
    steps.push(key && step !== null && step > key.lastUsedStep ? step : null)
    recovery.push(key ? recoveryMatch(codes, key.id, input) : null)
    if (verifyArgon2(settings.duressHash, input) && input.length > 0) duress = true
  }
  return { steps: steps.slice(0, sorted.length), recovery: recovery.slice(0, sorted.length), duress, at: nowMs, n: inputs.length }
}

/** Round two: new codes, strictly newer than round one, close to now. */
export function roundTwo(keys: LockKey[], inputs: unknown[], first: RoundOne | null, settings: LockSettings, codes: RecoveryCode[], nowMs: number): AttemptOutcome {
  const now = stepAt(nowMs)
  const sorted = keys.slice().sort((a, b) => a.position - b.position)
  let ok = first !== null && sorted.length >= Math.max(2, settings.minBoxes) && first.n === sorted.length && inputs.length === sorted.length
  let duress = first?.duress ?? false
  const burn: Array<{ keyId: string; step: number }> = []
  const recoveryUsed: string[] = []
  const lateLimit = Math.ceil(clampWindow(settings.windowSeconds) / TOTP_PERIOD_S) + 2
  if (first && now - stepAt(first.at) > lateLimit) ok = false
  for (let i = 0; i < Math.max(sorted.length, inputs.length); i++) {
    const input = normalizeInput(inputs[i])
    const key = sorted[i]
    const s1 = first?.steps[i] ?? null
    const r1 = first?.recovery[i] ?? null
    const step = key ? matchStep(key.secret, input, now - 1, now + 1) : null
    if (verifyArgon2(settings.duressHash, input) && input.length > 0) duress = true
    if (!key) {
      ok = false
      continue
    }
    if (r1) {
      recoveryUsed.push(r1)
      continue
    }
    const fine = s1 !== null && step !== null && step > s1 && step > key.lastUsedStep
    if (!fine) ok = false
    else burn.push({ keyId: key.id, step })
  }
  if (duress) return { success: false, duress: true, burn: [], recoveryUsed: [] }
  return { success: ok, duress: false, burn: ok ? burn : [], recoveryUsed: ok ? recoveryUsed : [] }
}

export function isLocked(state: SubjectState | null, nowMs: number): boolean {
  return !!state && state.lockedUntil > nowMs
}

/** Counts a failed attempt. The 4th failure (by default) locks, then 15 min, 1 h, 24 h. */
export function recordFailure(prev: SubjectState | null, settings: LockSettings, nowMs: number): SubjectState {
  const steps = settings.lockSteps.length ? settings.lockSteps : DEFAULT_LOCK_STEPS
  let state: SubjectState = prev ? { ...prev } : { failures: 0, level: 0, lockedUntil: 0, updatedAt: nowMs }
  if (state.lockedUntil <= nowMs && nowMs - state.updatedAt > ESCALATION_RESET_MS) state = { failures: 0, level: 0, lockedUntil: 0, updatedAt: nowMs }
  if (state.lockedUntil > nowMs) return { ...state, updatedAt: nowMs }
  if (state.lockedUntil !== 0 && state.lockedUntil <= nowMs) state.lockedUntil = 0
  state.failures += 1
  state.updatedAt = nowMs
  if (state.failures >= Math.max(1, settings.maxFailures)) {
    const duration = steps[Math.min(state.level, steps.length - 1)]
    state.lockedUntil = nowMs + duration * 1000
    state.level += 1
    state.failures = 0
  }
  return state
}

export function recordSuccess(prev: SubjectState | null, nowMs: number): SubjectState {
  return { failures: 0, level: prev?.level ?? 0, lockedUntil: 0, updatedAt: nowMs }
}

export function subjectHash(deviceToken: string | undefined, ip: string): string {
  return createHash('sha256').update(`lock:${deviceToken || '-'}:${ip}`).digest('hex')
}

export { sameString }
