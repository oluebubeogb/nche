import { signRequest } from '@nche/engine'
import type { Decision, RequestContext, Ruleset } from '@nche/engine'

export class PlanCeilingError extends Error {
  constructor() {
    super('plan_ceiling')
    this.name = 'PlanCeilingError'
  }
}

export interface TransportResponse {
  status: number
  body: string
  headers: Record<string, string>
}

export interface Transport {
  send(method: string, url: string, headers: Record<string, string>, body: string, timeoutMs: number): Promise<TransportResponse>
}

export class FetchTransport implements Transport {
  async send(method: string, url: string, headers: Record<string, string>, body: string, timeoutMs: number): Promise<TransportResponse> {
    const response = await fetch(url, {
      method,
      headers,
      body: method === 'GET' ? undefined : body,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    const out: Record<string, string> = {}
    response.headers.forEach((value, key) => {
      out[key.toLowerCase()] = value
    })
    return { status: response.status, body: text, headers: out }
  }
}

export class GuardClient {
  private transport: Transport
  private options: {
    baseUrl: string
    keyId: string
    secret: string
    timeoutMs?: number
    transport?: Transport
    now?: () => number
  }

  constructor(options: {
    baseUrl: string
    keyId: string
    secret: string
    timeoutMs?: number
    transport?: Transport
    now?: () => number
  }) {
    this.options = options
    this.transport = options.transport ?? new FetchTransport()
  }

  async ruleset(etag?: string): Promise<{ notModified: boolean; etag?: string; ruleset?: Ruleset }> {
    const headers = this.signedHeaders('GET', '/v1/ruleset', '')
    if (etag) headers['if-none-match'] = etag
    const response = await withTimeout(this.transport.send('GET', this.url('/v1/ruleset'), headers, '', 2000), 2000)
    if (response.status === 304) return { notModified: true, etag: response.headers.etag || etag }
    if (response.status >= 400) throw new Error(`ruleset_${response.status}`)
    return { notModified: false, etag: response.headers.etag, ruleset: JSON.parse(response.body) as Ruleset }
  }

  async decide(input: RequestContext): Promise<Decision> {
    const body = JSON.stringify(decideBody(input))
    const timeoutMs = this.options.timeoutMs ?? 300
    const response = await withTimeout(this.transport.send('POST', this.url('/v1/decide'), this.signedHeaders('POST', '/v1/decide', body), body, timeoutMs), timeoutMs)
    const parsed = safeJson(response.body)
    if (response.status === 402 || parsed?.error?.code === 'plan_ceiling') throw new PlanCeilingError()
    if (response.status >= 400 || !parsed?.decision) throw new Error(`decide_${response.status}`)
    return parsed as Decision
  }

  async events(events: unknown[]): Promise<void> {
    if (events.length === 0) return
    const body = JSON.stringify({ events })
    await this.transport.send('POST', this.url('/v1/events'), this.signedHeaders('POST', '/v1/events', body), body, 800)
  }

  async reportLogin(input: { ip: string; success: boolean; identifier_hash?: string }): Promise<void> {
    const body = JSON.stringify(input)
    await this.transport.send('POST', this.url('/v1/login/report'), this.signedHeaders('POST', '/v1/login/report', body), body, 800)
  }

  /** Signed JSON POST used by the same-origin gate handlers. Never throws on 4xx; returns the parsed body. */
  async call<T = Record<string, unknown>>(path: string, payload: unknown, timeoutMs = 6000): Promise<{ status: number; json: T | null; headers: Record<string, string> }> {
    const body = JSON.stringify(payload)
    const response = await withTimeout(this.transport.send('POST', this.url(path), this.signedHeaders('POST', path, body), body, timeoutMs), timeoutMs)
    return { status: response.status, json: safeJson(response.body) as T | null, headers: response.headers }
  }

  private signedHeaders(method: string, path: string, body: string): Record<string, string> {
    const timestamp = Math.floor((this.options.now ?? Date.now)() / 1000)
    return {
      'content-type': 'application/json',
      'x-key-id': this.options.keyId,
      'x-timestamp': String(timestamp),
      'x-signature': signRequest(this.options.secret, timestamp, method, path, body),
    }
  }

  private url(path: string): string {
    return `${this.options.baseUrl.replace(/\/$/, '')}${path}`
  }

}

function decideBody(input: RequestContext): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ip: input.ip,
    method: input.method,
    path: input.path.split('?')[0],
    headers: {
      'user-agent': input.headers['user-agent'] || input.headers['User-Agent'] || '',
      'accept-language': input.headers['accept-language'] || '',
      referer: input.headers.referer || '',
    },
  }
  if (input.device_token) body.device_token = input.device_token
  if (input.country) body.country = input.country
  if (input.login_identifier_hash) body.login_identifier_hash = input.login_identifier_hash
  if (input.trusted) body.trusted = true
  if (input.grants && input.grants.length) body.grants = input.grants.slice(0, 6).map((g) => ({ m: g.m, g: g.g, sc: g.sc }))
  return body
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then((value) => {
      clearTimeout(timer)
      resolve(value)
    }, (error: unknown) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

function safeJson(body: string): { decision?: string; error?: { code?: string } } | null {
  try {
    return JSON.parse(body) as { decision?: string; error?: { code?: string } }
  } catch {
    return null
  }
}
