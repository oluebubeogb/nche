import { createHmac } from 'node:crypto'

const NAMES = ['website', 'phone2', 'company_url', 'fax', 'address_2', 'middle_name', 'homepage', 'contact_time', 'nickname', 'title_2']
const WEEK_MS = 7 * 24 * 3600 * 1000

/** A field name that looks real, rotated weekly per site. Previous week's name is still accepted. */
export function honeypotNames(seed: Buffer | string, siteId: string, nowMs: number): { current: string; previous: string } {
  const week = Math.floor(nowMs / WEEK_MS)
  return { current: pick(seed, siteId, week), previous: pick(seed, siteId, week - 1) }
}

function pick(seed: Buffer | string, siteId: string, week: number): string {
  const mac = createHmac('sha256', seed).update(`hp:${siteId}:${week}`).digest()
  return NAMES[mac[0] % NAMES.length]
}

export function honeypotTripped(body: unknown, names: string[]): boolean {
  if (!body || typeof body !== 'object') return false
  const record = body as Record<string, unknown>
  return names.some((name) => typeof record[name] === 'string' && (record[name] as string).trim() !== '')
}
