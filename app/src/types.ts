export type SoundingVerdict = 'deep' | 'thin' | 'refuse'

export type SoundingDataTier = 'public' | 'analyst'

export type WatchThresholdKind =
  | 'price_pct'
  | 'volume_spike'
  | 'liquidity_drop'
  | 'top10_concentration'

export type WatchStatus = 'quiet' | 'moved' | 'stale'

export interface WatchThreshold {
  kind: WatchThresholdKind
  value: number
  unit: string
  label: string
}

export interface Watch {
  id: string
  mint: string
  symbol: string
  name: string
  isSample: boolean
  threshold: WatchThreshold
  status: WatchStatus
  lastCheckedAt: string | null
  currentPriceUsd: number | null
  distanceLabel: string
  changeTicketId: string | null
}

export interface ChangeDiffRow {
  label: string
  before: string
  after: string
  delta: string
  direction: 'up' | 'down' | 'flat'
}

export interface ChangeFiredRule {
  name: string
  threshold: string
  observed: string
}

export interface ChangeTicket {
  id: string
  watchId: string
  mint: string
  symbol: string
  name: string
  timestamp: string
  headline: string
  diffs: ChangeDiffRow[]
  firedRule: ChangeFiredRule
  contextLine: string
  dismissed: boolean
}

export type SoundingSectionId =
  | 'what_it_is'
  | 'real_liquidity'
  | 'who_holds_it'
  | 'security_flags'
  | 'how_it_moved'

export interface SoundingSectionLeg {
  requiredTier: SoundingDataTier
  available: boolean
  endpoint?: string
  unavailableReason?: string
}

export interface SoundingSectionMetric {
  label: string
  value: string
  unit?: string
}

export interface SoundingSection {
  id: SoundingSectionId
  title: string
  summary: string
  annotation: string
  metrics: SoundingSectionMetric[]
  sourceUrl?: string
  sourceLabel?: string
  leg?: SoundingSectionLeg
}

export interface SoundingActionLeg {
  kind: 'swap_handoff' | 'refused'
  label: string
  enabled: boolean
  swapUrl?: string
  sizeBoundUsd?: number
  reasons?: string[]
  note: string
}

export interface SoundingFullReading {
  endpoints: string[]
  capturedAt: string
  computedByNote: string
  raw?: Record<string, unknown>
}

export interface SoundingTicket {
  mint: string
  symbol: string
  name: string
  capturedAt: string
  verdict: SoundingVerdict
  verdictHeadline: string
  advisoryNotice: string
  reasons: string[]
  sections: SoundingSection[]
  actionLeg?: SoundingActionLeg
  fullReading?: SoundingFullReading
}
