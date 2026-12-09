import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PushHandlerOptions } from '../api/_lib/pushHttp.ts'
import { MAX_PUSH_BODY_BYTES } from '../api/_lib/pushValidation.ts'
import { handlePushConfigRequest } from '../api/push/config.ts'
import { handlePushCronRequest } from '../api/push/cron.ts'
import { handlePushSubscriptionRequest } from '../api/push/subscription.ts'

type NextFunction = () => void

async function readNodeRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.byteLength
    if (total > maxBytes) {
      throw new Error('payload_too_large')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

function toWebHeaders(rawHeaders: IncomingMessage['headers']): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else if (typeof value === 'string') {
      headers.set(key, value)
    }
  }
  return headers
}

export function createPushMiddleware(options: PushHandlerOptions = {}) {
  return (req: IncomingMessage, res: ServerResponse, next: NextFunction): void => {
    const rawUrl = req.url ?? '/'
    const pathname = rawUrl.split('?')[0] ?? '/'
    if (
      pathname !== '/api/push/config' &&
      pathname !== '/api/push/subscription' &&
      pathname !== '/api/push/cron'
    ) {
      next()
      return
    }

    void (async () => {
      try {
        const method = (req.method ?? 'GET').toUpperCase()
        const host = req.headers.host ?? '127.0.0.1'
        const headers = toWebHeaders(req.headers)
        let bodyBytes: Buffer | undefined
        if (method !== 'GET' && method !== 'HEAD') {
          try {
            bodyBytes = await readNodeRequestBody(req, MAX_PUSH_BODY_BYTES + 1024)
          } catch {
            res.statusCode = 413
            res.setHeader('content-type', 'application/json; charset=utf-8')
            res.setHeader('cache-control', 'no-store')
            res.end(JSON.stringify({ error: 'Request body exceeds size limit.', code: 'payload_too_large' }))
            return
          }
        }

        const webRequest = new Request(`http://${host}${rawUrl}`, {
          method,
          headers,
          body: bodyBytes && bodyBytes.length > 0 ? new Uint8Array(bodyBytes) : undefined,
        })

        let webResponse: Response
        if (pathname === '/api/push/config') {
          webResponse = await handlePushConfigRequest(webRequest, options)
        } else if (pathname === '/api/push/subscription') {
          webResponse = await handlePushSubscriptionRequest(webRequest, options)
        } else {
          webResponse = await handlePushCronRequest(webRequest, options)
        }

        res.statusCode = webResponse.status
        webResponse.headers.forEach((value, key) => {
          res.setHeader(key, value)
        })
        const body = Buffer.from(await webResponse.arrayBuffer())
        res.end(body)
      } catch {
        if (!res.headersSent) {
          res.statusCode = 502
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.setHeader('cache-control', 'no-store')
        }
        res.end(JSON.stringify({ error: 'Local push middleware error.', code: 'push_adapter_error' }))
      }
    })()
  }
}
