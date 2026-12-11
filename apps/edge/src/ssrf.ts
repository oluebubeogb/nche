import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/** Blocks origins that resolve to private, loopback, link-local, CGNAT or metadata addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7))
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('ff')
}

export interface ResolvedOrigin { url: URL; address: string; family: 4 | 6 }

/** Resolves once and pins the address, so a DNS change between check and connect cannot reach inside. */
export async function resolveOrigin(raw: string, allowPrivate = false): Promise<ResolvedOrigin> {
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('origin_scheme')
  if (url.username || url.password) throw new Error('origin_credentials')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const found = isIP(host) ? { address: host, family: isIP(host) as 4 | 6 } : await lookup(host, { verbatim: true })
  if (!allowPrivate && isPrivateAddress(found.address)) throw new Error('origin_private')
  return { url, address: found.address, family: found.family as 4 | 6 }
}
