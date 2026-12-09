import { jsonResponse, methodNotAllowed, resolvePushInfrastructure, type PushHandlerOptions } from '../_lib/pushHttp.js'
import { MAX_WATCHES_PER_SUBSCRIPTION } from '../_lib/pushValidation.js'

export default { fetch: (request: Request) => handlePushConfigRequest(request) }

export async function handlePushConfigRequest(
  request: Request,
  options: PushHandlerOptions = {},
): Promise<Response> {
  if (request.method.toUpperCase() !== 'GET') {
    return methodNotAllowed(['GET'])
  }
  const infra = resolvePushInfrastructure(options)
  if (!infra.available || !infra.vapid || !infra.store) {
    return jsonResponse(200, {
      available: false,
      vapidPublicKey: null,
      maxWatches: MAX_WATCHES_PER_SUBSCRIPTION,
      reason: infra.reason ?? 'Background push alerts are unavailable.',
    })
  }
  return jsonResponse(200, {
    available: true,
    vapidPublicKey: infra.vapid.publicKey,
    maxWatches: MAX_WATCHES_PER_SUBSCRIPTION,
    storageMode: infra.store.mode,
  })
}

export async function GET(request: Request): Promise<Response> {
  return handlePushConfigRequest(request)
}

export function ALL(): Response {
  return methodNotAllowed(['GET'])
}
