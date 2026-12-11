import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { css, escapeHtml } from './render.ts'

/**
 * Visitor-facing gate pages. White-label by design: no product name, no logo, no external assets.
 * Pages inherit the host site's fonts and colours; owners can add their own classes ("use my classes").
 */
export type Locale = 'en' | 'fr' | 'pcm'
export const LOCALES: Record<Locale, Record<string, string>> = {
  en: {
    'captcha.title': 'One moment', 'captcha.body': 'Checking that this is a real browser. This usually takes a second.',
    'captcha.checking': 'Checking…', 'captcha.puzzle': 'Type the characters you see.', 'captcha.done': 'Thanks, taking you back…', 'captcha.error': 'That did not work. Trying again…',
    'captcha.noscript': 'Please turn on JavaScript to continue.', 'captcha.submit': 'Continue',
    'lock.title': 'Restricted area', 'lock.body': 'Enter a current code in every box.', 'lock.round2': 'Now wait for fresh codes and enter them again.',
    'lock.box': 'Code {n}', 'lock.submit': 'Unlock', 'lock.failed': 'Those codes were not accepted.',
    'face.title': 'Confirm it is you', 'face.body': 'Look at the camera for two seconds. Nothing is recorded or stored as a photo.', 'face.start': 'Start camera',
    'face.look': 'Hold still and look at the screen…', 'face.checking': 'Checking…', 'face.done': 'Confirmed.', 'face.error': 'Could not confirm. Try again in good light.',
    'face.camera': 'Camera access is needed for this page.', 'face.limited': 'Too many tries today. Try again later.',
    'enrol.title': 'Set up face access', 'enrol.consent': 'I agree that a numeric template of my face (not a photo) is stored, encrypted, only to let me into this site. I can ask for it to be deleted at any time.',
    'enrol.submit': 'I agree, start camera', 'enrol.enrolled': 'All set. You can close this page.', 'enrol.consent_needed': 'Please tick the box to agree first.',
    'badge.text': 'Secured',
  },
  fr: {
    'captcha.title': 'Un instant', 'captcha.body': 'Nous vérifions qu’il s’agit d’un vrai navigateur. Cela prend en général une seconde.',
    'captcha.checking': 'Vérification…', 'captcha.puzzle': 'Saisissez les caractères affichés.', 'captcha.done': 'Merci, retour en cours…', 'captcha.error': 'Échec. Nouvelle tentative…',
    'captcha.noscript': 'Activez JavaScript pour continuer.', 'captcha.submit': 'Continuer',
    'lock.title': 'Zone réservée', 'lock.body': 'Saisissez un code actuel dans chaque case.', 'lock.round2': 'Attendez de nouveaux codes et saisissez-les à nouveau.',
    'lock.box': 'Code {n}', 'lock.submit': 'Déverrouiller', 'lock.failed': 'Ces codes n’ont pas été acceptés.',
    'face.title': 'Confirmez votre identité', 'face.body': 'Regardez la caméra deux secondes. Aucune photo n’est enregistrée.', 'face.start': 'Activer la caméra',
    'face.look': 'Ne bougez pas et regardez l’écran…', 'face.checking': 'Vérification…', 'face.done': 'Confirmé.', 'face.error': 'Échec. Réessayez avec une bonne lumière.',
    'face.camera': 'L’accès à la caméra est nécessaire.', 'face.limited': 'Trop d’essais aujourd’hui.',
    'enrol.title': 'Configurer l’accès par visage', 'enrol.consent': 'J’accepte qu’un modèle numérique de mon visage (pas une photo) soit conservé, chiffré, uniquement pour me donner accès à ce site. Je peux demander sa suppression à tout moment.',
    'enrol.submit': 'J’accepte, activer la caméra', 'enrol.enrolled': 'C’est prêt. Vous pouvez fermer cette page.', 'enrol.consent_needed': 'Cochez la case pour accepter.',
    'badge.text': 'Sécurisé',
  },
  pcm: {
    'captcha.title': 'Small time', 'captcha.body': 'We dey check say na real browser. E no go pass one second.',
    'captcha.checking': 'We dey check…', 'captcha.puzzle': 'Type the letters wey you see.', 'captcha.done': 'Thank you, we dey carry you back…', 'captcha.error': 'E no work. We go try again…',
    'captcha.noscript': 'Abeg on JavaScript make you continue.', 'captcha.submit': 'Continue',
    'lock.title': 'Restricted place', 'lock.body': 'Put correct code for every box.', 'lock.round2': 'Wait for new codes, then put them again.',
    'lock.box': 'Code {n}', 'lock.submit': 'Open', 'lock.failed': 'Those codes no work.',
    'face.title': 'Show say na you', 'face.body': 'Look the camera for two seconds. We no dey keep your photo.', 'face.start': 'Start camera',
    'face.look': 'No shake, look the screen…', 'face.checking': 'We dey check…', 'face.done': 'E don confirm.', 'face.error': 'E no confirm. Try again where light dey.',
    'face.camera': 'This page need camera.', 'face.limited': 'You don try too many times today.',
    'enrol.title': 'Set face access', 'enrol.consent': 'I gree make dem keep number-pattern of my face (no be photo), locked, only to let me enter this site. I fit ask make dem delete am anytime.',
    'enrol.submit': 'I gree, start camera', 'enrol.enrolled': 'E don set. You fit close this page.', 'enrol.consent_needed': 'Abeg tick the box first.',
    'badge.text': 'Secured',
  },
}

export interface GateLook {
  classPrefix?: string
  classes?: { card?: string; heading?: string; body?: string; button?: string; input?: string }
  theme?: Record<string, string>
  nonce?: string
  locale?: string
  acceptLanguage?: string
  /** Owner overrides from the dashboard, per locale: messages[locale][key]. */
  messages?: Record<string, Record<string, string>>
}

export function pickLocale(look: GateLook): Locale {
  const wanted = [look.locale, ...(look.acceptLanguage || '').split(',').map((part) => part.split(';')[0].trim().toLowerCase())]
  for (const tag of wanted) {
    if (!tag) continue
    const base = tag.split('-')[0] as Locale
    if (base in LOCALES) return base
  }
  return 'en'
}

export function t(look: GateLook, key: string, vars: Record<string, string> = {}): string {
  const locale = pickLocale(look)
  const raw = look.messages?.[locale]?.[key] ?? LOCALES[locale][key] ?? look.messages?.en?.[key] ?? LOCALES.en[key] ?? key
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? '')
}

function prefix(look: GateLook): string {
  const cleaned = (look.classPrefix || 'x').replace(/[^a-z0-9_-]/gi, '')
  return !cleaned || /nche/i.test(cleaned) ? 'x' : cleaned
}
function cls(base: string, extra?: string): string {
  const more = (extra || '').trim().split(/\s+/).filter((part) => part && !/nche/i.test(part) && /^[a-zA-Z0-9_:>[\]/.-]+$/.test(part))
  return escapeHtml([base, ...more].join(' '))
}
function nonceAttr(look: GateLook): string {
  return look.nonce && /^[A-Za-z0-9+/=_-]{8,128}$/.test(look.nonce) ? ` nonce="${escapeHtml(look.nonce)}"` : ''
}
function uiPath(uiPrefix: string): string {
  const cleaned = uiPrefix.replace(/[^a-z0-9_-]/gi, '')
  return `/${cleaned || '_s'}`
}
function safeReturn(path: string): string {
  return path.startsWith('/') && !path.startsWith('//') && !/[\r\n]/.test(path) ? path : '/'
}
const extraCss = (p: string) => `.${p}-gate{max-width:28rem;margin:2rem auto}.${p}-row{display:flex;gap:.5em;flex-wrap:wrap}.${p}-input{font:inherit;color:inherit;background:transparent;border:1px solid var(--x-border,color-mix(in srgb,currentColor 30%,transparent));border-radius:var(--x-radius,.4em);padding:.5em .6em;width:7.5em;letter-spacing:.12em;text-align:center}.${p}-input:focus-visible,.${p}-button:focus-visible{outline:2px solid var(--x-accent,currentColor);outline-offset:2px}.${p}-button{cursor:pointer;margin-top:.9em}.${p}-button:disabled{opacity:.6;cursor:default}.${p}-muted{opacity:.75;font-size:.92em}.${p}-video{width:100%;max-width:20rem;border-radius:var(--x-radius,.4em);margin-top:.8em;transform:scaleX(-1)}.${p}-hp{position:absolute!important;left:-10000px!important;width:1px;height:1px;overflow:hidden}.${p}-badge{font:inherit;font-size:12px;opacity:.7;display:inline-flex;gap:.35em;align-items:center}`
function shell(look: GateLook, inner: string, extraAttrs = ''): string {
  const p = prefix(look)
  return `<section class="${cls(`${p}-card ${p}-gate`, look.classes?.card)}" role="main"${extraAttrs}>
<style${nonceAttr(look)}>${css(p)}${extraCss(p)}</style>
${inner}
</section>`
}
function honeypot(look: GateLook, name?: string): string {
  if (!name || !/^[a-z0-9_]{2,32}$/.test(name)) return ''
  return `<div class="${prefix(look)}-hp" aria-hidden="true"><label>${escapeHtml(name.replace(/_/g, ' '))}<input type="text" name="${name}" tabindex="-1" autocomplete="off"></label></div>`
}
function statusTexts(look: GateLook, keys: string[], ns: string): string {
  return keys.map((key) => ` data-t-${key}="${escapeHtml(t(look, `${ns}.${key}`))}"`).join('')
}
function script(uiPrefix: string, look: GateLook): string {
  return `<script src="${uiPath(uiPrefix)}/c.js" defer${nonceAttr(look)}></script>`
}

export function renderCaptchaPage(input: { uiPrefix: string; returnTo: string; scope?: string; look: GateLook }): string {
  const { look } = input
  const p = prefix(look)
  return shell(look, `<h1 class="${cls(`${p}-title`, look.classes?.heading)}">${escapeHtml(t(look, 'captcha.title'))}</h1>
<p class="${cls(`${p}-body`, look.classes?.body)}">${escapeHtml(t(look, 'captcha.body'))}</p>
<p class="${p}-muted" data-x-status aria-live="polite">${escapeHtml(t(look, 'captcha.checking'))}</p>
<div data-x-puzzle hidden><canvas width="220" height="70" role="img" aria-label="${escapeHtml(t(look, 'captcha.puzzle'))}"></canvas>
<form class="${p}-row"><input class="${cls(`${p}-input`, look.classes?.input)}" name="answer" autocomplete="off" autocapitalize="characters" maxlength="8" aria-label="${escapeHtml(t(look, 'captcha.puzzle'))}"><button class="${cls(`${p}-button`, look.classes?.button)}" type="submit">${escapeHtml(t(look, 'captcha.submit'))}</button></form></div>
<noscript><p>${escapeHtml(t(look, 'captcha.noscript'))}</p></noscript>
${script(input.uiPrefix, look)}`, ` data-x-gate data-kind="captcha" data-p="${escapeHtml(input.uiPrefix)}" data-r="${escapeHtml(safeReturn(input.returnTo))}"${input.scope ? ` data-scope="${escapeHtml(input.scope)}"` : ''}${statusTexts(look, ['checking', 'puzzle', 'done', 'error'], 'captcha')}`)
}

/** The lock form works without JavaScript: a plain POST to the same-origin handler. */
export function renderLockPage(input: { uiPrefix: string; returnTo: string; ruleId: string; boxes: number; round: 1 | 2; state?: string; failed?: boolean; honeypot?: string; look: GateLook }): string {
  const { look } = input
  const p = prefix(look)
  const boxes = Math.max(2, Math.min(6, input.boxes || 2))
  const fields = Array.from({ length: boxes }, (_, i) => `<label class="${p}-muted">${escapeHtml(t(look, 'lock.box', { n: String(i + 1) }))}<br><input class="${cls(`${p}-input`, look.classes?.input)}" name="codes[]" inputmode="numeric" autocomplete="one-time-code" maxlength="40" required${i === 0 ? ' autofocus' : ''}></label>`).join('')
  return shell(look, `<h1 class="${cls(`${p}-title`, look.classes?.heading)}">${escapeHtml(t(look, 'lock.title'))}</h1>
<p class="${cls(`${p}-body`, look.classes?.body)}">${escapeHtml(t(look, input.round === 2 ? 'lock.round2' : 'lock.body'))}</p>
${input.failed ? `<p class="${p}-muted" role="alert">${escapeHtml(t(look, 'lock.failed'))}</p>` : ''}
<form method="post" action="${uiPath(input.uiPrefix)}/lock" autocomplete="off">
<div class="${p}-row">${fields}</div>
<input type="hidden" name="rule" value="${escapeHtml(input.ruleId)}"><input type="hidden" name="round" value="${input.round}">
<input type="hidden" name="r" value="${escapeHtml(safeReturn(input.returnTo))}">${input.state ? `<input type="hidden" name="state" value="${escapeHtml(input.state)}">` : ''}
${honeypot(look, input.honeypot)}
<button class="${cls(`${p}-button`, look.classes?.button)}" type="submit">${escapeHtml(t(look, 'lock.submit'))}</button>
</form>`)
}

export function renderFacePage(input: { uiPrefix: string; returnTo: string; ruleId: string; look: GateLook }): string {
  const { look } = input
  const p = prefix(look)
  return shell(look, `<h1 class="${cls(`${p}-title`, look.classes?.heading)}">${escapeHtml(t(look, 'face.title'))}</h1>
<p class="${cls(`${p}-body`, look.classes?.body)}">${escapeHtml(t(look, 'face.body'))}</p>
<button class="${cls(`${p}-button`, look.classes?.button)}" type="button" data-x-start>${escapeHtml(t(look, 'face.start'))}</button>
<p class="${p}-muted" data-x-status aria-live="polite"></p>
<video class="${p}-video" playsinline muted hidden></video>
<noscript><p>${escapeHtml(t(look, 'captcha.noscript'))}</p></noscript>
${script(input.uiPrefix, look)}`, ` data-x-gate data-kind="face" data-p="${escapeHtml(input.uiPrefix)}" data-r="${escapeHtml(safeReturn(input.returnTo))}" data-rule="${escapeHtml(input.ruleId)}"${statusTexts(look, ['look', 'checking', 'done', 'error', 'camera', 'limited'], 'face')}`)
}

export function consentText(look: GateLook): string {
  return t(look, 'enrol.consent')
}

export function renderEnrolPage(input: { uiPrefix: string; invite: string; consentVersion: string; look: GateLook }): string {
  const { look } = input
  const p = prefix(look)
  const text = consentText(look)
  const hash = createHash('sha256').update(text).digest('hex')
  const texts = statusTexts(look, ['look', 'checking', 'error', 'camera'], 'face') + statusTexts(look, ['enrolled'], 'enrol') + ` data-t-consent="${escapeHtml(t(look, 'enrol.consent_needed'))}"`
  return shell(look, `<h1 class="${cls(`${p}-title`, look.classes?.heading)}">${escapeHtml(t(look, 'enrol.title'))}</h1>
<form>
<label class="${cls(`${p}-body`, look.classes?.body)}"><input type="checkbox" required> ${escapeHtml(text)}</label><br>
<button class="${cls(`${p}-button`, look.classes?.button)}" type="submit">${escapeHtml(t(look, 'enrol.submit'))}</button>
</form>
<p class="${p}-muted" data-x-status aria-live="polite"></p>
<video class="${p}-video" playsinline muted hidden></video>
${script(input.uiPrefix, look)}`, ` data-x-gate data-kind="enrol" data-p="${escapeHtml(input.uiPrefix)}" data-invite="${escapeHtml(input.invite)}" data-consent-version="${escapeHtml(input.consentVersion)}" data-consent-hash="${hash}"${texts}`)
}

/** Decoys are validated in the dashboard; this still strips anything active before serving. */
export function renderDecoy(decoy: { html?: string; title?: string } | null | undefined): { title: string; html: string } {
  const html = String(decoy?.html || '<h1>Scheduled maintenance</h1><p>Please check back later.</p>')
    .replace(/<\s*(script|style|iframe|object|textarea|select)\b[\s\S]*?<\/\s*\1\s*>/gi, '')
    .replace(/<\/?\s*(script|style|iframe|frame|object|embed|form|input|button|textarea|select|meta|link|base)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
  return { title: String(decoy?.title || 'Maintenance').slice(0, 120), html }
}

/** Free-plan badge: a neutral word, no product name, no link, no tracking. */
export function renderBadge(look: GateLook): string {
  const p = prefix(look)
  return `<span class="${p}-badge" data-x-badge><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5Zm-3 8V7a3 3 0 1 1 6 0v3Z"/></svg>${escapeHtml(t(look, 'badge.text'))}</span>`
}

let cachedScript: string | null = null
export function clientScript(): string {
  if (cachedScript === null) cachedScript = readFileSync(new URL('../assets/c.js', import.meta.url), 'utf8')
  return cachedScript
}

export function gateDocument(fragment: string, look: GateLook, title = ''): string {
  const lang = pickLocale(look)
  return `<!DOCTYPE html><html lang="${lang === 'pcm' ? 'en' : lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title></head><body>${fragment}</body></html>`
}
