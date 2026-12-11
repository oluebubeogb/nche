export { FetchTransport, GuardClient, PlanCeilingError } from './client.ts'
export type { Transport } from './client.ts'
export { createMiddleware, parseBody, reportLogin } from './middleware.ts'
export { GateKit, parseCookies } from './gatekit.ts'
export type { GateOptions, GateRequest, GateResponse } from './gatekit.ts'
export type { MiddlewareOptions, NodeRequest, NodeResponse } from './middleware.ts'
import { css } from '@nche/ui'
export { css }

export function mountAssets(app: { get: (path: string, handler: (req: unknown, res: { setHeader: (k: string, v: string) => void; send: (body: string) => void }) => void) => void }, prefix = process.env.UI_PREFIX || '_s'): void {
  const root = `/${prefix.replace(/^\/+|\/+$/g, '')}`
  app.get(`${root}/style.css`, (_req, res) => {
    res.setHeader('content-type', 'text/css; charset=utf-8')
    res.setHeader('cache-control', 'public, max-age=300')
    res.send(css('x'))
  })
}
