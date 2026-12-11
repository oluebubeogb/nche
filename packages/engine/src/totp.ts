import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const TOTP_PERIOD_S = 30

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of clean) {
    value = (value << 5) | ALPHABET.indexOf(char)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function newTotpSecret(): string {
  return base32Encode(randomBytes(20))
}

export function stepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_S)
}

export function totpAt(secret: string | Buffer, step: number, digits = 6): string {
  const key = typeof secret === 'string' ? base32Decode(secret) : secret
  const counter = Buffer.alloc(8)
  counter.writeUInt32BE(Math.floor(step / 0x100000000), 0)
  counter.writeUInt32BE(step >>> 0, 4)
  const hash = createHmac('sha1', key).update(counter).digest()
  const offset = hash[hash.length - 1] & 0x0f
  const truncated = hash.readUInt32BE(offset) & 0x7fffffff
  return String(truncated % 10 ** digits).padStart(digits, '0')
}

/** Constant-time string compare that does not short-circuit on length. */
export function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a.padEnd(64, '\0').slice(0, 64))
  const right = Buffer.from(b.padEnd(64, '\0').slice(0, 64))
  const equal = timingSafeEqual(left, right)
  return equal && a.length === b.length
}

/**
 * Finds the newest step in [from, to] whose code equals `code`.
 * Every step in the range is checked (no early exit) so timing does not depend on which step matched.
 */
export function matchStep(secret: string | Buffer, code: string, from: number, to: number): number | null {
  const key = typeof secret === 'string' ? base32Decode(secret) : secret
  let found: number | null = null
  for (let step = from; step <= to; step++) {
    if (sameString(totpAt(key, step), code)) found = step
  }
  return found
}
