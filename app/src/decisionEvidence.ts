import { filterHolderConcentration } from '../../api/_lib/holderFilter'
import {
  CoingeckoProxyError,
  getProxyBase,
  type CoingeckoDataSource,
  type CoingeckoErrorKind,
} from './coingecko'
import { parsePools, type HolderEvidence, type PoolEvidence } from './evidence'
import { isValidSolanaMint } from './watchboardModel'

const DEFAULT_TIMEOUT_MS = 12_000

export type SecurityFlag = boolean | 'unknown'

export type EvidenceLegStatus =
  | 'ready'
  | 'empty'
  | 'not_found'
  | 'not_available'
  | 'rate_limited'
  | 'error'

export type EvidenceLegResult<T> =
  | {
      status: 'ready'
      data: T
      dataSource: CoingeckoDataSource
      endpoint: string
      checkedAt: string
    }
  | {
      status: 'empty'
      data: T
      dataSource: CoingeckoDataSource
      endpoint: string
      checkedAt: string
      message: string
    }
  | {
      status: 'not_found' | 'not_available' | 'rate_limited' | 'error'
      data: null
      dataSource: CoingeckoDataSource | null
      endpoint: string
      checkedAt: string
      httpStatus?: number
      errorKind?: CoingeckoErrorKind
      message?: string
      error?: string
      retryAfterSec?: number
    }

export interface GtScoreDetails {
  pool: number | null
  transaction: number | null
  creation: number | null
  info: number | null
  holders: number | null
}

export interface HolderDistribution {
  top10Pct: number | null
  next10Pct: number | null
  next20Pct: number | null
  restPct: number | null
  updatedAt: string | null
}

export interface TokenInfoEvidence {
  address: string
  name: string | null
  symbol: string | null
  decimals: number | null
  imageUrl: string | null
  coingeckoCoinId: string | null
  gtScore: number | null
  gtScoreDetails: GtScoreDetails | null
  gtVerified: boolean | null
  mintAuthority: SecurityFlag
  freezeAuthority: SecurityFlag
  isHoneypot: SecurityFlag
  isNsfw: boolean | null
  developerAddress: string | null
  developerHoldingPct: number | null
  holdersCount: number | null
  holdersDistribution: HolderDistribution | null
}

export interface MarketContractEvidence {
  mint: string
  coinId: string
  symbol: string
  name: string
  sourceUrl: string
  decimals: number | null
  priceUsd: number | null
  marketCapUsd: number | null
  fdvUsd: number | null
  circulatingSupply: number | null
  totalSupply: number | null
  volume24hUsd: number | null
  priceChange24hPct: number | null
  priceChange7dPct: number | null
  updatedAt: string | null
}

export interface OhlcvCandle {
  timestampSec: number
  timestampIso: string
  open: number
  high: number
  low: number
  close: number
  volumeUsd: number
}

export interface OhlcvTokenMeta {
  address: string | null
  name: string | null
  symbol: string | null
  coingeckoCoinId: string | null
}

export interface Ohlcv7dEvidence {
  candles: OhlcvCandle[]
  candleCount: number
  periodStartIso: string | null
  periodEndIso: string | null
  periodReturnPct: number | null
  highUsd: number | null
  lowUsd: number | null
  totalVolumeUsd: number | null
  latestCloseUsd: number | null
  base: OhlcvTokenMeta | null
  quote: OhlcvTokenMeta | null
}

export interface DecisionTokenIdentity {
  mint: string
  coinId: string | null
  symbol: string | null
  name: string | null
  decimals: number | null
  imageUrl: string | null
  sourceUrl: string | null
  marketCapUsd: number | null
  fdvUsd: number | null
}

export interface DecisionEvidenceLegs {
  tokenInfo: EvidenceLegResult<TokenInfoEvidence>
  market: EvidenceLegResult<MarketContractEvidence>
  ohlcv7d: EvidenceLegResult<Ohlcv7dEvidence>
  pools: EvidenceLegResult<PoolEvidence[]>
  topHolders: EvidenceLegResult<HolderEvidence>
}

export type DecisionLegKey = keyof DecisionEvidenceLegs

export interface DecisionEvidence {
  mint: string
  checkedAt: string
  identity: DecisionTokenIdentity
  legs: DecisionEvidenceLegs
}

export interface DecisionEvidenceReaderOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function asNonNegativeNumber(value: unknown): number | null {
  const n = asFiniteNumber(value)
  return n !== null && n >= 0 ? n : null
}

function asBooleanOrNull(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function asIsoString(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  return Number.isFinite(Date.parse(value)) ? value.trim() : null
}

export function parseSecurityFlag(
  value: unknown,
  options: { allowAddress?: boolean } = {},
): SecurityFlag {
  if (typeof value === 'boolean') return value
  if (typeof value !== 'string') return 'unknown'
  const normalized = value.trim().toLowerCase()
  if (!normalized || normalized === 'unknown') return 'unknown'
  if (normalized === 'no' || normalized === 'false' || normalized === 'none' || normalized === 'revoked' || normalized === 'disabled') {
    return false
  }
  if (normalized === 'yes' || normalized === 'true' || normalized === 'enabled') {
    return true
  }
  if (options.allowAddress && isValidSolanaMint(value.trim())) {
    return true
  }
  return 'unknown'
}

export function parseTokenInfo(payload: unknown): TokenInfoEvidence {
  const root = asObject(payload)
  const data = asObject(root?.data)
  const attrs = asObject(data?.attributes)
  if (!attrs || !Object.keys(attrs).length) {
    throw new Error('Invalid token info response.')
  }

  const address = asNonEmptyString(attrs.address)
  if (!address || !isValidSolanaMint(address)) {
    throw new Error('Invalid token address in token info response.')
  }

  const rawDetails = asObject(attrs.gt_score_details)
  const gtScoreDetails: GtScoreDetails | null = rawDetails
    ? {
        pool: asFiniteNumber(rawDetails.pool),
        transaction: asFiniteNumber(rawDetails.transaction),
        creation: asFiniteNumber(rawDetails.creation),
        info: asFiniteNumber(rawDetails.info),
        holders: asFiniteNumber(rawDetails.holders),
      }
    : null

  const rawHolders = asObject(attrs.holders)
  const rawDist = asObject(rawHolders?.distribution_percentage)
  const holdersDistribution: HolderDistribution | null = rawDist
    ? {
        top10Pct: asNonNegativeNumber(rawDist.top_10),
        next10Pct: asNonNegativeNumber(rawDist['11_20']),
        next20Pct: asNonNegativeNumber(rawDist['21_40']),
        restPct: asNonNegativeNumber(rawDist.rest),
        updatedAt: asIsoString(rawHolders?.last_updated),
      }
    : null

  const rawSymbol = asNonEmptyString(attrs.symbol)
  const rawDevAddress = asNonEmptyString(attrs.developer_address)

  return {
    address,
    name: asNonEmptyString(attrs.name),
    symbol: rawSymbol ? rawSymbol.toUpperCase() : null,
    decimals: asNonNegativeNumber(attrs.decimals),
    imageUrl: asNonEmptyString(attrs.image_url),
    coingeckoCoinId: asNonEmptyString(attrs.coingecko_coin_id),
    gtScore: asFiniteNumber(attrs.gt_score),
    gtScoreDetails,
    gtVerified: asBooleanOrNull(attrs.gt_verified),
    mintAuthority: parseSecurityFlag(attrs.mint_authority, { allowAddress: true }),
    freezeAuthority: parseSecurityFlag(attrs.freeze_authority, { allowAddress: true }),
    isHoneypot: parseSecurityFlag(attrs.is_honeypot),
    isNsfw: asBooleanOrNull(attrs.is_nsfw),
    developerAddress: rawDevAddress && isValidSolanaMint(rawDevAddress) ? rawDevAddress : null,
    developerHoldingPct: asNonNegativeNumber(attrs.developer_holding_percentage),
    holdersCount: asNonNegativeNumber(rawHolders?.count),
    holdersDistribution,
  }
}

export function parseMarketContract(mint: string, payload: unknown): MarketContractEvidence {
  const data = asObject(payload)
  const coinId = asNonEmptyString(data?.id)
  const rawSymbol = asNonEmptyString(data?.symbol)
  const name = asNonEmptyString(data?.name)
  if (!coinId || !rawSymbol || !name) {
    throw new Error('Incomplete token contract payload.')
  }

  const marketData = asObject(data?.market_data)
  const currentPrice = asObject(marketData?.current_price)
  const marketCapObj = asObject(marketData?.market_cap)
  const fdvObj = asObject(marketData?.fully_diluted_valuation)
  const totalVolumeObj = asObject(marketData?.total_volume)
  const detailPlatforms = asObject(data?.detail_platforms)
  const solanaPlatform = asObject(detailPlatforms?.solana)

  const circulatingSupply = asNonNegativeNumber(marketData?.circulating_supply)
  const rawMarketCap = asNonNegativeNumber(marketCapObj?.usd)
  const marketCapUsd =
    rawMarketCap !== null && (rawMarketCap > 0 || (circulatingSupply !== null && circulatingSupply > 0))
      ? rawMarketCap
      : null

  return {
    mint: mint.trim(),
    coinId,
    symbol: rawSymbol.toUpperCase(),
    name,
    sourceUrl: `https://www.coingecko.com/en/coins/${encodeURIComponent(coinId)}`,
    decimals: asNonNegativeNumber(solanaPlatform?.decimal_place),
    priceUsd: asNonNegativeNumber(currentPrice?.usd),
    marketCapUsd,
    fdvUsd: asNonNegativeNumber(fdvObj?.usd),
    circulatingSupply,
    totalSupply: asNonNegativeNumber(marketData?.total_supply),
    volume24hUsd: asNonNegativeNumber(totalVolumeObj?.usd),
    priceChange24hPct: asFiniteNumber(marketData?.price_change_percentage_24h),
    priceChange7dPct: asFiniteNumber(marketData?.price_change_percentage_7d),
    updatedAt: asIsoString(data?.last_updated),
  }
}

function parseOhlcvMetaToken(value: unknown): OhlcvTokenMeta | null {
  const obj = asObject(value)
  if (!obj) return null
  const address = asNonEmptyString(obj.address)
  return {
    address: address && isValidSolanaMint(address) ? address : null,
    name: asNonEmptyString(obj.name),
    symbol: asNonEmptyString(obj.symbol)?.toUpperCase() ?? null,
    coingeckoCoinId: asNonEmptyString(obj.coingecko_coin_id),
  }
}

export function parseOhlcv7d(payload: unknown): Ohlcv7dEvidence {
  const root = asObject(payload)
  const data = asObject(root?.data)
  const attrs = asObject(data?.attributes)
  const rawList = attrs?.ohlcv_list
  if (!Array.isArray(rawList)) {
    throw new Error('Invalid OHLCV response.')
  }

  const candles: OhlcvCandle[] = []
  for (const row of rawList) {
    if (!Array.isArray(row) || row.length < 6) {
      throw new Error('Invalid OHLCV candle entry.')
    }
    const timestampSec = asFiniteNumber(row[0])
    const open = asNonNegativeNumber(row[1])
    const high = asNonNegativeNumber(row[2])
    const low = asNonNegativeNumber(row[3])
    const close = asNonNegativeNumber(row[4])
    const volumeUsd = asNonNegativeNumber(row[5])
    if (
      timestampSec === null ||
      timestampSec <= 0 ||
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      volumeUsd === null
    ) {
      throw new Error('Invalid OHLCV candle values.')
    }
    candles.push({
      timestampSec,
      timestampIso: new Date(timestampSec * 1000).toISOString(),
      open,
      high,
      low,
      close,
      volumeUsd,
    })
  }

  candles.sort((a, b) => a.timestampSec - b.timestampSec)

  const meta = asObject(root?.meta)
  const base = parseOhlcvMetaToken(meta?.base)
  const quote = parseOhlcvMetaToken(meta?.quote)

  if (candles.length === 0) {
    return {
      candles: [],
      candleCount: 0,
      periodStartIso: null,
      periodEndIso: null,
      periodReturnPct: null,
      highUsd: null,
      lowUsd: null,
      totalVolumeUsd: null,
      latestCloseUsd: null,
      base,
      quote,
    }
  }

  const first = candles[0]!
  const last = candles[candles.length - 1]!
  let highUsd = first.high
  let lowUsd = first.low
  let totalVolumeUsd = 0
  for (const c of candles) {
    if (c.high > highUsd) highUsd = c.high
    if (c.low < lowUsd) lowUsd = c.low
    totalVolumeUsd += c.volumeUsd
  }
  const periodReturnPct = first.open > 0 ? ((last.close - first.open) / first.open) * 100 : null

  return {
    candles,
    candleCount: candles.length,
    periodStartIso: first.timestampIso,
    periodEndIso: last.timestampIso,
    periodReturnPct,
    highUsd,
    lowUsd,
    totalVolumeUsd,
    latestCloseUsd: last.close,
    base,
    quote,
  }
}

function buildUrl(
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

function parseDataSource(header: string | null): CoingeckoDataSource {
  if (header === 'pro' || header === 'demo' || header === 'public') return header
  return 'unknown'
}

function classifyFailure(
  error: unknown,
  endpoint: string,
  checkedAt: string,
): EvidenceLegResult<never> {
  if (error instanceof CoingeckoProxyError) {
    if (error.status === 404) {
      return {
        status: 'not_found',
        data: null,
        dataSource: 'unknown',
        endpoint,
        checkedAt,
        httpStatus: 404,
        errorKind: error.kind,
        message: error.userMessage,
      }
    }
    if (error.kind === 'not_available' || error.status === 401 || error.status === 403) {
      return {
        status: 'not_available',
        data: null,
        dataSource: 'unknown',
        endpoint,
        checkedAt,
        httpStatus: error.status,
        errorKind: error.kind,
        message: error.userMessage,
      }
    }
    if (error.kind === 'rate_limited' || error.status === 429) {
      return {
        status: 'rate_limited',
        data: null,
        dataSource: 'unknown',
        endpoint,
        checkedAt,
        httpStatus: 429,
        errorKind: error.kind,
        message: error.userMessage,
      }
    }
    return {
      status: 'error',
      data: null,
      dataSource: 'unknown',
      endpoint,
      checkedAt,
      httpStatus: error.status,
      errorKind: error.kind,
      message: error.userMessage,
    }
  }

  return {
    status: 'error',
    data: null,
    dataSource: 'unknown',
    endpoint,
    checkedAt,
    errorKind: 'invalid_response',
    message: error instanceof Error ? error.message : 'Unexpected CoinGecko evidence error.',
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function createDecisionEvidenceReader(options: DecisionEvidenceReaderOptions = {}) {
  const baseUrl = options.baseUrl ?? getProxyBase()
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  async function fetchLeg<T>(
    path: string,
    query: Record<string, string | number | boolean | undefined> | undefined,
    parse: (payload: unknown) => T,
    isEmpty: (data: T) => string | null,
    signal?: AbortSignal,
  ): Promise<EvidenceLegResult<T>> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    const endpoint = buildUrl(baseUrl, path, query)
    const controller = new AbortController()
    let timedOut = false
    const timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const forwardAbort = () => controller.abort()
    signal?.addEventListener('abort', forwardAbort, { once: true })

    try {
      let response: Response
      let dataSource: CoingeckoDataSource = 'unknown'
      try {
        response = await fetchImpl(endpoint, {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: controller.signal,
        })
      } catch (error: unknown) {
        if (signal?.aborted && !timedOut) {
          throw isAbortError(error) ? error : new DOMException('Aborted', 'AbortError')
        }
        return classifyFailure(
          new CoingeckoProxyError({
            kind: 'proxy_unreachable',
            endpoint,
            userMessage: 'Not available — Coingecko proxy is unreachable.',
            cause: error,
          }),
          endpoint,
          new Date().toISOString(),
        )
      }

      const checkedAt = new Date().toISOString()
      dataSource = parseDataSource(response.headers.get('x-sounding-data-source'))
      const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''

      if (!response.ok) {
        if (response.status === 404) {
          return {
            status: 'not_found',
            data: null,
            dataSource,
            endpoint,
            checkedAt,
            httpStatus: 404,
            errorKind: 'not_available',
            message: 'Not found on CoinGecko for this Solana mint.',
          }
        }
        if (response.status === 401 || response.status === 403) {
          return {
            status: 'not_available',
            data: null,
            dataSource,
            endpoint,
            checkedAt,
            httpStatus: response.status,
            errorKind: 'not_available',
            message: 'Not available on this CoinGecko API tier.',
          }
        }
        if (response.status === 429) {
          return {
            status: 'rate_limited',
            data: null,
            dataSource,
            endpoint,
            checkedAt,
            httpStatus: 429,
            errorKind: 'rate_limited',
            message: 'CoinGecko API rate limit reached.',
          }
        }
        if (response.status === 502 || response.status === 503 || response.status === 504 || !contentType.includes('application/json')) {
          return {
            status: 'error',
            data: null,
            dataSource,
            endpoint,
            checkedAt,
            httpStatus: response.status,
            errorKind: 'proxy_unreachable',
            message: 'CoinGecko proxy or upstream unavailable.',
          }
        }
        return {
          status: 'error',
          data: null,
          dataSource,
          endpoint,
          checkedAt,
          httpStatus: response.status,
          errorKind: 'http_error',
          message: `CoinGecko proxy returned HTTP ${response.status}.`,
        }
      }

      if (!contentType.includes('application/json')) {
        return {
          status: 'error',
          data: null,
          dataSource,
          endpoint,
          checkedAt,
          httpStatus: response.status,
          errorKind: 'proxy_unreachable',
          message: 'Proxy returned non-JSON response.',
        }
      }

      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        return {
          status: 'error',
          data: null,
          dataSource,
          endpoint,
          checkedAt,
          httpStatus: response.status,
          errorKind: 'invalid_response',
          message: 'CoinGecko proxy returned unreadable JSON.',
        }
      }

      try {
        const parsed = parse(payload)
        const emptyMessage = isEmpty(parsed)
        if (emptyMessage !== null) {
          return {
            status: 'empty',
            data: parsed,
            dataSource,
            endpoint,
            checkedAt,
            message: emptyMessage,
          }
        }
        return {
          status: 'ready',
          data: parsed,
          dataSource,
          endpoint,
          checkedAt,
        }
      } catch (error: unknown) {
        if (signal?.aborted && !timedOut) throw new DOMException('Aborted', 'AbortError')
        return {
          status: 'error',
          data: null,
          dataSource,
          endpoint,
          checkedAt,
          httpStatus: response.status,
          errorKind: 'invalid_response',
          message: error instanceof Error ? error.message : 'Invalid CoinGecko response payload.',
        }
      }
    } finally {
      clearTimeout(timeoutId)
      signal?.removeEventListener('abort', forwardAbort)
    }
  }

  async function readDecisionLeg<K extends DecisionLegKey>(
    mint: string,
    leg: K,
    signal?: AbortSignal,
  ): Promise<DecisionEvidenceLegs[K]> {
    const trimmed = mint.trim()
    if (!isValidSolanaMint(trimmed)) {
      throw new Error('Invalid Solana mint address.')
    }
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    const encodedMint = encodeURIComponent(trimmed)
    switch (leg) {
      case 'tokenInfo':
        return (await fetchLeg(
          `onchain/networks/solana/tokens/${encodedMint}/info`,
          undefined,
          parseTokenInfo,
          () => null,
          signal,
        )) as DecisionEvidenceLegs[K]
      case 'market':
        return (await fetchLeg(
          `coins/solana/contract/${encodedMint}`,
          {
            localization: false,
            tickers: false,
            market_data: true,
            community_data: false,
            developer_data: false,
          },
          (payload) => parseMarketContract(trimmed, payload),
          () => null,
          signal,
        )) as DecisionEvidenceLegs[K]
      case 'ohlcv7d':
        return (await fetchLeg(
          `onchain/networks/solana/tokens/${encodedMint}/ohlcv/day`,
          { aggregate: 1, limit: 7, currency: 'usd' },
          parseOhlcv7d,
          (data) => (data.candleCount === 0 ? 'No 7-day OHLCV candles returned.' : null),
          signal,
        )) as DecisionEvidenceLegs[K]
      case 'pools':
        return (await fetchLeg(
          `onchain/networks/solana/tokens/${encodedMint}/pools`,
          undefined,
          (payload) => parsePools(payload, Infinity),
          (data) => (data.length === 0 ? 'No pools returned for this mint.' : null),
          signal,
        )) as DecisionEvidenceLegs[K]
      case 'topHolders':
        return (await fetchLeg(
          `onchain/networks/solana/tokens/${encodedMint}/top_holders`,
          { holders: 40 },
          (payload): HolderEvidence => {
            const filtered = filterHolderConcentration(payload, [])
            return { count: filtered.sourceCount, share: filtered.rawTop10Pct, updatedAt: filtered.updatedAt, rankedPayload: payload }
          },
          (data) => (data.count === 0 ? 'No holder records returned for this mint.' : null),
          signal,
        )) as DecisionEvidenceLegs[K]
    }
  }

  async function readDecisionEvidence(mint: string, signal?: AbortSignal): Promise<DecisionEvidence> {
    const trimmed = mint.trim()
    if (!isValidSolanaMint(trimmed)) {
      throw new Error('Invalid Solana mint address.')
    }
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const [tokenInfo, market, ohlcv7d, pools, topHolders] = await Promise.all([
      readDecisionLeg(trimmed, 'tokenInfo', signal),
      readDecisionLeg(trimmed, 'market', signal),
      readDecisionLeg(trimmed, 'ohlcv7d', signal),
      readDecisionLeg(trimmed, 'pools', signal),
      readDecisionLeg(trimmed, 'topHolders', signal),
    ])

    return {
      mint: trimmed,
      checkedAt: new Date().toISOString(),
      identity: deriveDecisionIdentity(trimmed, tokenInfo, market),
      legs: {
        tokenInfo,
        market,
        ohlcv7d,
        pools,
        topHolders: applyHolderPoolFilter(topHolders, pools),
      },
    }
  }

  return { readDecisionEvidence, readDecisionLeg }
}

export function deriveDecisionIdentity(
  mint: string,
  tokenInfo: EvidenceLegResult<TokenInfoEvidence>,
  market: EvidenceLegResult<MarketContractEvidence>,
): DecisionTokenIdentity {
  const coinId = market.data?.coinId ?? tokenInfo.data?.coingeckoCoinId ?? null
  const symbol = market.data?.symbol ?? tokenInfo.data?.symbol ?? null
  const name = market.data?.name ?? tokenInfo.data?.name ?? null
  const decimals = market.data?.decimals ?? tokenInfo.data?.decimals ?? null
  const sourceUrl =
    market.data?.sourceUrl ??
    (coinId ? `https://www.coingecko.com/en/coins/${encodeURIComponent(coinId)}` : null)
  return {
    mint,
    coinId,
    symbol,
    name,
    decimals,
    imageUrl: tokenInfo.data?.imageUrl ?? null,
    sourceUrl,
    marketCapUsd: market.data?.marketCapUsd ?? null,
    fdvUsd: market.data?.fdvUsd ?? null,
  }
}

function applyHolderPoolFilter(holders: DecisionEvidenceLegs['topHolders'], pools: DecisionEvidenceLegs['pools']): DecisionEvidenceLegs['topHolders'] {
  if (holders.status !== 'ready' || holders.data.rankedPayload === undefined) return holders
  if (pools.status !== 'ready' && pools.status !== 'empty') {
    return { ...holders, data: { ...holders.data, filtered: undefined, count: 0, share: null } }
  }
  const filtered = filterHolderConcentration(holders.data.rankedPayload, (pools.data ?? []).flatMap(pool => pool.address ? [pool.address] : []))
  return { ...holders, data: { ...holders.data, filtered, count: filtered.eligibleCount, share: filtered.filteredTop10Pct } }
}

export function mergeDecisionEvidenceLeg<K extends DecisionLegKey>(
  current: DecisionEvidence,
  leg: K,
  result: DecisionEvidenceLegs[K],
): DecisionEvidence {
  const nextLegs: DecisionEvidenceLegs = {
    ...current.legs,
    [leg]: result,
  }
  if (leg === 'pools' || leg === 'topHolders') nextLegs.topHolders = applyHolderPoolFilter(nextLegs.topHolders, nextLegs.pools)
  return {
    ...current,
    checkedAt: result.checkedAt,
    identity: deriveDecisionIdentity(current.mint, nextLegs.tokenInfo, nextLegs.market),
    legs: nextLegs,
  }
}

const defaultReader = createDecisionEvidenceReader()

export function readDecisionEvidence(mint: string, signal?: AbortSignal): Promise<DecisionEvidence> {
  return defaultReader.readDecisionEvidence(mint, signal)
}

export function readDecisionLeg<K extends DecisionLegKey>(
  mint: string,
  leg: K,
  signal?: AbortSignal,
): Promise<DecisionEvidenceLegs[K]> {
  return defaultReader.readDecisionLeg(mint, leg, signal)
}
