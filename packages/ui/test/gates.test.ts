import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { leadingZeroBits, powHash } from '@nche/engine'
import { LOCALES, clientScript, gateDocument, pickLocale, renderBadge, renderCaptchaPage, renderDecoy, renderEnrolPage, renderFacePage, renderLockPage, t } from '../src/index.ts'

const look = { classPrefix: 'acme', classes: { card: 'card shadow', button: 'btn btn-primary' }, nonce: 'abcDEF123456' }
const BRAND = /nche|nche\.|powered by|watchman/i

test('every visitor page and the client script are free of product branding', () => {
  const pages = [
    renderCaptchaPage({ uiPrefix: '_s', returnTo: '/login', look }),
    renderLockPage({ uiPrefix: '_s', returnTo: '/vault', ruleId: 'rul_1', boxes: 3, round: 1, honeypot: 'website', look }),
    renderLockPage({ uiPrefix: '_s', returnTo: '/vault', ruleId: 'rul_1', boxes: 3, round: 2, state: 'v1.x', failed: true, look }),
    renderFacePage({ uiPrefix: '_s', returnTo: '/board', ruleId: 'rul_f', look }),
    renderEnrolPage({ uiPrefix: '_s', invite: 'inv', consentVersion: 'v1', look }),
    renderBadge(look),
    gateDocument('<p>x</p>', look, 'Title'),
    renderDecoy({ html: '<h1>Maintenance</h1>' }).html,
    clientScript(),
  ]
  for (const lang of Object.keys(LOCALES)) pages.push(renderCaptchaPage({ uiPrefix: '_s', returnTo: '/', look: { ...look, locale: lang } }))
  for (const html of pages) assert.doesNotMatch(html, BRAND)
  for (const dict of Object.values(LOCALES)) for (const value of Object.values(dict)) assert.doesNotMatch(value, BRAND)
})

test('owner classes, CSP nonce and class prefix are applied; branded classes are dropped', () => {
  const html = renderLockPage({ uiPrefix: '_s', returnTo: '/vault', ruleId: 'rul_1', boxes: 3, round: 1, look: { ...look, classes: { card: 'card nche-x' } } })
  assert.match(html, /class="acme-card acme-gate card"/)
  assert.match(html, /<style nonce="abcDEF123456">/)
  assert.equal((html.match(/name="codes\[\]"/g) || []).length, 3)
  assert.doesNotMatch(html, /nche-x/)
  const page = renderCaptchaPage({ uiPrefix: '_s', returnTo: '/login', look })
  assert.match(page, /<script src="\/_s\/c\.js" defer nonce="abcDEF123456">/)
})

test('lock page: no-JS form, honeypot hidden, round two carries state, unsafe return paths are reset', () => {
  const html = renderLockPage({ uiPrefix: '_s', returnTo: '//evil.example', ruleId: 'rul_1', boxes: 9, round: 2, state: 'abc', honeypot: 'website', look })
  assert.match(html, /<form method="post" action="\/_s\/lock"/)
  assert.match(html, /name="r" value="\/"/)
  assert.match(html, /name="state" value="abc"/)
  assert.match(html, /aria-hidden="true"><label>website<input type="text" name="website" tabindex="-1"/)
  assert.equal((html.match(/name="codes\[\]"/g) || []).length, 6, 'boxes are capped at 6')
})

test('locales: Accept-Language picks French and Pidgin, owner overrides win, unknown falls back to English', () => {
  assert.equal(pickLocale({ acceptLanguage: 'fr-FR,fr;q=0.9' }), 'fr')
  assert.equal(pickLocale({ acceptLanguage: 'pcm-NG' }), 'pcm')
  assert.equal(pickLocale({ acceptLanguage: 'de-DE' }), 'en')
  assert.equal(t({ acceptLanguage: 'fr' }, 'lock.submit'), 'Déverrouiller')
  assert.equal(t({ messages: { en: { 'lock.title': 'Staff only' } } }, 'lock.title'), 'Staff only')
  for (const dict of Object.values(LOCALES)) assert.deepEqual(Object.keys(dict).sort(), Object.keys(LOCALES.en).sort())
})

test('decoy rendering strips active content and escapes values in attributes', () => {
  const out = renderDecoy({ html: '<h1 onclick="x()">Hi</h1><script>alert(1)</script><form><input></form><a href="javascript:alert(1)">a</a>', title: 'T' })
  assert.doesNotMatch(out.html, /script|onclick|<form|<input|javascript:/i)
  const page = renderCaptchaPage({ uiPrefix: '_s', returnTo: '/a"><script>', look })
  assert.doesNotMatch(page, /"><script>/)
})

test('enrol page carries the hash of the exact consent text shown', () => {
  const html = renderEnrolPage({ uiPrefix: '_s', invite: 'inv', consentVersion: 'v2', look })
  const hash = createHash('sha256').update(LOCALES.en['enrol.consent']).digest('hex')
  assert.match(html, new RegExp(`data-consent-hash="${hash}"`))
  assert.match(html, /data-consent-version="v2"/)
})

test('browser SHA-256 solver matches Node crypto and the server check', () => {
  const src = readFileSync(new URL('../assets/c.js', import.meta.url), 'utf8')
  const solverSrc = src.match(/var SOLVER = ([\s\S]*?)\n\s*\/\* sha\(\)/)![1]
  const SOLVER = new Function(`return ${solverSrc}`)() as string
  const { sha, solve } = new Function(`${SOLVER};return { sha: sha, solve: solve }`)() as { sha: (s: string) => number; solve: (salt: string, bits: number, from: number, to: number) => string | null }
  for (const input of ['', 'abc', 'a'.repeat(55), 'b'.repeat(56), 'c'.repeat(64), 'd'.repeat(119), '0f3a9c' + 'zz12']) {
    assert.equal(sha(input), createHash('sha256').update(input).digest().readUInt32BE(0), `first word for length ${input.length}`)
  }
  const salt = createHash('md5').update('salt').digest('hex')
  const nonce = solve(salt, 12, 0, 1e7)!
  assert.ok(nonce)
  assert.ok(leadingZeroBits(powHash(salt, nonce)) >= 12)
})
