import type { IncomingMessage, ServerResponse } from 'node:http'
import { ALL, handleCoingeckoRequest, type ProxyHandlerOptions } from '../api/coingecko/[...path].ts'

type NextFunction = () => void

export function createCoingeckoMiddleware(options: ProxyHandlerOptions = {}) {
  return (req: IncomingMessage, res: ServerResponse, next: NextFunction): void => {
    const rawUrl = req.url ?? '/'
    if (!rawUrl.startsWith('/api/coingecko/') && rawUrl !== '/api/coingecko') {
      next()
      return
    }

    void (async () => {
      try {
        const host = req.headers.host ?? '127.0.0.1'
        const webRequest = new Request(`http://${host}${rawUrl}`, {
          method: req.method ?? 'GET',
        })
        const webResponse =
          (req.method ?? 'GET').toUpperCase() === 'GET'
            ? await handleCoingeckoRequest(webRequest, options)
            : ALL()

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
        res.end(JSON.stringify({ error: 'Local proxy adapter error.', code: 'proxy_adapter_error' }))
      }
    })()
  }
}
