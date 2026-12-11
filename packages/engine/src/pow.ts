import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export interface PowChallenge {
  v: 1
  id: string
  site: string
  salt: string
  bits: number
  exp: number
  risk: number
  /** HMAC of the puzzle answer when the fallback puzzle is in play. */
  p?: string
}

export interface PassToken {
  v: 1
  id: string
  site: string
  exp: number
  kind: 'pow' | 'puzzle'
}

const PUZZLE_ALPHABET = 'ACDEFHJKMNPRTUVWXY3479'

export function difficultyFor(risk: number, base = 15): number {
  const r = Math.max(0, Math.min(100, Math.round(risk)))
  return Math.min(24, base + Math.floor(r / 20) * 2)
}

export function puzzleNeeded(risk: number, threshold = 70): boolean {
  return risk >= threshold
}

export function sign(key: Buffer, body: object): string {
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url')
  const mac = createHmac('sha256', key).update(payload).digest('base64url')
  return `${payload}.${mac}`
}

export function unsign<T>(key: Buffer, token: string): T | null {
  if (typeof token !== 'string' || token.length > 4096) return null
  const dot = token.lastIndexOf('.')
  if (dot < 1) return null
  const payload = token.slice(0, dot)
  const given = Buffer.from(token.slice(dot + 1))
  const expected = Buffer.from(createHmac('sha256', key).update(payload).digest('base64url'))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T
  } catch {
    return null
  }
}

export function issueChallenge(key: Buffer, site: string, risk: number, nowMs: number, opts: { ttlS?: number; base?: number; puzzleAt?: number } = {}): { token: string; challenge: PowChallenge; puzzle?: string } {
  const challenge: PowChallenge = {
    v: 1,
    id: randomBytes(12).toString('base64url'),
    site,
    salt: randomBytes(16).toString('hex'),
    bits: difficultyFor(risk, opts.base),
    exp: Math.floor(nowMs / 1000) + (opts.ttlS ?? 120),
    risk: Math.round(risk),
  }
  let puzzle: string | undefined
  if (puzzleNeeded(risk, opts.puzzleAt)) {
    puzzle = randomPuzzle()
    challenge.p = puzzleMac(key, challenge.id, puzzle)
  }
  return { token: sign(key, challenge), challenge, puzzle }
}

export function randomPuzzle(length = 5): string {
  const bytes = randomBytes(length)
  let out = ''
  for (const byte of bytes) out += PUZZLE_ALPHABET[byte % PUZZLE_ALPHABET.length]
  return out
}

export function puzzleMac(key: Buffer, id: string, answer: string): string {
  return createHmac('sha256', key).update(`puzzle:${id}:${answer.trim().toUpperCase().replace(/\s+/g, '')}`).digest('base64url')
}

export function leadingZeroBits(hash: Buffer): number {
  let bits = 0
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8
      continue
    }
    bits += Math.clz32(byte) - 24
    break
  }
  return bits
}

export function powHash(salt: string, nonce: string): Buffer {
  return createHash('sha256').update(salt + nonce).digest()
}

export function solvePow(salt: string, bits: number, limit = 50_000_000): string | null {
  for (let i = 0; i < limit; i++) {
    const nonce = i.toString(36)
    if (leadingZeroBits(powHash(salt, nonce)) >= bits) return nonce
  }
  return null
}

export type VerifyResult =
  | { ok: true; challenge: PowChallenge }
  | { ok: false; reason: 'bad_token' | 'expired' | 'wrong_site' | 'bad_solution' | 'puzzle_required' | 'bad_answer' }

export function verifySolution(key: Buffer, token: string, site: string, input: { nonce?: string; answer?: string }, nowMs: number): VerifyResult {
  const challenge = unsign<PowChallenge>(key, token)
  if (!challenge || challenge.v !== 1) return { ok: false, reason: 'bad_token' }
  if (challenge.site !== site) return { ok: false, reason: 'wrong_site' }
  if (challenge.exp < Math.floor(nowMs / 1000)) return { ok: false, reason: 'expired' }
  if (challenge.p) {
    if (!input.answer) return { ok: false, reason: 'puzzle_required' }
    const given = Buffer.from(puzzleMac(key, challenge.id, input.answer))
    const want = Buffer.from(challenge.p)
    if (given.length !== want.length || !timingSafeEqual(given, want)) return { ok: false, reason: 'bad_answer' }
    return { ok: true, challenge }
  }
  const nonce = String(input.nonce ?? '')
  if (!nonce || nonce.length > 64) return { ok: false, reason: 'bad_solution' }
  if (leadingZeroBits(powHash(challenge.salt, nonce)) < challenge.bits) return { ok: false, reason: 'bad_solution' }
  return { ok: true, challenge }
}

export function issuePass(key: Buffer, site: string, kind: PassToken['kind'], nowMs: number, ttlS = 300): { token: string; pass: PassToken } {
  const pass: PassToken = { v: 1, id: randomBytes(12).toString('base64url'), site, exp: Math.floor(nowMs / 1000) + ttlS, kind }
  return { token: sign(key, pass), pass }
}

export function readPass(key: Buffer, token: string, site: string, nowMs: number): PassToken | null {
  const pass = unsign<PassToken>(key, token)
  if (!pass || pass.v !== 1 || pass.site !== site) return null
  if (pass.exp < Math.floor(nowMs / 1000)) return null
  return pass
}
