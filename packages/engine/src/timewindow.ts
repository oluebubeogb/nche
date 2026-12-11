export interface TimeWindow {
  days?: number[] // 1 = Monday ... 7 = Sunday
  start?: string // HH:MM
  end?: string // HH:MM, may be before start for overnight windows
  tz?: string
}

const DAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

export function localParts(nowMs: number, tz: string): { day: number; minutes: number } {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowMs))
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowMs))
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
  return { day: DAY[get('weekday')] || 1, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

function toMinutes(value: string | undefined, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || '')
  if (!match) return fallback
  return Math.min(1439, Number(match[1]) * 60 + Number(match[2]))
}

export function insideWindow(window: TimeWindow, nowMs: number, defaultTz = 'Africa/Lagos'): boolean {
  const { day, minutes } = localParts(nowMs, window.tz || defaultTz)
  const days = Array.isArray(window.days) && window.days.length ? window.days.map(Number) : [1, 2, 3, 4, 5, 6, 7]
  const start = toMinutes(window.start, 0)
  const end = toMinutes(window.end, 1439)
  if (start <= end) return days.includes(day) && minutes >= start && minutes <= end
  // Overnight window: the part after midnight belongs to the previous day.
  if (minutes >= start) return days.includes(day)
  const prev = day === 1 ? 7 : day - 1
  return minutes <= end && days.includes(prev)
}
