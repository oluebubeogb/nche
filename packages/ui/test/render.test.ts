import assert from 'node:assert/strict'
import test from 'node:test'
import { css, renderNotice } from '../src/index.ts'

test('notice markup inherits the host page and has no product name', () => {
  const html = renderNotice({
    kind: 'block',
    title: 'Request blocked',
    body: 'This request was not accepted.',
    theme: { accent: 'var(--primary)', radius: '12px' },
    classes: { card: 'card shadow' },
  })
  const sheet = css('x')
  assert.match(html, /font:inherit/)
  assert.match(html, /currentColor/)
  assert.match(sheet, /font:inherit/)
  assert.match(html, /var\(--primary\)/)
  assert.match(html, /card shadow/)
  assert.doesNotMatch(html, /nche/i)
  assert.doesNotMatch(sheet, /nche/i)
  assert.doesNotMatch(html, /iframe/i)
})

test('escapes copy and ignores a branded class prefix', () => {
  const html = renderNotice({
    kind: 'throttle',
    title: '<script>alert(1)</script>',
    body: 'Try again in {retry_after} seconds.',
    retryAfter: 12,
    classPrefix: 'nche-brand',
    theme: { text: 'red; background:url(https://evil.test)' },
  })
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(html, /<script>/)
  assert.match(html, /Try again in 12 seconds/)
  assert.match(html, /class="x-card"/)
  assert.doesNotMatch(html, /nche/i)
  assert.doesNotMatch(html, /url\(/)
})
