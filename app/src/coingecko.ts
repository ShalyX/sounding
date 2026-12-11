export type CoingeckoErrorKind =
  | 'proxy_unreachable'
  | 'not_available'
  | 'rate_limited'
  | 'http_error'
  | 'invalid_response'

export interface CoingeckoProxyErrorDetails {
  kind: CoingeckoErrorKind
  endpoint: string
  userMessage: string
  status?: number
  cause?: unknown
}

export class CoingeckoProxyError extends Error {
  readonly kind: CoingeckoErrorKind
  readonly endpoint: string
  readonly userMessage: string
  readonly status?: number

  constructor(details: CoingeckoProxyErrorDetails) {
    super(details.userMessage, details.cause ? { cause: details.cause } : undefined)
    this.name = 'CoingeckoProxyError'
    this.kind = details.kind
    this.endpoint = details.endpoint
    this.userMessage = details.userMessage
    this.status = details.status
  }
}

export interface CoingeckoSearchCoin {
  id: string
  name: string
  symbol: string
  market_cap_rank?: number | null
  thumb?: string
}

export interface CoingeckoSearchResponse {
  coins: CoingeckoSearchCoin[]
}

export type CoingeckoDataSource = 'pro' | 'demo' | 'public' | 'unknown'

export interface ResolvedSolanaMint {
  mint: string
  coinId: string
  symbol: string
  name: string
  priceUsd: number | null
  change24hPct: number | null
  updatedAt: string | null
  dataSource: CoingeckoDataSource
  sourceUrl: string
}

export interface SolanaTokenPriceQuote {
  priceUsd: number | null
  change24hPct: number | null
  updatedAt: string | null
}

export interface SolanaBatchPricesResult {
  quotes: Record<string, SolanaTokenPriceQuote>
  dataSource: CoingeckoDataSource
}

export interface CoingeckoClientOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

const DEFAULT_PROXY_BASE = '/api/coingecko'
const DEFAULT_TIMEOUT_MS = 12_000

export function getProxyBase(): string {
  const configured = import.meta.env?.VITE_PROXY_BASE
  const raw = typeof configured === 'string' && configured.trim() ? configured.trim() : DEFAULT_PROXY_BASE
  return raw.replace(/\/+$/, '')
}

function buildProxyUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | boolean | undefined>,
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const cleanPath = path.replace(/^\/+/, '')
  const params = new URLSearchParams()
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        params.set(key, String(value))
      }
    }
  }
  const search = params.toString()
  return search ? `${cleanBase}/${cleanPath}?${search}` : `${cleanBase}/${cleanPath}`
}

function classifyHttpError(status: number, endpoint: string, contentType: string): CoingeckoProxyError {
  if (status === 502 || status === 503 || status === 504) {
    return new CoingeckoProxyError({
      kind: 'proxy_unreachable',
      status,
      endpoint,
      userMessage: 'Proxy unreachable. Live Coingecko data is not available right now; no mock values are substituted.',
    })
  }
  if (status === 401 || status === 403 || status === 404) {
    return new CoingeckoProxyError({
      kind: 'not_available',
      status,
      endpoint,
      userMessage: 'Not available on this data plan or endpoint unreachable.',
    })
  }
  if (status === 429) {
    return new CoingeckoProxyError({
      kind: 'rate_limited',
      status,
      endpoint,
      userMessage: 'Coingecko API rate limit reached. Wait briefly and retry.',
    })
  }
  if (!contentType.includes('application/json')) {
    return new CoingeckoProxyError({
      kind: 'proxy_unreachable',
      status,
      endpoint,
      userMessage: 'Proxy unreachable (received non-JSON response). Start the local proxy or deploy on Vercel.',
    })
  }
  return new CoingeckoProxyError({
    kind: 'http_error',
    status,
    endpoint,
    userMessage: `Coingecko proxy returned HTTP ${status}.`,
  })
}

function parseDataSource(headerValue: string | null): CoingeckoDataSource {
  if (headerValue === 'pro' || headerValue === 'demo' || headerValue === 'public') {
    return headerValue
  }
  return 'unknown'
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function createCoingeckoClient(options: CoingeckoClientOptions = {}) {
  const baseUrl = options.baseUrl ?? getProxyBase()
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  async function requestWithMeta<T>(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
    signal?: AbortSignal,
  ): Promise<{ data: T; dataSource: CoingeckoDataSource }> {
    const url = buildProxyUrl(baseUrl, path, query)
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    const forwardAbort = () => controller.abort()
    if (signal) {
      if (signal.aborted) controller.abort()
      else signal.addEventListener('abort', forwardAbort, { once: true })
    }

    let response: Response
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller.signal,
      })
    } catch (error: unknown) {
      throw new CoingeckoProxyError({
        kind: 'proxy_unreachable',
        endpoint: url,
        userMessage: 'Not available — Coingecko proxy is unreachable. Start the proxy to load live mainnet data.',
        cause: error,
      })
    } finally {
      clearTimeout(timeoutId)
      signal?.removeEventListener('abort', forwardAbort)
    }

    const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
    if (!response.ok) {
      throw classifyHttpError(response.status, url, contentType)
    }

    if (!contentType.includes('application/json')) {
      throw new CoingeckoProxyError({
        kind: 'proxy_unreachable',
        status: response.status,
        endpoint: url,
        userMessage: 'Not available — proxy route returned HTML instead of JSON. Run via Vercel or configure the /api/coingecko proxy.',
      })
    }

    const dataSource = parseDataSource(response.headers.get('x-sounding-data-source'))
    try {
      const data = (await response.json()) as T
      return { data, dataSource }
    } catch (error: unknown) {
      throw new CoingeckoProxyError({
        kind: 'invalid_response',
        status: response.status,
        endpoint: url,
        userMessage: 'Coingecko proxy returned unreadable JSON.',
        cause: error,
      })
    }
  }

  async function request<T>(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
    signal?: AbortSignal,
  ): Promise<T> {
    const { data } = await requestWithMeta<T>(path, query, signal)
    return data
  }

  async function resolveSolanaMint(mint: string, signal?: AbortSignal): Promise<ResolvedSolanaMint> {
    const trimmed = mint.trim()
    const endpoint = `coins/solana/contract/${encodeURIComponent(trimmed)}`
    let data: Record<string, unknown>
    let dataSource: CoingeckoDataSource
    try {
      const res = await requestWithMeta<Record<string, unknown>>(
        endpoint,
        {
          localization: false,
          tickers: false,
          community_data: false,
          developer_data: false,
        },
        signal,
      )
      data = res.data
      dataSource = res.dataSource
    } catch (error: unknown) {
      if (error instanceof CoingeckoProxyError && error.status === 404) {
        throw new CoingeckoProxyError({
          kind: 'not_available',
          status: 404,
          endpoint: error.endpoint,
          userMessage: 'CoinGecko doesn’t have this mint indexed yet. Try again shortly.',
          cause: error,
        })
      }
      throw error
    }
    const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : null
    const symbol = typeof data.symbol === 'string' && data.symbol.trim() ? data.symbol.trim().toUpperCase() : null
    const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : null
    if (!id || !symbol || !name) {
      throw new CoingeckoProxyError({
        kind: 'invalid_response',
        endpoint: buildProxyUrl(baseUrl, endpoint),
        userMessage: 'Coingecko returned an incomplete token payload for this mint.',
      })
    }
    const marketData =
      data.market_data && typeof data.market_data === 'object'
        ? (data.market_data as Record<string, unknown>)
        : null
    const currentPrice =
      marketData?.current_price && typeof marketData.current_price === 'object'
        ? (marketData.current_price as Record<string, unknown>)
        : null
    const priceUsd = asFiniteNumber(currentPrice?.usd)
    const change24hPct = asFiniteNumber(marketData?.price_change_percentage_24h)
    const updatedAt = typeof data.last_updated === 'string' && data.last_updated ? data.last_updated : null

    return {
      mint: trimmed,
      coinId: id,
      symbol,
      name,
      priceUsd,
      change24hPct,
      updatedAt,
      dataSource,
      sourceUrl: `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`,
    }
  }

  async function fetchSolanaPrices(mints: string[], signal?: AbortSignal): Promise<SolanaBatchPricesResult> {
    const cleanMints = Array.from(new Set(mints.map((m) => m.trim()).filter(Boolean)))
    if (cleanMints.length === 0) {
      return { quotes: {}, dataSource: 'unknown' }
    }
    const { data, dataSource } = await requestWithMeta<Record<string, Record<string, unknown>>>(
      'simple/token_price/solana',
      {
        contract_addresses: cleanMints.join(','),
        vs_currencies: 'usd',
        include_24hr_change: true,
        include_last_updated_at: true,
      },
      signal,
    )
    const lowerEntries = new Map<string, Record<string, unknown>>()
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object') {
        lowerEntries.set(k.toLowerCase(), v)
      }
    }
    const quotes: Record<string, SolanaTokenPriceQuote> = {}
    for (const mint of cleanMints) {
      const entry =
        (data[mint] && typeof data[mint] === 'object' ? data[mint] : undefined) ??
        lowerEntries.get(mint.toLowerCase())
      if (!entry) {
        quotes[mint] = { priceUsd: null, change24hPct: null, updatedAt: null }
        continue
      }
      const rawUpdated = asFiniteNumber(entry.last_updated_at)
      quotes[mint] = {
        priceUsd: asFiniteNumber(entry.usd),
        change24hPct: asFiniteNumber(entry.usd_24h_change),
        updatedAt: rawUpdated !== null && rawUpdated > 0 ? new Date(rawUpdated * 1000).toISOString() : null,
      }
    }
    return { quotes, dataSource }
  }

  async function fetchCoinPrices(coinIds: string[], signal?: AbortSignal): Promise<SolanaBatchPricesResult> {
    const cleanIds = Array.from(new Set(coinIds.map((id) => id.trim()).filter(Boolean)))
    if (cleanIds.length === 0) {
      return { quotes: {}, dataSource: 'unknown' }
    }
    const { data, dataSource } = await requestWithMeta<Record<string, Record<string, unknown>>>(
      'simple/price',
      {
        ids: cleanIds.join(','),
        vs_currencies: 'usd',
        include_24hr_change: true,
        include_last_updated_at: true,
      },
      signal,
    )
    const quotes: Record<string, SolanaTokenPriceQuote> = {}
    for (const id of cleanIds) {
      const entry = data[id] && typeof data[id] === 'object' ? data[id] : undefined
      if (!entry) {
        quotes[id] = { priceUsd: null, change24hPct: null, updatedAt: null }
        continue
      }
      const rawUpdated = asFiniteNumber(entry.last_updated_at)
      quotes[id] = {
        priceUsd: asFiniteNumber(entry.usd),
        change24hPct: asFiniteNumber(entry.usd_24h_change),
        updatedAt: rawUpdated !== null && rawUpdated > 0 ? new Date(rawUpdated * 1000).toISOString() : null,
      }
    }
    return { quotes, dataSource }
  }

  return {
    request,
    ping: () => request<{ gecko_says: string }>('ping'),
    searchTokens: (query: string) => request<CoingeckoSearchResponse>('search', { query }),
    fetchSolanaToken: (mint: string) =>
      request<Record<string, unknown>>(`coins/solana/contract/${encodeURIComponent(mint)}`),
    fetchSolanaOnchainInfo: (mint: string) =>
      request<Record<string, unknown>>(`onchain/networks/solana/tokens/${encodeURIComponent(mint)}/info`),
    resolveSolanaMint,
    fetchSolanaPrices,
    fetchCoinPrices,
  }
}

export const coingeckoClient = createCoingeckoClient()
