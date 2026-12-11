import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { filterHolderConcentration, getHolderPoolAddresses } from '../api/_lib/holderFilter.ts'

const key = process.env.COINGECKO_API_KEY ?? parseEnv(readFileSync(new URL('../.env.local', import.meta.url), 'utf8')).COINGECKO_API_KEY
if (!key) throw new Error('Set the CoinGecko Analyst key server-side')
async function get(path: string) {
  for (let attempt=0; attempt<3; attempt++) {
    const res = await fetch(`https://pro-api.coingecko.com/api/v3${path}`, {headers:{'x-cg-pro-api-key':key!},signal:AbortSignal.timeout(15000)})
    if (res.ok) return res.json()
    if (res.status !== 429) throw new Error(`HTTP ${res.status} for ${path}`)
    await new Promise(resolve=>setTimeout(resolve,2500))
  }
  throw new Error(`Rate limited: ${path}`)
}
const prefix='/onchain/networks/solana'
const mints = new Map([
  ['GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump','ACT'],
  ['1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm','KLED'],
  ['7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas','Unitas'],
])
for (const id of ['goatseus-maximus','fartcoin','ai16z','pump-fun','agents-ai']) {
  try {
    const d=await get(`/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`)
    if (d.platforms?.solana) mints.set(d.platforms.solana,String(d.symbol).toUpperCase())
    else console.error(`No Solana mint for ${id}`)
  } catch (e) { console.error(String(e)) }
}
const trend=await get(`${prefix}/trending_pools?include=base_token`)
for (const t of trend.included ?? []) {
  if (mints.size>=13) break
  const {address,symbol}=t.attributes ?? {}
  if (typeof address==='string' && !mints.has(address) && !['SOL','USDC','USDT','WSOL'].includes(symbol)) mints.set(address,symbol)
}
let successful=0
for (const [mint,token] of mints) {
  try {
    const [rows,pools]=await Promise.all([get(`${prefix}/tokens/${mint}/top_holders?holders=40`),get(`${prefix}/tokens/${mint}/pools`)]);
    const result=filterHolderConcentration(rows,getHolderPoolAddresses(pools));
    console.log(JSON.stringify({token,mint,...result}));
    if (result.filteredTop10Pct!==null) successful++
  } catch(e) { console.error(`${token}: ${String(e)}`) }
}
if (successful<10) process.exitCode=1
