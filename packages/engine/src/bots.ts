import type { BotSignature } from './types.ts'

export function matchBot(ua: string, bots: BotSignature[]): BotSignature | null {
  if (!ua) return null
  let best: { bot: BotSignature; length: number } | null = null
  for (const bot of bots) {
    const pattern = bot.ua_pattern || ''
    if (!pattern) continue
    const found = patternMatch(ua, pattern)
    if (found && (!best || found.length > best.length)) best = { bot, length: found.length }
  }
  return best?.bot ?? null
}

function patternMatch(ua: string, pattern: string): { length: number } | null {
  if (pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
    const last = pattern.lastIndexOf('/')
    const body = pattern.slice(1, last)
    const flags = pattern.slice(last + 1) || 'i'
    try {
      const re = new RegExp(body, flags.includes('i') ? flags : `${flags}i`)
      return re.test(ua) ? { length: body.length } : null
    } catch {
      return null
    }
  }
  return ua.toLowerCase().includes(pattern.toLowerCase()) ? { length: pattern.length } : null
}
