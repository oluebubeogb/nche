export interface Representation {
  embedding: number[]
  model: string
  detector: string
}

export type FaceErrorCode = 'spoof_detected' | 'no_face' | 'provider_unavailable' | 'provider_error' | 'budget_exceeded'

export class FaceError extends Error {
  code: FaceErrorCode
  constructor(code: FaceErrorCode) {
    super(code)
    this.code = code
  }
}

/** The face provider interface from the plan. deepface.dev now, a self-hosted DeepFace later. */
export interface FaceProvider {
  readonly name: string
  readonly model: string
  represent(imageBase64: string): Promise<Representation>
  capabilities(): Promise<{ antiSpoofing: boolean; models: string[] }>
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>

interface HttpProviderOptions {
  baseUrl: string
  apiKey?: string
  model?: string
  detector?: string
  fetch?: FetchLike
  /** Total time budget for one represent() including retries. */
  budgetMs?: number
  sleep?: (ms: number) => Promise<void>
}

class HttpFaceProvider implements FaceProvider {
  readonly name: string
  readonly model: string
  private detector: string
  private options: HttpProviderOptions
  private caps: { at: number; value: { antiSpoofing: boolean; models: string[] } } | null = null

  constructor(name: string, options: HttpProviderOptions) {
    this.name = name
    this.options = options
    this.model = options.model || 'Facenet512'
    this.detector = options.detector || 'retinaface'
  }

  private get fetcher(): FetchLike {
    return this.options.fetch ?? (globalThis.fetch as unknown as FetchLike)
  }

  async capabilities(): Promise<{ antiSpoofing: boolean; models: string[] }> {
    if (this.caps && Date.now() - this.caps.at < 3_600_000) return this.caps.value
    try {
      const response = await this.fetcher(`${this.base()}/capabilities`, { method: 'GET', headers: this.headers(), signal: AbortSignal.timeout(4000) })
      const text = await response.text()
      const value = parseCapabilities(text)
      this.caps = { at: Date.now(), value }
      return value
    } catch {
      return { antiSpoofing: false, models: [] }
    }
  }

  async represent(imageBase64: string): Promise<Representation> {
    const caps = await this.capabilities()
    const body = JSON.stringify({
      img: imageBase64.startsWith('data:') ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`,
      model_name: this.model,
      detector_backend: this.detector,
      enforce_detection: true,
      align: true,
      anti_spoofing: caps.antiSpoofing,
      max_faces: 1,
    })
    const budget = this.options.budgetMs ?? 9000
    const started = Date.now()
    const sleep = this.options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
    let attempt = 0
    while (true) {
      const left = budget - (Date.now() - started)
      if (left <= 200) throw new FaceError('budget_exceeded')
      let status = 0
      let text = ''
      let retryAfter: string | null = null
      try {
        const response = await this.fetcher(`${this.base()}/represent`, {
          method: 'POST',
          headers: { ...this.headers(), 'content-type': 'application/json' },
          body,
          signal: AbortSignal.timeout(Math.max(200, left)),
        })
        status = response.status
        retryAfter = response.headers.get('retry-after')
        text = await response.text()
      } catch {
        status = 0
      }
      if (status === 200) {
        const parsed = safeJson(text) as { results?: Array<{ embedding?: number[] }>; embedding?: number[] } | null
        const embedding = parsed?.results?.[0]?.embedding ?? parsed?.embedding
        if (!Array.isArray(embedding) || embedding.length < 64) throw new FaceError('no_face')
        return { embedding: embedding.map(Number), model: this.model, detector: this.detector }
      }
      if (status === 422 && /spoof/i.test(text)) throw new FaceError('spoof_detected')
      if (status === 400 || status === 422) throw new FaceError('no_face')
      if (status === 429 || status === 503 || status === 0 || status >= 500) {
        attempt += 1
        const wait = Math.min(2000, retryAfter ? Number(retryAfter) * 1000 || 500 : 250 * 2 ** attempt)
        if (Date.now() - started + wait >= budget || attempt > 4) throw new FaceError('provider_unavailable')
        await sleep(wait)
        continue
      }
      throw new FaceError('provider_error')
    }
  }

  private base(): string {
    return this.options.baseUrl.replace(/\/$/, '')
  }

  private headers(): Record<string, string> {
    return this.options.apiKey ? { 'x-api-key': this.options.apiKey } : {}
  }
}

export function parseCapabilities(text: string): { antiSpoofing: boolean; models: string[] } {
  const parsed = safeJson(text)
  if (!parsed || typeof parsed !== 'object') return { antiSpoofing: false, models: [] }
  const flat = JSON.stringify(parsed)
  const antiSpoofing = /"anti_?spoofing"\s*:\s*(true|\{)/i.test(flat) || /"anti_?spoofing"(?!\s*:)/i.test(flat)
  const models = new Set<string>()
  const walk = (value: unknown, key = '') => {
    if (Array.isArray(value)) value.forEach((entry) => walk(entry, key))
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k)
    else if (typeof value === 'string' && /model/i.test(key)) models.add(value)
  }
  walk(parsed)
  return { antiSpoofing, models: [...models] }
}

export function createFaceProvider(env: Record<string, string | undefined>, fetcher?: FetchLike): FaceProvider | null {
  const kind = env.FACE_PROVIDER || 'deepface_dev'
  if (kind === 'self_hosted') {
    if (!env.FACE_SELF_HOSTED_URL) return null
    return new HttpFaceProvider('self_hosted', { baseUrl: env.FACE_SELF_HOSTED_URL, model: env.FACE_MODEL, detector: env.FACE_DETECTOR, fetch: fetcher })
  }
  if (!env.DEEPFACE_API_KEY) return null
  return new HttpFaceProvider('deepface_dev', {
    baseUrl: env.DEEPFACE_BASE_URL || 'https://api.deepface.dev',
    apiKey: env.DEEPFACE_API_KEY,
    model: env.FACE_MODEL,
    detector: env.FACE_DETECTOR,
    fetch: fetcher,
  })
}

export function cosineDistance(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 2
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (na === 0 || nb === 0) return 2
  return 1 - dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/** Compares locally so a check costs one provider call, not one per enrolled template. */
export function bestMatch(embedding: number[], templates: Array<{ subjectId: string; model: string; embedding: number[] }>, model: string, threshold: number): { subjectId: string; distance: number } | null {
  let best: { subjectId: string; distance: number } | null = null
  for (const template of templates) {
    if (template.model !== model) continue
    const distance = cosineDistance(embedding, template.embedding)
    if (!best || distance < best.distance) best = { subjectId: template.subjectId, distance }
  }
  return best && best.distance <= threshold ? best : null
}

export const FRAME_SIZE = 48

/**
 * Nche's own liveness layer on top of the provider's anti-spoofing flag.
 * The browser sends a few tiny grayscale frames taken while the visitor follows a random prompt.
 * A still photo held to the camera barely changes between frames; a swapped image changes completely.
 * This is a cheap heuristic, not proof of a live person. Real head-pose checks are a Phase 4 item.
 */
export function framesLookLive(frames: string[], opts: { minMotion?: number; maxMotion?: number } = {}): { ok: boolean; motion: number[] } {
  const minMotion = opts.minMotion ?? 2.5
  const maxMotion = opts.maxMotion ?? 70
  const decoded = frames.slice(0, 8).map((frame) => Buffer.from(frame, 'base64'))
  if (decoded.length < 3 || decoded.some((frame) => frame.length !== FRAME_SIZE * FRAME_SIZE)) return { ok: false, motion: [] }
  const motion: number[] = []
  for (let i = 1; i < decoded.length; i++) {
    let sum = 0
    for (let p = 0; p < decoded[i].length; p++) sum += Math.abs(decoded[i][p] - decoded[i - 1][p])
    motion.push(sum / decoded[i].length)
  }
  const total = motion.reduce((a, b) => a + b, 0)
  const ok = total >= minMotion && motion.every((value) => value <= maxMotion)
  return { ok, motion }
}

export const FACE_PROMPTS = ['turn_left', 'turn_right', 'look_up', 'blink', 'smile'] as const

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
