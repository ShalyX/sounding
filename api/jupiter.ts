import {
  CANONICAL_SOLANA_USDC_MINT,
  isValidAtomicAmount,
  isValidSolanaMint,
  type SellQuoteEvidence,
} from './_lib/decisionPolicy.js'

export const JUPITER_SWAP_V2_ORDER_URL = 'https://api.jup.ag/swap/v2/order'
export const USDC_DECIMALS = 6
export const UPSTREAM_TIMEOUT_MS = 10_000
export const MAX_UPSTREAM_BODY_BYTES = 512 * 1024
export const MAX_SLIPPAGE_BPS = 10_000

export interface JupiterHandlerOptions {
  fetchImpl?: typeof fetch
  env?: Record<string, string | undefined>
  now?: () => Date
  timeoutMs?: number
  maxBodyBytes?: number
}

export type JupiterAuthMode = 'api_key' | 'keyless'

export interface JupiterQuoteSource {
  provider: 'jupiter'
  endpoint: typeof JUPITER_SWAP_V2_ORDER_URL
  authMode: JupiterAuthMode
  requestId: string | null
}

export interface JupiterSellQuoteSuccess {
  ok: true
  status: 'quoted'
  inputMint: string
  outputMint: typeof CANONICAL_SOLANA_USDC_MINT
  swapMode: 'ExactIn'
  requestedAmountAtomic: string
  output: {
    amountAtomic: string
    amountUsdc: number
    minimumAmountAtomic: string
    minimumAmountUsdc: number
    decimals: typeof USDC_DECIMALS
    unit: 'USDC'
    atomicUnit: 'micro-USDC'
  }
  slippageBps: number | null
  priceImpact: {
    valuePct: number | null
    adverseImpactPct: number | null
    unit: 'percent_points'
    rawPriceImpactPctRatio: string | null
    inUsdValue: number | null
    outUsdValue: number | null
  }
  router: string | null
  swapType: string | null
  feeBps: number | null
  feeMint: string | null
  routeSteps: number
  quoteOnly: true
  execution: {
    signingSupported: false
    executeSupported: false
    transactionReturned: false
  }
  source: JupiterQuoteSource
  fetchedAt: string
  upstreamTotalTimeMs: number | null
}

export interface JupiterSellQuoteError {
  ok: false
  status: 'invalid_request' | 'method_not_allowed' | 'no_route' | 'unavailable'
  code: string
  error: string
  inputMint: string | null
  outputMint: typeof CANONICAL_SOLANA_USDC_MINT
  requestedAmountAtomic: string | null
  retryAfterSec?: number
  quoteOnly: true
  execution: {
    signingSupported: false
    executeSupported: false
    transactionReturned: false
  }
  source: JupiterQuoteSource
  fetchedAt: string
}

function atomicUsdcToNumber(atomic: string): number {
  return Number(atomic) / 10 ** USDC_DECIMALS
}

function parseFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseRetryAfterSec(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined
  const trimmed = headerValue.trim()
  if (/^\d+$/.test(trimmed)) {
    const sec = Number(trimmed)
    return Number.isFinite(sec) && sec >= 0 ? sec : undefined
  }
  return undefined
}

function isNoRouteUpstreamMessage(message: string): boolean {
  const lower = message.toLowerCase()
  return (
    lower.includes('no route') ||
    lower.includes('could not find any route') ||
    lower.includes('routes found') ||
    lower.includes('token_not_tradable') ||
    lower.includes('not tradable') ||
    lower.includes('not a valid token mint')
  )
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; code: 'response_too_large' | 'invalid_upstream_response' }> {
  const contentLengthHeader = response.headers.get('content-length')
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader)
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel()
      return { ok: false, code: 'response_too_large' }
    }
  }
  if (!response.body) {
    return { ok: true, text: '' }
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        totalBytes += value.byteLength
        if (totalBytes > maxBytes) {
          await reader.cancel()
          return { ok: false, code: 'response_too_large' }
        }
        chunks.push(value)
      }
    }
  } catch {
    return { ok: false, code: 'invalid_upstream_response' }
  }
  const merged = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, text: new TextDecoder().decode(merged) }
}

function resolveJupiterApiKey(env: Record<string, string | undefined>): string | null {
  const raw = env.JUPITER_API_KEY?.trim()
  if (!raw || raw === 'your_key_here' || raw === 'your_jupiter_api_key_here') {
    return null
  }
  return raw
}

const ALLOWED_QUERY_KEYS = new Set(['inputMint', 'amount', 'slippageBps', 'outputMint', 'side'])
const FORBIDDEN_EXECUTION_KEYS = new Set([
  'taker',
  'receiver',
  'payer',
  'referralAccount',
  'referralFee',
  'execute',
  'transaction',
  'signedTransaction',
])
const SLIPPAGE_RE = /^(?:0|[1-9][0-9]{0,4})$/

function jsonResponse(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  for (const [k, v] of Object.entries(extraHeaders)) {
    headers.set(k, v)
  }
  return new Response(JSON.stringify(body), { status, headers })
}

function buildErrorPayload(
  status: JupiterSellQuoteError['status'],
  code: string,
  error: string,
  authMode: JupiterAuthMode,
  fetchedAt: string,
  opts: {
    inputMint?: string | null
    requestedAmountAtomic?: string | null
    requestId?: string | null
    retryAfterSec?: number
  } = {},
): JupiterSellQuoteError {
  const payload: JupiterSellQuoteError = {
    ok: false,
    status,
    code,
    error,
    inputMint: opts.inputMint ?? null,
    outputMint: CANONICAL_SOLANA_USDC_MINT,
    requestedAmountAtomic: opts.requestedAmountAtomic ?? null,
    quoteOnly: true,
    execution: {
      signingSupported: false,
      executeSupported: false,
      transactionReturned: false,
    },
    source: {
      provider: 'jupiter',
      endpoint: JUPITER_SWAP_V2_ORDER_URL,
      authMode,
      requestId: opts.requestId ?? null,
    },
    fetchedAt,
  }
  if (opts.retryAfterSec !== undefined) {
    payload.retryAfterSec = opts.retryAfterSec
  }
  return payload
}

export function toSellQuoteEvidence(quote: JupiterSellQuoteSuccess | JupiterSellQuoteError): SellQuoteEvidence {
  if (!quote.ok) {
    return {
      status: quote.status === 'no_route' ? 'no_route' : 'unavailable',
      inputMint: quote.inputMint,
      outputMint: quote.outputMint,
      requestedAmountAtomic: quote.requestedAmountAtomic,
      fetchedAt: quote.fetchedAt,
    }
  }
  return {
    status: 'quoted',
    inputMint: quote.inputMint,
    outputMint: quote.outputMint,
    requestedAmountAtomic: quote.requestedAmountAtomic,
    outAmountAtomic: quote.output.amountAtomic,
    minimumOutAmountAtomic: quote.output.minimumAmountAtomic,
    outUsdc: quote.output.amountUsdc,
    minimumOutUsdc: quote.output.minimumAmountUsdc,
    priceImpactPctPoints: quote.priceImpact.valuePct,
    inUsdValue: quote.priceImpact.inUsdValue,
    slippageBps: quote.slippageBps,
    fetchedAt: quote.fetchedAt,
  }
}

export async function handleJupiterRequest(
  request: Request,
  options: JupiterHandlerOptions = {},
): Promise<Response> {
  const fetchedAt = (options.now?.() ?? new Date()).toISOString()
  if (request.method.toUpperCase() !== 'GET') {
    return jsonResponse(
      405,
      buildErrorPayload('method_not_allowed', 'method_not_allowed', 'Method not allowed. Use GET.', 'keyless', fetchedAt),
      { allow: 'GET' },
    )
  }

  const url = new URL(request.url)
  for (const key of url.searchParams.keys()) {
    if (FORBIDDEN_EXECUTION_KEYS.has(key)) {
      return jsonResponse(
        400,
        buildErrorPayload(
          'invalid_request',
          'forbidden_execution_param',
          `Execution parameter "${key}" is forbidden on this quote-only endpoint.`,
          'keyless',
          fetchedAt,
        ),
      )
    }
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      return jsonResponse(
        400,
        buildErrorPayload('invalid_request', 'invalid_query', `Unsupported query parameter: ${key}.`, 'keyless', fetchedAt),
      )
    }
  }

  const side = url.searchParams.get('side')
  const buying = side === 'buy'
  const rawOutputMint = url.searchParams.get('outputMint')
  const outputMint = buying ? rawOutputMint?.trim() ?? '' : CANONICAL_SOLANA_USDC_MINT
  if ((side !== null && !buying) || (buying && (
    url.searchParams.get('inputMint') !== CANONICAL_SOLANA_USDC_MINT ||
    !isValidSolanaMint(outputMint) || outputMint === CANONICAL_SOLANA_USDC_MINT
  ))) {
    return jsonResponse(400, { ok: false, status: 'invalid_request', error: 'Expected USDC to a Solana token.' })
  }
  if (!buying && rawOutputMint !== null && rawOutputMint.trim() !== CANONICAL_SOLANA_USDC_MINT) {
    return jsonResponse(
      400,
      buildErrorPayload(
        'invalid_request',
        'invalid_output_mint',
        'Only canonical Solana USDC is supported as outputMint.',
        'keyless',
        fetchedAt,
      ),
    )
  }

  const inputMint = url.searchParams.get('inputMint')?.trim() ?? ''
  if (!isValidSolanaMint(inputMint)) {
    return jsonResponse(
      400,
      buildErrorPayload('invalid_request', 'invalid_mint', 'Invalid Solana inputMint address.', 'keyless', fetchedAt),
    )
  }
  if (!buying && inputMint === CANONICAL_SOLANA_USDC_MINT) {
    return jsonResponse(
      400,
      buildErrorPayload(
        'invalid_request',
        'same_mint_not_allowed',
        'inputMint cannot equal canonical Solana USDC.',
        'keyless',
        fetchedAt,
        { inputMint },
      ),
    )
  }

  const amount = url.searchParams.get('amount')?.trim() ?? ''
  if (!isValidAtomicAmount(amount)) {
    return jsonResponse(
      400,
      buildErrorPayload(
        'invalid_request',
        'invalid_amount',
        'amount must be a positive SPL u64 integer string in smallest input token units.',
        'keyless',
        fetchedAt,
        { inputMint },
      ),
    )
  }

  const rawSlippage = url.searchParams.get('slippageBps')
  let slippageBpsParam: string | null = null
  if (rawSlippage !== null) {
    const trimmedSlippage = rawSlippage.trim()
    const parsedSlippage = Number(trimmedSlippage)
    if (!SLIPPAGE_RE.test(trimmedSlippage) || !Number.isInteger(parsedSlippage) || parsedSlippage > MAX_SLIPPAGE_BPS) {
      return jsonResponse(
        400,
        buildErrorPayload(
          'invalid_request',
          'invalid_slippage_bps',
          'slippageBps must be an integer between 0 and 10000.',
          'keyless',
          fetchedAt,
          { inputMint, requestedAmountAtomic: amount },
        ),
      )
    }
    slippageBpsParam = trimmedSlippage
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  const env = options.env ?? runtimeEnv ?? {}
  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS
  const maxBodyBytes = options.maxBodyBytes ?? MAX_UPSTREAM_BODY_BYTES
  const apiKey = resolveJupiterApiKey(env)
  const authMode: JupiterAuthMode = apiKey ? 'api_key' : 'keyless'

  const upstreamUrl = new URL(JUPITER_SWAP_V2_ORDER_URL)
  upstreamUrl.searchParams.set('inputMint', inputMint)
  upstreamUrl.searchParams.set('outputMint', outputMint)
  upstreamUrl.searchParams.set('amount', amount)
  upstreamUrl.searchParams.set('swapMode', 'ExactIn')
  if (slippageBpsParam !== null) {
    upstreamUrl.searchParams.set('slippageBps', slippageBpsParam)
  }

  const headers = new Headers({ accept: 'application/json' })
  if (apiKey) {
    headers.set('x-api-key', apiKey)
  }

  let upstream: Response
  try {
    upstream = await fetchImpl(upstreamUrl.toString(), {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    return jsonResponse(
      503,
      buildErrorPayload(
        'unavailable',
        isTimeout ? 'upstream_timeout' : 'upstream_unreachable',
        isTimeout
          ? 'Jupiter Swap v2 quote request timed out.'
          : 'Jupiter Swap v2 quote service could not be reached.',
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount },
      ),
    )
  }

  const bodyRead = await readBoundedText(upstream, maxBodyBytes)
  if (!bodyRead.ok) {
    return jsonResponse(
      503,
      buildErrorPayload(
        'unavailable',
        bodyRead.code,
        bodyRead.code === 'response_too_large'
          ? 'Jupiter upstream response exceeded maximum byte cap.'
          : 'Could not read Jupiter upstream response.',
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount },
      ),
    )
  }

  let parsedUnknown: unknown = null
  if (bodyRead.text.trim()) {
    try {
      parsedUnknown = JSON.parse(bodyRead.text)
    } catch {
      return jsonResponse(
        503,
        buildErrorPayload(
          'unavailable',
          'invalid_upstream_response',
          'Jupiter upstream returned malformed JSON.',
          authMode,
          fetchedAt,
          { inputMint, requestedAmountAtomic: amount },
        ),
      )
    }
  }

  const parsed = isPlainObject(parsedUnknown) ? parsedUnknown : null
  const upstreamRequestId = parsed && typeof parsed.requestId === 'string' ? parsed.requestId : null

  if (upstream.status === 429) {
    const retryAfterHeader = upstream.headers.get('retry-after')
    const retryAfterSec = parseRetryAfterSec(retryAfterHeader)
    const extraHeaders: Record<string, string> = {}
    if (retryAfterSec !== undefined) {
      extraHeaders['retry-after'] = String(retryAfterSec)
    }
    return jsonResponse(
      503,
      buildErrorPayload(
        'unavailable',
        'rate_limited',
        'Jupiter Swap v2 rate limit reached. Wait briefly and retry.',
        authMode,
        fetchedAt,
        {
          inputMint,
          requestedAmountAtomic: amount,
          requestId: upstreamRequestId,
          retryAfterSec,
        },
      ),
      extraHeaders,
    )
  }

  if (upstream.status === 400 || upstream.status === 404) {
    const upstreamMessage =
      parsed && typeof parsed.error === 'string'
        ? parsed.error
        : parsed && typeof parsed.errorMessage === 'string'
          ? parsed.errorMessage
          : 'Jupiter could not quote a route for this mint and amount.'
    const isNoRoute = isNoRouteUpstreamMessage(upstreamMessage)
    return jsonResponse(
      422,
      buildErrorPayload(
        'no_route',
        isNoRoute ? 'no_route' : 'upstream_rejected_quote',
        isNoRoute
          ? 'Jupiter found no executable route to canonical USDC for this mint and sell size.'
          : 'Jupiter rejected this quote request for the supplied mint and amount.',
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount, requestId: upstreamRequestId },
      ),
    )
  }

  if (!upstream.ok || !parsed) {
    return jsonResponse(
      503,
      buildErrorPayload(
        'unavailable',
        'upstream_unavailable',
        `Jupiter Swap v2 returned an unavailable status (${upstream.status}).`,
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount, requestId: upstreamRequestId },
      ),
    )
  }

  if (parsed.transaction !== null && parsed.transaction !== undefined) {
    return jsonResponse(
      503,
      buildErrorPayload(
        'unavailable',
        'transaction_not_allowed',
        'Upstream unexpectedly returned a transaction payload on a quote-only read.',
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount, requestId: upstreamRequestId },
      ),
    )
  }

  if (
    parsed.inputMint !== inputMint ||
    parsed.outputMint !== outputMint ||
    parsed.inAmount !== amount
  ) {
    return jsonResponse(
      503,
      buildErrorPayload(
        'unavailable',
        'invalid_upstream_response',
        'Upstream quote mints or input amount did not match the validated request.',
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount, requestId: upstreamRequestId },
      ),
    )
  }

  const routePlan = Array.isArray(parsed.routePlan) ? parsed.routePlan : []
  const outAmount = typeof parsed.outAmount === 'string' ? parsed.outAmount : null
  const minOutAmount = typeof parsed.otherAmountThreshold === 'string' ? parsed.otherAmountThreshold : null

  if (routePlan.length === 0 || !isValidAtomicAmount(outAmount) || !isValidAtomicAmount(minOutAmount)) {
    return jsonResponse(
      422,
      buildErrorPayload(
        'no_route',
        'no_route',
        'Jupiter returned no executable route or zero USDC output for this sell size.',
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount, requestId: upstreamRequestId },
      ),
    )
  }

  if (BigInt(minOutAmount) > BigInt(outAmount)) {
    return jsonResponse(
      503,
      buildErrorPayload(
        'unavailable',
        'invalid_upstream_response',
        'Upstream minimum output exceeds quoted output.',
        authMode,
        fetchedAt,
        { inputMint, requestedAmountAtomic: amount, requestId: upstreamRequestId },
      ),
    )
  }

  const priceImpactValue = parseFiniteNumber(parsed.priceImpact)
  const adverseImpactPct =
    priceImpactValue === null ? null : priceImpactValue < 0 ? Math.abs(priceImpactValue) : 0

  if (buying) {
    return jsonResponse(200, {
      ok: true, status: 'quoted', inputMint, outputMint, swapMode: 'ExactIn',
      requestedAmountAtomic: amount, quoteOnly: true, fetchedAt, adverseImpactPct,
      output: { amountAtomic: outAmount, minimumAmountAtomic: minOutAmount },
    })
  }

  const successPayload: JupiterSellQuoteSuccess = {
    ok: true,
    status: 'quoted',
    inputMint,
    outputMint: CANONICAL_SOLANA_USDC_MINT,
    swapMode: 'ExactIn',
    requestedAmountAtomic: amount,
    output: {
      amountAtomic: outAmount,
      amountUsdc: atomicUsdcToNumber(outAmount),
      minimumAmountAtomic: minOutAmount,
      minimumAmountUsdc: atomicUsdcToNumber(minOutAmount),
      decimals: USDC_DECIMALS,
      unit: 'USDC',
      atomicUnit: 'micro-USDC',
    },
    slippageBps: parseFiniteNumber(parsed.slippageBps),
    priceImpact: {
      valuePct: priceImpactValue,
      adverseImpactPct,
      unit: 'percent_points',
      rawPriceImpactPctRatio: typeof parsed.priceImpactPct === 'string' ? parsed.priceImpactPct : null,
      inUsdValue: parseFiniteNumber(parsed.inUsdValue),
      outUsdValue: parseFiniteNumber(parsed.outUsdValue),
    },
    router: typeof parsed.router === 'string' ? parsed.router : null,
    swapType: typeof parsed.swapType === 'string' ? parsed.swapType : null,
    feeBps: parseFiniteNumber(parsed.feeBps),
    feeMint: typeof parsed.feeMint === 'string' ? parsed.feeMint : null,
    routeSteps: routePlan.length,
    quoteOnly: true,
    execution: {
      signingSupported: false,
      executeSupported: false,
      transactionReturned: false,
    },
    source: {
      provider: 'jupiter',
      endpoint: JUPITER_SWAP_V2_ORDER_URL,
      authMode,
      requestId: upstreamRequestId,
    },
    fetchedAt,
    upstreamTotalTimeMs: parseFiniteNumber(parsed.totalTime),
  }

  return jsonResponse(200, successPayload)
}

export async function GET(request: Request): Promise<Response> {
  return handleJupiterRequest(request)
}

export function ALL(): Response {
  return jsonResponse(
    405,
    buildErrorPayload(
      'method_not_allowed',
      'method_not_allowed',
      'Method not allowed. Use GET.',
      'keyless',
      new Date().toISOString(),
    ),
    { allow: 'GET' },
  )
}

export default {
  fetch(request: Request): Promise<Response> | Response {
    return handleJupiterRequest(request)
  },
}
