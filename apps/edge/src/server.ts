import { createEdge } from './proxy.ts'

const apiUrl = process.env.NCHE_API_INTERNAL_URL || process.env.NCHE_API_BASE_URL
const edgeSecret = process.env.EDGE_SHARED_SECRET || ''
if (!apiUrl || edgeSecret.length < 24) {
  console.error('NCHE_API_INTERNAL_URL (or NCHE_API_BASE_URL) and EDGE_SHARED_SECRET (24+ chars) are required')
  process.exit(1)
}
const edge = createEdge({ apiUrl, edgeSecret, allowPrivateOrigins: process.env.EDGE_ALLOW_PRIVATE_ORIGINS === 'true' })
edge.server.listen(Number(process.env.EDGE_PORT || 8088), '0.0.0.0')
edge.internal.listen(Number(process.env.EDGE_INTERNAL_PORT || 8089), '0.0.0.0')
const stop = async () => { await edge.flushUsage(); edge.close(); process.exit(0) }
process.on('SIGTERM', () => { void stop() })
process.on('SIGINT', () => { void stop() })
console.log('edge listening')
