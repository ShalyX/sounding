import { syncWatchRules } from '../_lib/pushEvaluator.js'
import {
  getClientRateKey,
  jsonError,
  jsonResponse,
  methodNotAllowed,
  readBoundedJsonBody,
  resolvePushInfrastructure,
  type PushHandlerOptions,
} from '../_lib/pushHttp.js'
import {
  extractBrowserToken,
  sha256Hex,
  timingSafeEqualSecret,
  validatePushEndpoint,
  validatePushSubscription,
  validateWatchRules,
} from '../_lib/pushValidation.js'

const RATE_LIMIT_WINDOW_SEC = 60
const SUBSCRIBE_LIMIT_PER_MIN = 20
const SYNC_LIMIT_PER_MIN = 40
const STATUS_LIMIT_PER_MIN = 60

export default { fetch: (request: Request) => handlePushSubscriptionRequest(request) }

export async function handlePushSubscriptionRequest(
  request: Request,
  options: PushHandlerOptions = {},
): Promise<Response> {
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST' && method !== 'PUT' && method !== 'DELETE') {
    return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE'])
  }

  const infra = resolvePushInfrastructure(options)
  if (!infra.available || !infra.store || !infra.vapid) {
    return jsonError(
      503,
      infra.reason ?? 'Background push alerts are unavailable on this server.',
      'push_unavailable',
    )
  }

  const token = extractBrowserToken(request)
  if (!token) {
    return jsonError(401, 'Valid per-browser authorization token required.', 'unauthorized')
  }
  const tokenHash = sha256Hex(`token:${token}`)
  const ipKey = getClientRateKey(request)
  const nowIso = (options.now?.() ?? new Date()).toISOString()

  if (method === 'GET') {
    const rl = await infra.store.checkRateLimit(`status:${ipKey}`, STATUS_LIMIT_PER_MIN, RATE_LIMIT_WINDOW_SEC)
    if (!rl.allowed) {
      return jsonError(429, 'Too many status checks. Wait briefly.', 'rate_limited', {
        'retry-after': String(rl.retryAfterSec),
      })
    }
    const rawEndpoint = request.headers.get('x-sounding-push-endpoint') ?? ''
    const endpointCheck = validatePushEndpoint(rawEndpoint, options.endpointOptions)
    if (!endpointCheck.ok) {
      return jsonError(400, endpointCheck.error, 'invalid_endpoint')
    }
    const subId = sha256Hex(`sub:${endpointCheck.normalized}`)
    const existing = await infra.store.getSubscription(subId)
    if (!existing) {
      return jsonResponse(404, { registered: false })
    }
    if (!timingSafeEqualSecret(existing.tokenHash, tokenHash)) {
      return jsonError(403, 'Browser token does not match this subscription.', 'forbidden')
    }
    return jsonResponse(200, {
      registered: true,
      watchCount: existing.rules.length,
      updatedAt: existing.updatedAt,
    })
  }

  const parsedBody = await readBoundedJsonBody(request)
  if (!parsedBody.ok) {
    return jsonError(parsedBody.status, parsedBody.error, parsedBody.code)
  }
  const body = parsedBody.data

  if (method === 'POST') {
    const rl = await infra.store.checkRateLimit(`sub:${ipKey}`, SUBSCRIBE_LIMIT_PER_MIN, RATE_LIMIT_WINDOW_SEC)
    if (!rl.allowed) {
      return jsonError(429, 'Too many subscription requests. Wait briefly.', 'rate_limited', {
        'retry-after': String(rl.retryAfterSec),
      })
    }
    const subCheck = validatePushSubscription(body.subscription, options.endpointOptions)
    if (!subCheck.ok) {
      return jsonError(400, subCheck.error, 'invalid_subscription')
    }
    const watchesCheck = validateWatchRules(body.watches ?? [])
    if (!watchesCheck.ok) {
      return jsonError(400, watchesCheck.error, watchesCheck.code)
    }

    const subId = sha256Hex(`sub:${subCheck.value.endpoint}`)
    const keysAuthHash = sha256Hex(`auth:${subCheck.value.keys.auth}`)
    const existing = await infra.store.getSubscription(subId)
    if (existing) {
      const tokenMatches = timingSafeEqualSecret(existing.tokenHash, tokenHash)
      const authMatches = timingSafeEqualSecret(existing.keysAuthHash, keysAuthHash)
      if (!tokenMatches && !authMatches) {
        return jsonError(403, 'Subscription belongs to a different browser token.', 'forbidden')
      }
    }

    const mergedRules = syncWatchRules(existing?.rules ?? [], watchesCheck.rules)
    const saved = await infra.store.putSubscription({
      subId,
      tokenHash,
      keysAuthHash,
      subscription: subCheck.value,
      rules: mergedRules,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    })
    if (!saved.ok) {
      return jsonError(503, 'Push subscription capacity reached.', 'capacity_reached')
    }
    return jsonResponse(200, {
      ok: true,
      subscribed: true,
      syncedCount: mergedRules.length,
    })
  }

  const endpointCheck = validatePushEndpoint(body.endpoint, options.endpointOptions)
  if (!endpointCheck.ok) {
    return jsonError(400, endpointCheck.error, 'invalid_endpoint')
  }
  const subId = sha256Hex(`sub:${endpointCheck.normalized}`)

  const rl = await infra.store.checkRateLimit(`sync:${subId.slice(0, 16)}:${ipKey}`, SYNC_LIMIT_PER_MIN, RATE_LIMIT_WINDOW_SEC)
  if (!rl.allowed) {
    return jsonError(429, 'Too many watch sync requests. Wait briefly.', 'rate_limited', {
      'retry-after': String(rl.retryAfterSec),
    })
  }

  const existing = await infra.store.getSubscription(subId)
  if (!existing) {
    return jsonError(404, 'Push subscription is not registered.', 'subscription_not_found')
  }
  if (!timingSafeEqualSecret(existing.tokenHash, tokenHash)) {
    return jsonError(403, 'Browser token does not match this subscription.', 'forbidden')
  }

  if (method === 'DELETE') {
    await infra.store.deleteSubscription(subId)
    return jsonResponse(200, { ok: true, subscribed: false })
  }

  // PUT: sync watch edits, deletes, and baseline resets
  const watchesCheck = validateWatchRules(body.watches)
  if (!watchesCheck.ok) {
    return jsonError(400, watchesCheck.error, watchesCheck.code)
  }
  const nextRules = syncWatchRules(existing.rules, watchesCheck.rules)
  await infra.store.putSubscription({
    ...existing,
    rules: nextRules,
    updatedAt: nowIso,
  })
  return jsonResponse(200, {
    ok: true,
    syncedCount: nextRules.length,
  })
}

export async function GET(request: Request): Promise<Response> {
  return handlePushSubscriptionRequest(request)
}

export async function POST(request: Request): Promise<Response> {
  return handlePushSubscriptionRequest(request)
}

export async function PUT(request: Request): Promise<Response> {
  return handlePushSubscriptionRequest(request)
}

export async function DELETE(request: Request): Promise<Response> {
  return handlePushSubscriptionRequest(request)
}

export function ALL(): Response {
  return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE'])
}
