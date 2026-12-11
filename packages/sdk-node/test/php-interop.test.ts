import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { deviceHash, grantKey, openGrant, sealGrant } from '@nche/engine'
import { LOCALES, clientScript } from '@nche/ui'

const script = new URL('../../sdk-laravel/tests/run.php', import.meta.url).pathname
const hasPhp = spawnSync('php', ['-v']).status === 0

test('Laravel SDK ships the same client script and strings as packages/ui', () => {
  assert.equal(readFileSync(new URL('../../sdk-laravel/resources/c.js', import.meta.url), 'utf8'), clientScript())
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../sdk-laravel/resources/locales.json', import.meta.url), 'utf8')), LOCALES)
})

test('grant cookies sealed in Node open in PHP and vice versa', { skip: !hasPhp && 'php not installed' }, () => {
  const secret = 'sk_live_interop'
  const site = 'site_interop'
  const sealed = sealGrant(grantKey(secret, site), { s: site, k: 'k', m: 'duress', g: 'lock', sc: '/vault*', d: deviceHash('dev-interop-123456'), e: Math.floor(Date.now() / 1000) + 300, ep: 4 })
  const opened = JSON.parse(execFileSync('php', [script, '--open', secret, site, sealed, '4', 'dev-interop-123456'], { encoding: 'utf8' }))
  assert.equal(opened.m, 'duress')
  assert.equal(JSON.parse(execFileSync('php', [script, '--open', secret, site, sealed, '5', 'dev-interop-123456'], { encoding: 'utf8' })), null)
  const fromPhp = execFileSync('php', [script, '--seal', secret, site, JSON.stringify({ s: site, k: 'k', m: 'ok', g: 'face', sc: 'site', e: Math.floor(Date.now() / 1000) + 300, ep: 4 })], { encoding: 'utf8' })
  assert.equal(openGrant(grantKey(secret, site), fromPhp, { site, nowMs: Date.now(), epoch: 4 })?.g, 'face')
})

test('Laravel SDK gate kit tests pass', { skip: !hasPhp && 'php not installed' }, () => {
  const out = spawnSync('php', [script], { encoding: 'utf8' })
  assert.equal(out.status, 0, out.stdout + out.stderr)
})
