import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export function sha256Hex(body: string): string {
  return createHash('sha256').update(body).digest('hex')
}

export function signRequest(secret: string, timestamp: number, method: string, path: string, body: string): string {
  const payload = `${timestamp}.${method.toUpperCase()}.${path}.${sha256Hex(body)}`
  return createHmac('sha256', secret).update(payload).digest('hex')
}

export function safeEqualHex(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) {
    timingSafeEqual(a, a)
    return false
  }
  return timingSafeEqual(a, b)
}
