import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'

/** A grant is an encrypted, opaque cookie. Visitors cannot read whether it is a normal or a duress grant. */
export interface Grant {
  s: string // site id
  k: string // key id that can open it
  m: 'ok' | 'duress'
  g: 'lock' | 'face' | 'link' | 'captcha' | 'device'
  sc: string // scope pattern it opens, 'site' for everything
  d?: string // device hash binding
  e: number // expiry (unix seconds)
  ep: number // grant epoch; panic bumps it and every older grant dies
}

export function grantKey(secret: string, siteId: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret), Buffer.from(siteId), Buffer.from('grant'), 32))
}

export function deviceHash(deviceToken: string | undefined): string | undefined {
  if (!deviceToken) return undefined
  return createHash('sha256').update(`device:${deviceToken}`).digest('hex').slice(0, 32)
}

export function sealGrant(key: Buffer, grant: Grant): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(JSON.stringify(grant), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url')
}

export function openGrant(key: Buffer, value: string | undefined, opts: { site: string; nowMs: number; epoch: number; device?: string }): Grant | null {
  if (!value || value.length > 2048) return null
  try {
    const raw = Buffer.from(value, 'base64url')
    if (raw.length < 29) return null
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
    const grant = JSON.parse(plain) as Grant
    if (grant.s !== opts.site) return null
    if (grant.e < Math.floor(opts.nowMs / 1000)) return null
    if (grant.ep !== opts.epoch) return null
    if (grant.d && grant.d !== deviceHash(opts.device)) return null
    return grant
  } catch {
    return null
  }
}

/** Grants travel as one cookie holding several sealed grants separated by '~'. */
export function openGrants(key: Buffer, cookie: string | undefined, opts: { site: string; nowMs: number; epoch: number; device?: string }): Grant[] {
  if (!cookie) return []
  return cookie.split('~').slice(0, 6).map((part) => openGrant(key, part, opts)).filter((g): g is Grant => g !== null)
}

export function addGrant(cookie: string | undefined, sealed: string): string {
  const parts = (cookie || '').split('~').filter(Boolean)
  parts.push(sealed)
  return parts.slice(-6).join('~')
}
