export interface NoticeInput {
  title: string
  body: string
  kind: 'block' | 'throttle'
  classPrefix?: string
  classes?: { card?: string; heading?: string; body?: string }
  theme?: Record<string, string>
  nonce?: string
  retryAfter?: number
  siteName?: string
}

const TOKEN_MAP: Record<string, string> = {
  text: '--x-text',
  bg: '--x-field-bg',
  accent: '--x-accent',
  border: '--x-border',
  radius: '--x-radius',
  space: '--x-space',
  font: '--x-font',
}

export function fillMessage(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(retry_after|site_name)\}/g, (_, key: string) => vars[key] ?? '')
}

export function renderNotice(input: NoticeInput): string {
  const prefix = safePrefix(input.classPrefix || 'x')
  const title = escapeHtml(input.title)
  const body = escapeHtml(fillMessage(input.body, {
    retry_after: input.retryAfter === undefined ? '' : String(input.retryAfter),
    site_name: input.siteName || '',
  }))
  const style = themeStyle(input.theme)
  const nonce = input.nonce && safeNonce(input.nonce) ? ` nonce="${escapeHtml(input.nonce)}"` : ''
  const cardClass = joinClass(`${prefix}-card`, input.classes?.card)
  const headingClass = joinClass(`${prefix}-title`, input.classes?.heading)
  const bodyClass = joinClass(`${prefix}-body`, input.classes?.body)
  return `<section class="${escapeHtml(cardClass)}" role="status" data-kind="${input.kind}"${style ? ` style="${escapeHtml(style)}"` : ''}>
<style${nonce}>${css(prefix)}</style>
<h1 class="${escapeHtml(headingClass)}">${title}</h1>
<p class="${escapeHtml(bodyClass)}">${body}</p>
</section>`
}

export function css(prefix = 'x'): string {
  const p = safePrefix(prefix)
  return `.${p}-card{font:inherit;color:var(--x-text,inherit);background:var(--x-field-bg,transparent);border:1px solid var(--x-border,color-mix(in srgb, currentColor 25%, transparent));border-radius:var(--x-radius,.4em);padding:var(--x-space,1.1em 1.25em)}.${p}-title{font:inherit;font-size:1.35em;color:inherit;margin:0 0 .45em}.${p}-body{font:inherit;color:inherit;margin:0;line-height:1.45}.${p}-button{font:inherit;color:var(--x-accent-text,Canvas);background:var(--x-accent,currentColor);border-radius:var(--x-radius,.4em);border:0;padding:.55em .9em}`
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function safePrefix(prefix: string): string {
  const cleaned = prefix.replace(/[^a-z0-9_-]/gi, '')
  if (!cleaned || /nche/i.test(cleaned)) return 'x'
  return cleaned
}

function safeNonce(value: string): boolean {
  return /^[A-Za-z0-9+/=_-]{8,128}$/.test(value)
}

function joinClass(base: string, extra?: string): string {
  const more = (extra || '').trim().split(/\s+/).filter((part) => part && !/nche/i.test(part) && /^[a-zA-Z0-9_:>[\]-]+$/.test(part))
  return [base, ...more].join(' ')
}

function themeStyle(theme: Record<string, string> | undefined): string {
  if (!theme) return ''
  const parts: string[] = []
  for (const [key, token] of Object.entries(TOKEN_MAP)) {
    const raw = theme[key]
    if (!raw) continue
    const safe = safeCss(raw)
    if (safe) parts.push(`${token}:${safe}`)
  }
  return parts.join(';')
}

function safeCss(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 80 || /nche/i.test(trimmed)) return null
  if (/[;{}<>]|url\s*\(|expression|@import/i.test(trimmed)) return null
  if (/^var\(--[a-zA-Z0-9_-]+\)$/.test(trimmed)) return trimmed
  if (/^[#a-zA-Z0-9(),.%\s_"':/-]+$/.test(trimmed)) return trimmed
  return null
}
