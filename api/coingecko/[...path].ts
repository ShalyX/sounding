const COINGECKO_PUBLIC_API_BASE = 'https://api.coingecko.com/api/v3'
const COINGECKO_PRO_API_BASE = 'https://pro-api.coingecko.com/api/v3'
const PROXY_PREFIX = '/api/coingecko/'
const MAX_BODY_BYTES = 2 * 1024 * 1024 // 2 MiB cap on proxied upstream responses
const UPSTREAM_TIMEOUT_MS = 15_000
const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const COINGECKO_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/
const MAX_BATCH_MINTS = 20

export interface ProxyHandlerOptions {
  fetchImpl?: typeof fetch
  env?: Record<string, string | undefined>
}

function jsonError(status: number, error: string, code: string): Response {
  return new Response(JSON.stringify({ error, code }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function extractSubpath(url: URL): string | null {
  const rawPath = url.pathname.startsWith(PROXY_PREFIX)
    ? url.pathname.slice(PROXY_PREFIX.length)
    : ''
  const normalized = rawPath.replace(/^\/+|\/+$/g, '')
  if (!normalized || normalized.length > 512) return null
  if (normalized.includes('..') || normalized.includes('\\') || normalized.includes('://')) {
    return null
  }
  return normalized
}

function createCappedStream(
  upstreamBody: ReadableStream<Uint8Array>,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  let totalBytes = 0
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      totalBytes += chunk.byteLength
      if (totalBytes > maxBytes) {
        controller.error(new Error('Upstream response exceeded maximum size cap'))
        return
      }
      controller.enqueue(chunk)
    },
  })
  return upstreamBody.pipeThrough(limiter)
}

type AllowedUpstream =
  | { ok: true; upstreamPath: string; searchParams: URLSearchParams }
  | { ok: false; status: number; error: string; code: string }

const CONTRACT_BOOLEAN_FLAGS = new Set([
  'localization',
  'tickers',
  'market_data',
  'community_data',
  'developer_data',
  'sparkline',
])

function validateBooleanParams(
  input: URLSearchParams,
  allowedKeys: Set<string>,
): URLSearchParams | null {
  const out = new URLSearchParams()
  for (const [key, value] of input.entries()) {
    if (!allowedKeys.has(key)) return null
    if (value !== 'true' && value !== 'false') return null
    out.set(key, value)
  }
  return out
}

function resolveAllowedRequest(subpath: string, inputParams: URLSearchParams): AllowedUpstream {
  const evidence = /^onchain\/networks\/solana\/tokens\/([1-9A-HJ-NP-Za-km-z]{32,44})\/(pools|top_holders)$/.exec(subpath)
  if (evidence) {
    const holders = evidence[2] === 'top_holders'
    const params = [...inputParams.entries()]
    if (params.length && (!holders || params.length !== 1 || params[0]?.[0] !== 'holders' || !['10', '40'].includes(params[0]?.[1] ?? ''))) {
      return { ok: false, status: 400, error: 'Only the first page and ten holders are supported.', code: 'invalid_query' }
    }
    return { ok: true, upstreamPath: subpath, searchParams: new URLSearchParams(holders ? { holders: '40' } : {}) }
  }

  const tokenInfo = /^onchain\/networks\/solana\/tokens\/([^/]+)\/info$/.exec(subpath)
  if (tokenInfo) {
    const mint = tokenInfo[1] ?? ''
    if (!SOLANA_MINT_RE.test(mint)) {
      return { ok: false, status: 400, error: 'Invalid Solana mint address.', code: 'invalid_mint' }
    }
    for (const _ of inputParams.keys()) {
      return { ok: false, status: 400, error: 'Query parameters are not allowed on token info.', code: 'invalid_query' }
    }
    return { ok: true, upstreamPath: `onchain/networks/solana/tokens/${mint}/info`, searchParams: new URLSearchParams() }
  }

  const ohlcvDay = /^onchain\/networks\/solana\/tokens\/([^/]+)\/ohlcv\/day$/.exec(subpath)
  if (ohlcvDay) {
    const mint = ohlcvDay[1] ?? ''
    if (!SOLANA_MINT_RE.test(mint)) {
      return { ok: false, status: 400, error: 'Invalid Solana mint address.', code: 'invalid_mint' }
    }
    const seen = new Set<string>()
    for (const [key, value] of inputParams.entries()) {
      if (seen.has(key)) {
        return { ok: false, status: 400, error: `Duplicate query parameter: ${key}.`, code: 'invalid_query' }
      }
      seen.add(key)
      const valid =
        (key === 'aggregate' && value === '1') ||
        (key === 'limit' && value === '7') ||
        (key === 'currency' && value === 'usd')
      if (!valid) {
        return {
          ok: false,
          status: 400,
          error: 'Only 7-day daily USD OHLCV (aggregate=1, limit=7, currency=usd) is supported.',
          code: 'invalid_query',
        }
      }
    }
    return {
      ok: true,
      upstreamPath: `onchain/networks/solana/tokens/${mint}/ohlcv/day`,
      searchParams: new URLSearchParams({ aggregate: '1', limit: '7', currency: 'usd' }),
    }
  }

  if (subpath === 'ping') {
    for (const _ of inputParams.keys()) {
      return { ok: false, status: 400, error: 'Query parameters are not allowed on /ping.', code: 'invalid_query' }
    }
    return { ok: true, upstreamPath: 'ping', searchParams: new URLSearchParams() }
  }

  if (subpath.startsWith('coins/solana/contract/')) {
    const mint = subpath.slice('coins/solana/contract/'.length)
    if (!SOLANA_MINT_RE.test(mint)) {
      return { ok: false, status: 400, error: 'Invalid Solana mint address.', code: 'invalid_mint' }
    }
    const sanitized = validateBooleanParams(inputParams, CONTRACT_BOOLEAN_FLAGS)
    if (!sanitized) {
      return { ok: false, status: 400, error: 'Unsupported query parameter on contract lookup.', code: 'invalid_query' }
    }
    return { ok: true, upstreamPath: `coins/solana/contract/${mint}`, searchParams: sanitized }
  }

  if (subpath === 'simple/token_price/solana') {
    const allowedKeys = new Set([
      'contract_addresses',
      'vs_currencies',
      'include_24hr_change',
      'include_last_updated_at',
    ])
    for (const key of inputParams.keys()) {
      if (!allowedKeys.has(key)) {
        return { ok: false, status: 400, error: `Unsupported query parameter: ${key}.`, code: 'invalid_query' }
      }
    }
    const rawMints = inputParams.get('contract_addresses') ?? ''
    const mints = rawMints
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    if (mints.length === 0 || mints.length > MAX_BATCH_MINTS || mints.some((m) => !SOLANA_MINT_RE.test(m))) {
      return { ok: false, status: 400, error: 'contract_addresses must contain 1 to 20 valid Solana mints.', code: 'invalid_query' }
    }
    const vs = inputParams.get('vs_currencies') ?? 'usd'
    if (vs !== 'usd') {
      return { ok: false, status: 400, error: 'Only vs_currencies=usd is supported in this slice.', code: 'invalid_query' }
    }
    const sanitized = new URLSearchParams()
    sanitized.set('contract_addresses', mints.join(','))
    sanitized.set('vs_currencies', 'usd')
    for (const flag of ['include_24hr_change', 'include_last_updated_at'] as const) {
      const value = inputParams.get(flag)
      if (value !== null) {
        if (value !== 'true' && value !== 'false') {
          return { ok: false, status: 400, error: `Invalid boolean flag for ${flag}.`, code: 'invalid_query' }
        }
        sanitized.set(flag, value)
      }
    }
    return { ok: true, upstreamPath: 'simple/token_price/solana', searchParams: sanitized }
  }

  if (subpath === 'simple/price') {
    const allowedKeys = new Set([
      'ids',
      'vs_currencies',
      'include_24hr_change',
      'include_last_updated_at',
    ])
    for (const key of inputParams.keys()) {
      if (!allowedKeys.has(key)) {
        return { ok: false, status: 400, error: `Unsupported query parameter: ${key}.`, code: 'invalid_query' }
      }
    }
    const rawIds = inputParams.get('ids') ?? ''
    const ids = rawIds
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    if (ids.length === 0 || ids.length > MAX_BATCH_MINTS || ids.some((id) => !COINGECKO_ID_RE.test(id))) {
      return { ok: false, status: 400, error: 'ids must contain 1 to 20 valid CoinGecko coin IDs.', code: 'invalid_query' }
    }
    const vs = inputParams.get('vs_currencies') ?? 'usd'
    if (vs !== 'usd') {
      return { ok: false, status: 400, error: 'Only vs_currencies=usd is supported in this slice.', code: 'invalid_query' }
    }
    const sanitized = new URLSearchParams()
    sanitized.set('ids', ids.join(','))
    sanitized.set('vs_currencies', 'usd')
    for (const flag of ['include_24hr_change', 'include_last_updated_at'] as const) {
      const value = inputParams.get(flag)
      if (value !== null) {
        if (value !== 'true' && value !== 'false') {
          return { ok: false, status: 400, error: `Invalid boolean flag for ${flag}.`, code: 'invalid_query' }
        }
        sanitized.set(flag, value)
      }
    }
    return { ok: true, upstreamPath: 'simple/price', searchParams: sanitized }
  }

  return {
    ok: false,
    status: 403,
    error: 'Endpoint not allowed in this Watchboard slice.',
    code: 'endpoint_not_allowed',
  }
}

export async function handleCoingeckoRequest(
  request: Request,
  options: ProxyHandlerOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const env = options.env ?? (typeof process !== 'undefined' ? process.env : {})
  const requestUrl = new URL(request.url)
  const subpath = extractSubpath(requestUrl)
  if (!subpath) {
    return jsonError(400, 'Invalid or missing Coingecko API path.', 'invalid_path')
  }

  const allowed = resolveAllowedRequest(subpath, requestUrl.searchParams)
  if (!allowed.ok) {
    return jsonError(allowed.status, allowed.error, allowed.code)
  }

  const proKey = env.COINGECKO_API_KEY?.trim()
  const demoKey = env.COINGECKO_DEMO_API_KEY?.trim()
  const headers = new Headers({
    accept: 'application/json',
  })

  let apiBase = COINGECKO_PUBLIC_API_BASE
  let dataSource: 'pro' | 'demo' | 'public' = 'public'
  if (proKey && proKey !== 'your_key_here') {
    apiBase = COINGECKO_PRO_API_BASE
    headers.set('x-cg-pro-api-key', proKey)
    dataSource = 'pro'
  } else if (demoKey && demoKey !== 'your_key_here') {
    headers.set('x-cg-demo-api-key', demoKey)
    dataSource = 'demo'
  }

  const upstreamUrl = new URL(`${apiBase}/${allowed.upstreamPath}`)
  const queryString = allowed.searchParams.toString()
  if (queryString) {
    upstreamUrl.search = `?${queryString}`
  }

  let upstream: Response
  try {
    upstream = await fetchImpl(upstreamUrl.toString(), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
  } catch {
    return jsonError(502, 'Upstream Coingecko request failed or timed out.', 'upstream_unreachable')
  }

  const contentLengthHeader = upstream.headers.get('content-length')
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader)
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_BODY_BYTES) {
      await upstream.body?.cancel()
      return jsonError(502, 'Upstream response exceeded maximum size cap.', 'response_too_large')
    }
  }

  const isLiveQuote =
    allowed.upstreamPath === 'simple/token_price/solana' ||
    allowed.upstreamPath === 'simple/price' ||
    allowed.upstreamPath === 'ping'
  const responseHeaders = new Headers({
    'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
    'cache-control':
      !upstream.ok || isLiveQuote ? 'no-store' : 'public, s-maxage=30, stale-while-revalidate=60',
    'x-sounding-data-source': dataSource,
  })
  const retryAfter = upstream.headers.get('retry-after')
  if (retryAfter) {
    responseHeaders.set('retry-after', retryAfter)
  }

  if (!upstream.body) {
    return new Response(null, {
      status: upstream.status,
      headers: responseHeaders,
    })
  }

  const cappedStream = createCappedStream(upstream.body, MAX_BODY_BYTES)
  return new Response(cappedStream, {
    status: upstream.status,
    headers: responseHeaders,
  })
}

export async function GET(request: Request): Promise<Response> {
  return handleCoingeckoRequest(request)
}

export function ALL(): Response {
  return new Response(JSON.stringify({ error: 'Method not allowed. Use GET.', code: 'method_not_allowed' }), {
    status: 405,
    headers: {
      allow: 'GET',
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}
