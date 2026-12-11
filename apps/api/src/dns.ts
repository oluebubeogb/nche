import { promises as dns } from 'node:dns'
import type { BotSignature } from '@nche/engine'

const SUFFIXES: Record<string, string[]> = {
  Googlebot: ['.googlebot.com', '.google.com'],
  Bingbot: ['.search.msn.com'],
  Applebot: ['.applebot.apple.com'],
}

export async function verifySearchBot(bot: BotSignature, ip: string): Promise<boolean> {
  const suffixes = SUFFIXES[bot.name] || []
  if (bot.verify_method === 'ip_range') {
    return false
  }
  if (suffixes.length === 0) return false
  let hosts: string[] = []
  try {
    hosts = await dns.reverse(ip)
  } catch {
    return false
  }
  for (const host of hosts) {
    const normalized = host.toLowerCase().replace(/\.$/, '')
    if (!suffixes.some((suffix) => normalized.endsWith(suffix))) continue
    try {
      const looked = ip.includes(':') ? await dns.resolve6(normalized) : await dns.resolve4(normalized)
      if (looked.includes(ip)) return true
    } catch {
      continue
    }
  }
  return false
}
