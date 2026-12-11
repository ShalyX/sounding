import { describe, expect, it } from 'vitest'
import { filterHolderConcentration } from '../../api/_lib/holderFilter.ts'

const address = (n: number) => `${'A'.repeat(31)}${'ABCDEFGHJKLMNPQRSTUVWXYZ'[n]}`
const rows = (items: Array<[string, number, string?]>) => ({data:{attributes:{holders:items.map(([address, percentage, label],i)=>({address, percentage, label, rank:i+1}))}}})

describe('filtered holder concentration', () => {
  it('excludes known categories and exact pool addresses, then backfills without renormalizing', () => {
    const result = filterHolderConcentration(rows([
      [address(0),20,'LP'], [address(1),15], ['1nc1nerator11111111111111111111111111111111',10],
      ['11111111111111111111111111111111',5], [address(2),4,'CEX'], [address(3),3,'Burn'],
      ...Array.from({length:11},(_,i):[string,number,string?]=>[address(i+4),2,i===0?'Wallet 3':undefined]),
    ]), [address(1)])
    expect(result).toMatchObject({filteredTop10Pct:20, eligibleCount:10, coverage:'full', unlabeledInTop10Count:9,
      excludedSummary:{pool:{count:2,sharePct:35},burn:{count:3,sharePct:18},cex:{count:1,sharePct:4}}})
  })

  it('reports partial coverage without using rejected rows to fill the slots', () => {
    expect(filterHolderConcentration(rows([[address(0),40,'Exchange'],[address(1),20,'Wallet 3'],[address(2),10]]),[]))
      .toMatchObject({filteredTop10Pct:30,eligibleCount:2,coverage:'partial',unlabeledInTop10Count:1})
  })
})
