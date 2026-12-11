import type { Ruleset } from '@nche/engine'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { period, safeEqualString } from './gates.ts'
import type { Store } from './store.ts'

export interface InternalOptions {
  store: Store
  master: Buffer
  now: () => number
  loadRuleset: (siteId: string) => Promise<Ruleset | null>
  edgeSecret?: string
}

const HOST_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function validHostname(value: string): boolean {
  return HOST_RE.test(value.toLowerCase())
}

/** Routes only the edge server may call. Protected by EDGE_SHARED_SECRET. */
export function registerInternal(app: FastifyInstance, o: InternalOptions): void {
  function allowed(req: FastifyRequest, reply: FastifyReply): boolean {
    const given = String(req.headers['x-edge-key'] || '')
    if (!o.edgeSecret || o.edgeSecret.length < 24 || !given || !safeEqualString(given, o.edgeSecret)) {
      reply.code(401).send({ error: { code: 'unauthorized', message: 'Not allowed.' } })
      return false
    }
    return true
  }

  // Caddy on-demand TLS asks (through the edge) whether it may get a certificate for a hostname.
  app.get('/internal/tls-ask', async (req, reply) => {
    if (!allowed(req, reply)) return
    const domain = String((req.query as Record<string, string>).domain || '').toLowerCase()
    if (!validHostname(domain)) return reply.code(404).send({ ok: false })
    const row = await o.store.hostname(domain)
    const ok = !!row && row.verified && row.active && row.siteActive && row.proxyAllowed
    return reply.code(ok ? 200 : 404).send({ ok })
  })

  app.get('/internal/edge/site', async (req, reply) => {
    if (!allowed(req, reply)) return
    const host = String((req.query as Record<string, string>).host || '').toLowerCase()
    if (!validHostname(host)) return reply.code(404).send({ ok: false })
    const row = await o.store.hostname(host)
    if (!row || !row.verified || !row.active || !row.siteActive || !row.proxyAllowed) return reply.code(404).send({ ok: false })
    const [ruleset, site] = await Promise.all([o.loadRuleset(row.siteId), o.store.edgeSite(row.siteId)])
    if (!ruleset || !site) return reply.code(404).send({ ok: false })
    return { ok: true, site_id: row.siteId, origin_url: row.originUrl || site.originUrl, shell: { mode: site.shellMode, ref: site.shellRef, template: site.shellTemplate }, cache_enabled: site.cacheEnabled, ruleset }
  })

  app.post('/internal/edge/usage', async (req, reply) => {
    if (!allowed(req, reply)) return
    const body = (req.body || {}) as { host?: string; bytes?: number }
    const host = String(body.host || '').toLowerCase()
    const bytes = Math.max(0, Math.min(1e12, Math.floor(Number(body.bytes) || 0)))
    const row = validHostname(host) ? await o.store.hostname(host) : null
    if (!row) return reply.code(404).send({ ok: false })
    await o.store.addUsage(row.siteId, period(o.now()), 'bytes_proxied', bytes)
    return { ok: true }
  })
}
