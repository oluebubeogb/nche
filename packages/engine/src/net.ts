export function ipInList(ip: string, values: string[]): boolean {
  for (const value of values) {
    if (ipMatches(ip, value.trim())) return true
  }
  return false
}

export function ipMatches(ip: string, rule: string): boolean {
  if (!ip || !rule) return false
  if (!rule.includes('/')) return canonicalIp(ip) === canonicalIp(rule)
  const slash = rule.lastIndexOf('/')
  const base = rule.slice(0, slash)
  const bits = Number(rule.slice(slash + 1))
  if (!Number.isInteger(bits)) return false
  if (ip.includes(':') || base.includes(':')) return ipv6InCidr(ip, base, bits)
  return ipv4InCidr(ip, base, bits)
}

function canonicalIp(ip: string): string {
  const v4 = ipv4ToInt(ip)
  if (v4 !== null) return String(v4)
  const v6 = expandIpv6(ip)
  if (v6 !== null) return v6.toString(16)
  return ip.trim().toLowerCase()
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let n = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet > 255) return null
    n = ((n << 8) | octet) >>> 0
  }
  return n
}

function ipv4InCidr(ip: string, base: string, bits: number): boolean {
  if (bits < 0 || bits > 32) return false
  const left = ipv4ToInt(ip)
  const right = ipv4ToInt(base)
  if (left === null || right === null) return false
  if (bits === 0) return true
  const mask = bits === 32 ? 0xffffffff : (~0 << (32 - bits)) >>> 0
  return (left & mask) === (right & mask)
}

export function expandIpv6(ip: string): bigint | null {
  let value = ip.trim().toLowerCase()
  const zone = value.indexOf('%')
  if (zone >= 0) value = value.slice(0, zone)
  if (!value.includes(':')) return null
  const halves = value.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  if (halves.length === 1 && left.length !== 8) return null
  const missing = 8 - left.length - right.length
  if (missing < 0) return null
  const groups = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left
  if (groups.length !== 8) return null
  let out = 0n
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null
    out = (out << 16n) + BigInt(parseInt(group, 16))
  }
  return out
}

function ipv6InCidr(ip: string, base: string, bits: number): boolean {
  if (bits < 0 || bits > 128) return false
  const left = expandIpv6(ip)
  const right = expandIpv6(base)
  if (left === null || right === null) return false
  if (bits === 0) return true
  const shift = BigInt(128 - bits)
  return (left >> shift) === (right >> shift)
}

export function scopeMatches(scope: string, path: string): boolean {
  const raw = (scope || 'site').trim()
  if (raw === 'site' || raw === '*' || raw === '/*' || raw === '') return true
  const p = path.startsWith('/') ? path.split('?')[0] : `/${path.split('?')[0]}`
  const pattern = raw.startsWith('/') ? raw : `/${raw}`
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2) || '/'
    if (p === base || p.startsWith(`${base}/`)) return true
  }
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`).test(p)
}

export function header(req: { headers: Record<string, string> }, name: string): string {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(req.headers || {})) {
    if (key.toLowerCase() === wanted) return value || ''
  }
  return ''
}
