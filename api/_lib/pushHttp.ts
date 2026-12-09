import { resolvePushStore, type PushStore } from './pushStore.ts'
import { MAX_PUSH_BODY_BYTES, sha256Hex, type EndpointValidationOptions } from './pushValidation.ts'
import { parseVapidConfig, type VapidConfig } from './webPush.ts'

export interface PushHandlerOptions {
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
  store?: PushStore
  localStorePath?: string
  endpointOptions?: EndpointValidationOptions
  now?: () => Date
  maxUpstreamAgeMs?: number
  skipCronLock?: boolean
}

export function jsonResponse(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  for (const [k, v] of Object.entries(extraHeaders)) {
    headers.set(k, v)
  }
  return new Response(JSON.stringify(body), { status, headers })
}

export function jsonError(
  status: number,
  error: string,
  code: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return jsonResponse(status, { error, code }, extraHeaders)
}

export function methodNotAllowed(allowed: readonly string[]): Response {
  return jsonError(405, `Method not allowed. Use ${allowed.join(', ')}.`, 'method_not_allowed', {
    allow: allowed.join(', '),
  })
}

export function resolvePushInfrastructure(options: PushHandlerOptions = {}): {
  env: Record<string, string | undefined>
  vapid: VapidConfig | null
  store: PushStore | null
  available: boolean
  reason: string | null
} {
  const env = options.env ?? (typeof process !== 'undefined' ? process.env : {})
  const vapid = parseVapidConfig(env)
  const store =
    options.store ??
    resolvePushStore(env, {
      localStorePath: options.localStorePath,
      fetchImpl: options.fetchImpl,
    })

  if (!vapid && !store) {
    return {
      env,
      vapid: null,
      store: null,
      available: false,
      reason: 'Background push alerts are not configured on this server (missing VAPID keys and persistent store).',
    }
  }
  if (!vapid) {
    return {
      env,
      vapid: null,
      store,
      available: false,
      reason: 'Background push alerts are unavailable (VAPID keys are not configured).',
    }
  }
  if (!store) {
    return {
      env,
      vapid,
      store: null,
      available: false,
      reason: 'Background push alerts are unavailable (persistent subscription store is not configured).',
    }
  }

  return { env, vapid, store, available: true, reason: null }
}

export function getClientRateKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const realIp = request.headers.get('x-real-ip')?.trim()
  const raw = forwarded || realIp || 'local'
  return sha256Hex(`ip:${raw}`).slice(0, 24)
}

export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number = MAX_PUSH_BODY_BYTES,
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; code: string; error: string }
> {
  const contentLengthHeader = request.headers.get('content-length')
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader)
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, code: 'payload_too_large', error: 'Request body exceeds size limit.' }
    }
  }

  if (!request.body) {
    return { ok: false, status: 400, code: 'empty_body', error: 'JSON request body is required.' }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel()
          return { ok: false, status: 413, code: 'payload_too_large', error: 'Request body exceeds size limit.' }
        }
        chunks.push(value)
      }
    }
  } catch {
    return { ok: false, status: 400, code: 'unreadable_body', error: 'Could not read request body.' }
  }

  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)))
  let parsed: unknown
  try {
    parsed = JSON.parse(merged.toString('utf8'))
  } catch {
    return { ok: false, status: 400, code: 'invalid_json', error: 'Malformed JSON body.' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, code: 'invalid_json', error: 'JSON body must be an object.' }
  }
  return { ok: true, data: parsed as Record<string, unknown> }
}
