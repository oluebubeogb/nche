import { buildApp } from './app.ts'
import { loadMasterKey } from './crypto.ts'
import { createPgStore } from './pg-store.ts'
import { createFaceProvider } from './face.ts'

const databaseUrl = process.env.DATABASE_URL
const redisUrl = process.env.REDIS_URL
if (!databaseUrl || !redisUrl) {
  console.error('DATABASE_URL and REDIS_URL are required')
  process.exit(1)
}

const store = createPgStore({
  databaseUrl,
  redisUrl,
  master: loadMasterKey(process.env.NCHE_MASTER_KEY),
  ceilingMultiplier: Number(process.env.PLAN_HARD_CEILING_MULTIPLIER || 5),
  keyId: process.env.NCHE_KEY_ID || "k1",
})

const app = await buildApp({
  store,
  master: loadMasterKey(process.env.NCHE_MASTER_KEY),
  keyId: process.env.NCHE_KEY_ID || 'k1',
  face: createFaceProvider(process.env),
  edgeSecret: process.env.EDGE_SHARED_SECRET || undefined,
  faceMonthlyCap: Number(process.env.FACE_MONTHLY_CAP || 1000),
  faceDailySiteCap: Number(process.env.FACE_DAILY_SITE_CAP || 200),
  faceThreshold: Number(process.env.FACE_MATCH_THRESHOLD || 0.3),
})

const subscriber = store.redis.duplicate()
await subscriber.psubscribe('config:changed:*')
subscriber.on('pmessage', (_pattern: string, channel: string) => {
  app.dropSite(channel.slice('config:changed:'.length))
})

const port = Number(process.env.PORT || process.env.API_PORT || 3100)
const host = process.env.API_HOST || '0.0.0.0'
await app.listen({ port, host })

const shutdown = async () => {
  await app.close()
  subscriber.disconnect()
  await store.close()
}
process.on('SIGTERM', () => { void shutdown() })
process.on('SIGINT', () => { void shutdown() })
