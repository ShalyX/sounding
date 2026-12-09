import { CRON_COOLDOWN_SECONDS, runPushCronTick } from '../_lib/pushCron.js'
import { jsonError, jsonResponse, methodNotAllowed, resolvePushInfrastructure, type PushHandlerOptions } from '../_lib/pushHttp.js'
import { timingSafeEqualSecret } from '../_lib/pushValidation.js'

const MIN_CRON_SECRET_LENGTH = 16

export default { fetch: (request: Request) => handlePushCronRequest(request) }

export async function handlePushCronRequest(
  request: Request,
  options: PushHandlerOptions = {},
): Promise<Response> {
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST') {
    return methodNotAllowed(['GET', 'POST'])
  }

  const infra = resolvePushInfrastructure(options)
  const cronSecret = infra.env.CRON_SECRET?.trim() ?? ''
  if (!cronSecret || cronSecret.length < MIN_CRON_SECRET_LENGTH || cronSecret === 'your_cron_secret_here') {
    return jsonError(503, 'Scheduled push runner is not configured (CRON_SECRET missing).', 'cron_unconfigured')
  }

  const authHeader = request.headers.get('authorization') ?? ''
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : ''
  if (!bearerToken || !timingSafeEqualSecret(bearerToken, cronSecret)) {
    return jsonError(401, 'Unauthorized cron invocation.', 'unauthorized')
  }

  if (!infra.available || !infra.store || !infra.vapid) {
    return jsonError(
      503,
      infra.reason ?? 'Background push infrastructure is unavailable.',
      'push_unavailable',
    )
  }

  const report = await runPushCronTick({
    store: infra.store,
    vapid: infra.vapid,
    env: infra.env,
    fetchImpl: options.fetchImpl,
    endpointOptions: options.endpointOptions,
    now: options.now,
    maxUpstreamAgeMs: options.maxUpstreamAgeMs,
    skipLock: options.skipCronLock,
  })

  if (report.skippedDueToLock) {
    return jsonResponse(
      429,
      {
        error: 'Cron tick cooldown active. Try again shortly.',
        code: 'cron_cooldown',
        checkedAt: report.checkedAt,
      },
      { 'retry-after': String(CRON_COOLDOWN_SECONDS) },
    )
  }

  return jsonResponse(200, report)
}

export async function GET(request: Request): Promise<Response> {
  return handlePushCronRequest(request)
}

export async function POST(request: Request): Promise<Response> {
  return handlePushCronRequest(request)
}

export function ALL(): Response {
  return methodNotAllowed(['GET', 'POST'])
}
