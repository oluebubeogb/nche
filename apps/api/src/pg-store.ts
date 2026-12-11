import { createHash, randomBytes } from 'node:crypto'
import { honeypotNames, subjectKey, takeToken } from '@nche/engine'
import type { BotSignature, LoginConfig, Rule, Ruleset, SubjectState } from '@nche/engine'
import { Redis } from 'ioredis'
import pg from 'pg'
import { decryptString, encryptString } from './crypto.ts'
import type { EventWrite, LockBundle, Store, StoredKey } from './store.ts'

export function createPgStore(options: {
  databaseUrl: string
  redisUrl: string
  master: Buffer
  ceilingMultiplier: number
  keyId?: string
}): Store & { redis: InstanceType<typeof Redis>; close: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: options.databaseUrl, max: 4, statement_timeout: 5000 })
  const redis = new Redis(options.redisUrl, { maxRetriesPerRequest: 2, enableReadyCheck: true })
  const buckets = new Map<string, { tokens: number; ts: number }>()

  return {
    redis,
    async close() {
      await pool.end()
      redis.disconnect()
    },
    async ready() {
      let db = false
      let cache = false
      try {
        await pool.query('select 1')
        db = true
      } catch {
        db = false
      }
      try {
        cache = (await redis.ping()) === 'PONG'
      } catch {
        cache = false
      }
      return { db, redis: cache }
    },
    async getKey(keyId) {
      const { rows } = await pool.query(
        `select key_id, secret_enc, kind, site_id, revoked_at from api_keys where key_id = $1 limit 1`,
        [keyId],
      )
      return rowToKey(rows[0], options.master)
    },
    async getKeyBySecret(secret) {
      const hash = createHash('sha256').update(secret).digest('hex')
      const { rows } = await pool.query(
        `select key_id, secret_enc, kind, site_id, revoked_at from api_keys where secret_hash = $1 and kind = 'secret' limit 1`,
        [hash],
      )
      return rowToKey(rows[0], options.master)
    },
    async getRuleset(siteId) {
      const site = await pool.query(
        `select s.*, p.limits
         from sites s
         join accounts a on a.id = s.account_id
         join plans p on p.code = a.plan_code
         where s.id = $1 and s.status = 'active'
         limit 1`,
        [siteId],
      )
      const row = site.rows[0]
      if (!row) return null
      const [rules, lists, messages, bots, devices] = await Promise.all([
        pool.query(`select * from rules where site_id = $1 and enabled = true order by priority asc, id asc`, [siteId]),
        pool.query(
          `select le.list_id, le.value from list_entries le join lists l on l.id = le.list_id where l.site_id = $1`,
          [siteId],
        ),
        pool.query(`select locale, key, value from site_messages where site_id = $1`, [siteId]),
        pool.query(`select * from bot_signatures order by name asc`),
        pool.query(`select device_hash from trusted_devices where site_id = $1 and status = 'trusted'`, [siteId]).catch(() => ({ rows: [] as Record<string, unknown>[] })),
      ])
      const ruleset = mapRuleset(row, rules.rows, lists.rows, messages.rows, bots.rows, options.ceilingMultiplier)
      const hp = honeypotNames(options.master, ruleset.site_id, Date.now())
      ruleset.honeypot = [hp.current, hp.previous]
      ruleset.trusted_devices = devices.rows.map((d: Record<string, unknown>) => String(d.device_hash))
      return ruleset
    },
    async touchKey(keyId) {
      await pool.query(
        `update api_keys set last_used_at = now() where key_id = $1 and (last_used_at is null or last_used_at < now() - interval '5 minutes')`,
        [keyId],
      )
    },
    async writeEvents(rows) {
      for (const row of rows) {
        await pool.query(
          `insert into events (id, site_id, ts, kind, decision, reason, rule_id, path, ip_trunc, ip_hmac, ip_full, country, ua_class, latency_ms, request_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [row.id, row.siteId, row.ts, row.kind, row.decision, row.reason, row.ruleId, row.path, row.ipTrunc, row.ipHmac, row.ipFull, row.country, row.uaClass, row.latencyMs, row.requestId],
        )
      }
    },
    async addRollup(siteId, minute, decision) {
      await pool.query(
        `insert into event_rollups (site_id, minute, allowed, blocked, throttled, challenged)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (site_id, minute) do update set
           allowed = event_rollups.allowed + excluded.allowed,
           blocked = event_rollups.blocked + excluded.blocked,
           throttled = event_rollups.throttled + excluded.throttled,
           challenged = event_rollups.challenged + excluded.challenged`,
        [siteId, minute, decision === 'allow' ? 1 : 0, decision === 'block' ? 1 : 0, decision === 'throttle' ? 1 : 0, decision === 'challenge' ? 1 : 0],
      )
    },
    async incrementUsage(siteId, period, amount) {
      const { rows } = await pool.query(
        `insert into usage_counters (site_id, period, decisions, captcha_solves, face_checks, bytes_proxied)
         values ($1, $2, $3, 0, 0, 0)
         on conflict (site_id, period) do update set decisions = usage_counters.decisions + excluded.decisions
         returning decisions`,
        [siteId, period, amount],
      )
      return Number(rows[0]?.decisions ?? amount)
    },
    async consumeRate(key, limit, windowMs, nowMs) {
      const script = `
        local data = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
        local tokens = tonumber(data[1])
        local ts = tonumber(data[2])
        local capacity = tonumber(ARGV[2])
        local window = tonumber(ARGV[3])
        local now = tonumber(ARGV[1])
        if tokens == nil then tokens = capacity; ts = now end
        local delta = math.max(0, now - ts)
        tokens = math.min(capacity, tokens + (delta * (capacity / window)))
        local allowed = 0
        local retry = 0
        if tokens >= 1 then
          tokens = tokens - 1
          allowed = 1
        else
          retry = math.max(1, math.ceil((1 - tokens) / (capacity / window) / 1000))
        end
        redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', tostring(now))
        redis.call('PEXPIRE', KEYS[1], math.floor(window * 2))
        return {allowed, retry}
      `
      try {
        const result = await redis.eval(script, 1, key, String(nowMs), String(Math.max(1, limit)), String(Math.max(1, windowMs))) as [number, number]
        return { allowed: Number(result[0]) === 1, retryAfterS: Number(result[1] || 0) }
      } catch {
        const taken = takeToken(buckets.get(key) ?? null, nowMs, limit, windowMs)
        buckets.set(key, taken.state)
        return { allowed: taken.allowed, retryAfterS: taken.retryAfterS }
      }
    },
    async recordLogin(siteId, ident, ip, success, cfg) {
      if (success) {
        if (!ident) return
        const key = subjectKey(ident)
        await redis.del(`lg:id:${siteId}:${key}`, `lg:lock:id:${siteId}:${key}`)
        return
      }
      if (ident) {
        const key = subjectKey(ident)
        const count = await incrWindow(redis, `lg:id:${siteId}:${key}`, cfg.windowS)
        if (count >= cfg.maxFailures) await redis.set(`lg:lock:id:${siteId}:${key}`, '1', 'EX', cfg.lockoutS)
      }
      const ipKey = subjectKey(ip)
      const ipCount = await incrWindow(redis, `lg:ip:${siteId}:${ipKey}`, cfg.windowS)
      if (ipCount >= cfg.ipMaxFailures) await redis.set(`lg:lock:ip:${siteId}:${ipKey}`, '1', 'EX', cfg.lockoutS)
    },
    async loginStatus(siteId, ident, ip) {
      const identTtl = ident ? await redis.ttl(`lg:lock:id:${siteId}:${subjectKey(ident)}`) : -2
      const ipTtl = await redis.ttl(`lg:lock:ip:${siteId}:${subjectKey(ip)}`)
      const left = identTtl > 0 ? identTtl : 0
      const right = ipTtl > 0 ? ipTtl : 0
      if (left > 0 || right > 0) return { locked: true, retryAfterS: Math.max(left, right) }
      return { locked: false, retryAfterS: 0 }
    },
    async preauth(ip, nowMs) {
      return this.consumeRate(`pre:${subjectKey(ip)}`, 120, 60_000, nowMs)
    },
    async once(key, ttlS) {
      try {
        return (await redis.set(`once:${key}`, '1', 'EX', Math.max(1, ttlS), 'NX')) === 'OK'
      } catch {
        return false // fail closed: a token we cannot mark as used is not accepted
      }
    },
    async bump(key, ttlS) {
      try {
        const n = await redis.incr(`n:${key}`)
        if (n === 1) await redis.expire(`n:${key}`, Math.max(1, ttlS))
        return n
      } catch {
        return Number.MAX_SAFE_INTEGER
      }
    },
    async peek(key) {
      try {
        return Number((await redis.get(`n:${key}`)) || 0)
      } catch {
        return Number.MAX_SAFE_INTEGER
      }
    },
    async getLock(siteId, ruleId) {
      const cfg = await pool.query(`select * from lock_configs where site_id = $1 and rule_id = $2 and enabled = true limit 1`, [siteId, ruleId])
      const row = cfg.rows[0]
      if (!row) return null
      const [keys, codes] = await Promise.all([
        pool.query(`select id, position, secret_enc, last_used_step from lock_keys where lock_config_id = $1 and active = true order by position`, [row.id]),
        pool.query(`select id, key_id, code_hash, used_at from recovery_codes where lock_config_id = $1`, [row.id]),
      ])
      const bundle: LockBundle = {
        configId: String(row.id),
        ruleId: row.rule_id ? String(row.rule_id) : null,
        scope: String(row.scope || 'site'),
        grantTtlS: Number(row.grant_ttl_s || 43200),
        settings: {
          windowSeconds: Number(row.window_seconds || 120),
          maxFailures: Number(row.max_failures || 4),
          lockSteps: toNumbers(row.lock_steps),
          duressHash: row.duress_hash ? String(row.duress_hash) : null,
          minBoxes: Number(row.min_boxes || 2),
        },
        keys: keys.rows.map((k: Record<string, unknown>) => ({ id: String(k.id), position: Number(k.position), secret: decryptString(options.master, 'lock_totp', String(k.secret_enc)), lastUsedStep: Number(k.last_used_step || 0) })),
        recovery: codes.rows.map((c: Record<string, unknown>) => ({ id: String(c.id), keyId: String(c.key_id), hash: String(c.code_hash), used: c.used_at !== null })),
      }
      return bundle
    },
    async getSubject(siteId, subject) {
      const { rows } = await pool.query(`select failures, lock_level, locked_until, updated_ms from lock_state where site_id = $1 and subject_hash = $2`, [siteId, subject])
      const r = rows[0]
      if (!r) return null
      return { failures: Number(r.failures), level: Number(r.lock_level), lockedUntil: Number(r.locked_until), updatedAt: Number(r.updated_ms) } as SubjectState
    },
    async putSubject(siteId, subject, state) {
      await pool.query(
        `insert into lock_state (site_id, subject_hash, failures, lock_level, locked_until, updated_ms, updated_at)
         values ($1,$2,$3,$4,$5,$6, now())
         on conflict (site_id, subject_hash) do update set failures = excluded.failures, lock_level = excluded.lock_level,
           locked_until = excluded.locked_until, updated_ms = excluded.updated_ms, updated_at = now()`,
        [siteId, subject, state.failures, state.level, state.lockedUntil, state.updatedAt],
      )
    },
    async burnSteps(burns) {
      const client = await pool.connect()
      try {
        await client.query('begin')
        for (const burn of burns) {
          const result = await client.query(`update lock_keys set last_used_step = $1, updated_at = now() where id = $2 and last_used_step < $1`, [burn.step, burn.keyId])
          if (result.rowCount !== 1) {
            await client.query('rollback')
            return false
          }
        }
        await client.query('commit')
        return true
      } catch {
        await client.query('rollback').catch(() => undefined)
        return false
      } finally {
        client.release()
      }
    },
    async useRecovery(ids) {
      if (!ids.length) return true
      const result = await pool.query(`update recovery_codes set used_at = now() where id = any($1::varchar[]) and used_at is null`, [ids])
      return result.rowCount === ids.length
    },
    async redeemLink(siteId, tokenHash, nowMs) {
      const { rows } = await pool.query(
        `update access_links set uses = uses + 1, updated_at = now()
         where site_id = $1 and token_hash = $2 and uses < max_uses and expires_at > to_timestamp($3 / 1000.0)
         returning scope`,
        [siteId, tokenHash, nowMs],
      )
      return rows[0] ? { scope: String(rows[0].scope) } : null
    },
    async seeDevice(siteId, deviceHash, source) {
      const inserted = await pool.query(
        `insert into trusted_devices (id, site_id, device_hash, status, source, last_seen_at, created_at, updated_at)
         values ($1, $2, $3, 'pending', $4, now(), now(), now())
         on conflict (site_id, device_hash) do update set last_seen_at = now()
         returning status, (xmax = 0) as fresh`,
        [`dev_${randomBytes(10).toString('hex')}`, siteId, deviceHash, source],
      )
      const row = inserted.rows[0]
      if (row?.fresh) return 'new'
      return (String(row?.status || 'pending') as 'pending' | 'trusted' | 'revoked')
    },
    async queueAlert(siteId, kind, summary, meta) {
      await pool.query(`insert into alert_outbox (id, site_id, kind, summary, meta, status, created_at) values ($1,$2,$3,$4,$5,'pending', now())`,
        [`alr_${randomBytes(10).toString('hex')}`, siteId, kind.slice(0, 40), summary.slice(0, 250), JSON.stringify(meta || {})]).catch(() => undefined)
    },
    async addUsage(siteId, periodKey, field, amount) {
      const column = field === 'captcha_solves' ? 'captcha_solves' : field === 'face_checks' ? 'face_checks' : 'bytes_proxied'
      const { rows } = await pool.query(
        `insert into usage_counters (site_id, period, decisions, captcha_solves, face_checks, bytes_proxied)
         values ($1, $2, 0, 0, 0, 0)
         on conflict (site_id, period) do update set ${column} = usage_counters.${column} + $3
         returning ${column} as v`,
        [siteId, periodKey, amount],
      )
      if (Number(rows[0]?.v ?? 0) === 0 && amount > 0) {
        const again = await pool.query(`update usage_counters set ${column} = ${column} + $3 where site_id = $1 and period = $2 returning ${column} as v`, [siteId, periodKey, amount])
        return Number(again.rows[0]?.v ?? amount)
      }
      return Number(rows[0]?.v ?? amount)
    },
    async setPanic(siteId, on, mode) {
      await pool.query(
        `update sites set panic_locked_at = case when $2 then now() else null end, panic_mode = $3,
           grant_epoch = grant_epoch + case when $2 then 1 else 0 end, config_version = config_version + 1, updated_at = now() where id = $1`,
        [siteId, on, mode],
      )
      await redis.publish(`config:changed:${siteId}`, 'panic').catch(() => 0)
    },
    async faceTemplates(siteId) {
      const { rows } = await pool.query(
        `select t.subject_id, t.provider, t.model, t.embedding_enc from face_templates t join face_subjects s on s.id = t.subject_id
         where s.site_id = $1 and s.status = 'active' and s.deleted_at is null`,
        [siteId],
      )
      const out = []
      for (const r of rows) {
        try {
          out.push({ subjectId: String(r.subject_id), provider: String(r.provider), model: String(r.model), embedding: JSON.parse(decryptString(options.master, 'face_template', String(r.embedding_enc))) as number[] })
        } catch {
          continue
        }
      }
      return out
    },
    async faceInvite(siteId, tokenHash) {
      const { rows } = await pool.query(`select id, site_id, subject_id, expires_at, used_at from face_invites where site_id = $1 and token_hash = $2 limit 1`, [siteId, tokenHash])
      const r = rows[0]
      if (!r) return null
      return { id: String(r.id), siteId: String(r.site_id), subjectId: String(r.subject_id), expiresAt: new Date(r.expires_at).getTime(), used: r.used_at !== null }
    },
    async enrolFace(invite, consent, templates) {
      const client = await pool.connect()
      try {
        await client.query('begin')
        const used = await client.query(`update face_invites set used_at = now(), updated_at = now() where id = $1 and used_at is null`, [invite.id])
        if (used.rowCount !== 1) {
          await client.query('rollback')
          return false
        }
        await client.query(`update face_subjects set consent_at = now(), consent_version = $2, consent_evidence = $3, status = 'active', updated_at = now() where id = $1`,
          [invite.subjectId, String(consent.consent_version || ''), JSON.stringify(consent.evidence || {})])
        for (const t of templates) {
          await client.query(`insert into face_templates (id, subject_id, provider, model, detector, embedding_enc, dims, created_at) values ($1,$2,$3,$4,$5,$6,$7, now())`,
            [`ftp_${randomBytes(10).toString('hex')}`, invite.subjectId, t.provider, t.model, t.detector, encryptString(options.master, options.keyId || 'k1', 'face_template', JSON.stringify(t.embedding)), t.embedding.length])
        }
        await client.query('commit')
        return true
      } catch {
        await client.query('rollback').catch(() => undefined)
        return false
      } finally {
        client.release()
      }
    },
    async hostname(host) {
      const { rows } = await pool.query(
        `select h.hostname, h.site_id, h.verified_at, h.active, s.status, s.origin_url, p.limits
         from site_hostnames h join sites s on s.id = h.site_id join accounts a on a.id = s.account_id join plans p on p.code = a.plan_code
         where h.hostname = $1 limit 1`,
        [host],
      )
      const r = rows[0]
      if (!r) return null
      const limits = asObject(r.limits)
      return { hostname: String(r.hostname), siteId: String(r.site_id), verified: r.verified_at !== null, active: r.active === true || r.active === 1, siteActive: r.status === 'active', proxyAllowed: limits.proxy === true, originUrl: r.origin_url ? String(r.origin_url) : null }
    },
    async edgeSite(siteId) {
      const { rows } = await pool.query(`select id, origin_url, shell_mode, shell_ref, shell_template, cache_enabled from sites where id = $1 and status = 'active'`, [siteId])
      const r = rows[0]
      if (!r) return null
      return { siteId: String(r.id), originUrl: r.origin_url ? String(r.origin_url) : null, shellMode: r.shell_mode ? String(r.shell_mode) : null, shellRef: r.shell_ref ? String(r.shell_ref) : null, shellTemplate: r.shell_template ? String(r.shell_template) : null, cacheEnabled: r.cache_enabled === true }
    },
  }
}

async function incrWindow(redis: InstanceType<typeof Redis>, key: string, windowS: number): Promise<number> {
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, windowS)
  return count
}

function rowToKey(row: Record<string, unknown> | undefined, master: Buffer): StoredKey | null {
  if (!row || row.revoked_at) return null
  try {
    return {
      keyId: String(row.key_id),
      secret: decryptString(master, 'api_secret', String(row.secret_enc)),
      kind: row.kind === 'public' ? 'public' : 'secret',
      siteId: String(row.site_id),
      revoked: false,
    }
  } catch {
    return null
  }
}

function mapRuleset(
  row: Record<string, unknown>,
  rules: Record<string, unknown>[],
  lists: Record<string, unknown>[],
  messages: Record<string, unknown>[],
  bots: Record<string, unknown>[],
  multiplier: number,
): Ruleset {
  const limits = asObject(row.limits)
  const planLimit = Number(limits.decisions ?? 0)
  const listMap: Record<string, string[]> = {}
  for (const entry of lists) {
    const id = String(entry.list_id)
    listMap[id] ||= []
    listMap[id].push(String(entry.value))
  }
  const messageMap: Record<string, Record<string, string>> = {}
  for (const entry of messages) {
    const locale = String(entry.locale)
    messageMap[locale] ||= {}
    messageMap[locale][String(entry.key)] = String(entry.value)
  }
  return {
    site_id: String(row.id),
    site_name: String(row.name || ''),
    config_version: Number(row.config_version ?? 1),
    fail_mode: row.fail_mode === 'closed' ? 'closed' : 'open',
    ui_prefix: String(row.ui_prefix || process.env.UI_PREFIX || '_s'),
    cookie_name: String(row.cookie_name || 'wk'),
    class_prefix: String(row.class_prefix || 'x'),
    panic: row.panic_locked_at !== null && row.panic_locked_at !== undefined,
    theme: asStringRecord(row.theme),
    ui_classes: asStringRecord(row.ui_classes),
    messages: messageMap,
    rules: rules.map(mapRule),
    lists: listMap,
    bots: bots.map(mapBot),
    timeout_ms: Number(row.decision_timeout_ms ?? 300),
    plan_limit: planLimit,
    plan_ceiling: planLimit > 0 ? planLimit * multiplier : 0,
    panic_mode: row.panic_mode === 'decoy' ? 'decoy' : 'block',
    grant_epoch: Number(row.grant_epoch ?? 1),
    grant_ttl_s: Number(row.grant_ttl_s ?? 43200),
    timezone: String(row.timezone || 'Africa/Lagos'),
    default_locale: String(row.default_locale || 'en'),
    badge: limits.badge === true,
    decoy: row.decoy_kind && limits.decoy === true
      ? { kind: row.decoy_kind === 'origin_path' ? 'origin_path' : 'html', html: row.decoy_html ? String(row.decoy_html) : undefined, origin_path: row.decoy_origin_path ? String(row.decoy_origin_path) : undefined, title: row.decoy_title ? String(row.decoy_title) : undefined }
      : null,
    features: {
      captcha: limits.captcha !== false,
      decoy: limits.decoy === true,
      links: limits.links === true,
      lock: limits.lock === true,
      face: limits.face === true,
      proxy: limits.proxy === true,
    },
  }
}

function toNumbers(value: unknown): number[] {
  const raw = typeof value === 'string' ? (() => { try { return JSON.parse(value) as unknown } catch { return [] } })() : value
  return Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isFinite(n) && n > 0) : []
}

function mapRule(row: Record<string, unknown>): Rule {
  return {
    id: String(row.id),
    type: String(row.type) as Rule['type'],
    scope: String(row.scope || 'site'),
    action: String(row.action || 'block') as Rule['action'],
    config: asObject(row.config),
    priority: Number(row.priority ?? 100),
    enabled: row.enabled === true || row.enabled === 1 || row.enabled === 't',
    name: row.name ? String(row.name) : undefined,
  }
}

function mapBot(row: Record<string, unknown>): BotSignature {
  const ranges = Array.isArray(row.ip_ranges) ? row.ip_ranges.map(String) : []
  return {
    id: String(row.id),
    name: String(row.name),
    category: String(row.category) as BotSignature['category'],
    ua_pattern: String(row.ua_pattern || ''),
    ip_ranges: ranges,
    verify_method: (String(row.verify_method || 'none') as BotSignature['verify_method']),
  }
}

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return {}
}

function asStringRecord(value: unknown): Record<string, string> {
  const object = asObject(value)
  const out: Record<string, string> = {}
  for (const [key, entry] of Object.entries(object)) {
    if (typeof entry === 'string') out[key] = entry
  }
  return out
}

export type { EventWrite }
