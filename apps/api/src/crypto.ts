import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'

export function loadMasterKey(raw: string | undefined): Buffer {
  if (!raw) throw new Error('NCHE_MASTER_KEY is required')
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex')
  const decoded = Buffer.from(raw, 'base64')
  if (decoded.length === 32) return decoded
  throw new Error('NCHE_MASTER_KEY must be 32 bytes, base64 or hex')
}

export function deriveKey(master: Buffer, keyId: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', master, Buffer.from(keyId), Buffer.from(purpose), 32))
}

export function encryptString(master: Buffer, keyId: string, purpose: string, plaintext: string): string {
  const key = deriveKey(master, keyId, purpose)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', keyId, b64url(iv), b64url(tag), b64url(ciphertext)].join('.')
}

export function decryptString(master: Buffer, purpose: string, blob: string): string {
  const [version, keyId, ivPart, tagPart, ctPart] = blob.split('.')
  if (version !== 'v1' || !keyId || !ivPart || !tagPart || !ctPart) throw new Error('bad ciphertext')
  const key = deriveKey(master, keyId, purpose)
  const decipher = createDecipheriv('aes-256-gcm', key, b64urlDecode(ivPart))
  decipher.setAuthTag(b64urlDecode(tagPart))
  return Buffer.concat([decipher.update(b64urlDecode(ctPart)), decipher.final()]).toString('utf8')
}

export function hmacIp(master: Buffer, keyId: string, siteId: string, ip: string): string {
  return createHmac('sha256', deriveKey(master, keyId, `ip:${siteId}`)).update(ip).digest('hex')
}

export function truncateIp(ip: string): string {
  if (ip.includes('.')) {
    const parts = ip.split('.')
    if (parts.length !== 4) return ''
    return `${parts[0]}.${parts[1]}.${parts[2]}.0`
  }
  if (!ip.includes(':')) return ''
  const head = ip.toLowerCase().split('%')[0].split('::')[0].split(':').filter(Boolean).slice(0, 3)
  while (head.length < 3) head.push('0')
  return `${head.join(':')}::/48`
}

function b64url(value: Buffer): string {
  return value.toString('base64url')
}

function b64urlDecode(value: string): Buffer {
  return Buffer.from(value, 'base64url')
}
