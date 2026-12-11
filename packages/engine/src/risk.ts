export interface ClientSignals {
  webdriver?: boolean
  languages?: number
  plugins?: number
  mobile?: boolean
  screen_w?: number
  screen_h?: number
  outer_w?: number
  fill_ms?: number
  pointer_events?: number
  key_events?: number
  touch?: boolean
  tz_offset?: number
  headless_hint?: boolean
}

export interface RiskInput {
  signals?: ClientSignals
  userAgent?: string
  acceptLanguage?: string
  recentChallenges?: number
}

/** Adds up simple, explainable risk points (0-100). Each signal is cheap to fake; together they raise the cost. */
export function riskScore(input: RiskInput): { score: number; reasons: string[] } {
  const s = input.signals || {}
  const reasons: string[] = []
  let score = 0
  const add = (points: number, reason: string) => {
    score += points
    reasons.push(reason)
  }
  const ua = (input.userAgent || '').toLowerCase()
  if (s.webdriver) add(45, 'webdriver')
  if (s.headless_hint || /headless|puppeteer|playwright|phantom|selenium/.test(ua)) add(40, 'headless')
  if (s.languages === 0) add(15, 'no_languages')
  if (!input.acceptLanguage) add(10, 'no_accept_language')
  if (s.plugins === 0 && !s.mobile && !/mobile|android|iphone/.test(ua)) add(5, 'no_plugins')
  const w = Number(s.screen_w || 0)
  const h = Number(s.screen_h || 0)
  if (s.screen_w !== undefined && (w < 200 || h < 200 || w > 8000 || h > 8000)) add(15, 'odd_screen')
  if (s.outer_w === 0) add(10, 'zero_outer')
  if (s.fill_ms !== undefined && s.fill_ms < 600) add(20, 'fast_fill')
  if (s.pointer_events === 0 && s.key_events === 0 && !s.touch) add(15, 'no_input_events')
  if (!ua) add(20, 'no_user_agent')
  if ((input.recentChallenges || 0) > 5) add(Math.min(30, (input.recentChallenges || 0) * 2), 'repeat_challenges')
  return { score: Math.min(100, score), reasons }
}
