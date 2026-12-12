import { expect, it, vi } from 'vitest'
import { readableAmount, roundTrip } from './roundTrip'
import { CANONICAL_SOLANA_USDC_MINT as usd } from '../../api/_lib/decisionPolicy'
const mint = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
it('groups estimates without rounding tiny returns to zero', () => {
  expect(readableAmount('8105.072710259')).toBe('8,105.07')
  expect(readableAmount('0.000000001')).toBe('0.000000001')
})
const amount = '100000000'
const tokens = '9007199254740993'
function leg(inputMint: string, outputMint: string, requestedAmountAtomic: string, amountAtomic: string) {
  return Response.json({ ok: true, quoteOnly: true, swapMode: 'ExactIn', inputMint, outputMint, requestedAmountAtomic, output: { amountAtomic }, fetchedAt: new Date().toISOString() })
}
it('uses exact atomic entry output for exit and reports the signed USDC difference', async () => {
  const get = vi.fn().mockResolvedValueOnce(leg(usd,mint,amount,tokens)).mockResolvedValueOnce(leg(mint,usd,tokens,'98400000'))
  const result = await roundTrip(mint, amount, new AbortController().signal, get)
  expect(get.mock.calls[1][0]).toContain('amount=' + tokens)
  expect(result).toMatchObject({ tokens, back: '98400000', difference: '-1.6', percent: '-1.60' })
})
it('does not invent an exit if there is no route', async () => {
  const get = vi.fn().mockResolvedValueOnce(leg(usd,mint,amount,tokens)).mockResolvedValueOnce(Response.json({ok:false,status:'no_route'}, {status:404}))
  await expect(roundTrip(mint, amount, new AbortController().signal, get)).rejects.toThrow(/exit route/)
})
it('rejects a mismatched token before requesting an exit', async () => {
  const get = vi.fn().mockResolvedValueOnce(leg(usd,usd,amount,tokens))
  await expect(roundTrip(mint, amount, new AbortController().signal, get)).rejects.toThrow()
  expect(get).toHaveBeenCalledTimes(1)
})
