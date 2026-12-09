import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto'
import {
  decodeBase64Url,
  encodeBase64Url,
  validatePushEndpoint,
  type EndpointValidationOptions,
  type ValidatedPushSubscription,
} from './pushValidation.js'

export interface VapidConfig {
  publicKey: string
  privateKey: string
  subject: string
}

export interface SendWebPushOptions {
  subscription: ValidatedPushSubscription
  payload: string
  vapid: VapidConfig
  ttlSeconds?: number
  fetchImpl?: typeof fetch
  endpointOptions?: EndpointValidationOptions
  nowMs?: number
}

export interface SendWebPushResult {
  ok: boolean
  status: number
  expired: boolean
  error?: string
}

const DEFAULT_TTL_SECONDS = 3600
const DEFAULT_RECORD_SIZE = 4096
const MAX_PLAINTEXT_BYTES = 3800

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = privateKey.export({ format: 'jwk' }) as { x?: string; y?: string; d?: string }
  const pubJwk = publicKey.export({ format: 'jwk' }) as { x?: string; y?: string }
  const x = decodeBase64Url(pubJwk.x ?? '')
  const y = decodeBase64Url(pubJwk.y ?? '')
  const d = decodeBase64Url(jwk.d ?? '')
  if (!x || !y || !d || x.length !== 32 || y.length !== 32 || d.length !== 32) {
    throw new Error('Failed to generate valid P-256 VAPID keys.')
  }
  const uncompressed = Buffer.concat([Buffer.from([0x04]), x, y])
  return {
    publicKey: encodeBase64Url(uncompressed),
    privateKey: encodeBase64Url(d),
  }
}

export function parseVapidConfig(env: Record<string, string | undefined>): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? ''
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? ''
  const rawSubject = env.VAPID_SUBJECT?.trim() || 'mailto:alerts@sounding.app'
  if (!publicKey || !privateKey) return null
  const pubBytes = decodeBase64Url(publicKey)
  const privBytes = decodeBase64Url(privateKey)
  if (!pubBytes || pubBytes.length !== 65 || pubBytes[0] !== 0x04) return null
  if (!privBytes || privBytes.length !== 32) return null
  if (!rawSubject.startsWith('mailto:') && !rawSubject.startsWith('https://')) return null
  try {
    importVapidPrivateKey(publicKey, privateKey)
  } catch {
    return null
  }
  return { publicKey, privateKey, subject: rawSubject }
}

function importVapidPrivateKey(publicKey: string, privateKey: string) {
  const pubBytes = decodeBase64Url(publicKey)
  const privBytes = decodeBase64Url(privateKey)
  if (!pubBytes || pubBytes.length !== 65 || pubBytes[0] !== 0x04 || !privBytes || privBytes.length !== 32) {
    throw new Error('Invalid VAPID key material.')
  }
  const x = encodeBase64Url(pubBytes.subarray(1, 33))
  const y = encodeBase64Url(pubBytes.subarray(33, 65))
  const d = encodeBase64Url(privBytes)
  return createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x, y, d },
    format: 'jwk',
  })
}

export function buildVapidAuthorizationHeader(params: {
  endpointOrigin: string
  vapid: VapidConfig
  nowMs?: number
  expirationSeconds?: number
}): string {
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000)
  const expSec = nowSec + Math.min(12 * 3600, Math.max(60, params.expirationSeconds ?? 3600))
  const header = encodeBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8'))
  const payload = encodeBase64Url(
    Buffer.from(JSON.stringify({ aud: params.endpointOrigin, exp: expSec, sub: params.vapid.subject }), 'utf8'),
  )
  const signingInput = `${header}.${payload}`
  const key = importVapidPrivateKey(params.vapid.publicKey, params.vapid.privateKey)
  const signature = sign('sha256', Buffer.from(signingInput, 'ascii'), {
    key,
    dsaEncoding: 'ieee-p1363',
  })
  const jwt = `${signingInput}.${encodeBase64Url(signature)}`
  return `vapid t=${jwt}, k=${params.vapid.publicKey}`
}

export function encryptWebPushPayload(params: {
  payload: string | Uint8Array
  p256dh: string
  auth: string
  ephemeralKeyPair?: { privateKey: Uint8Array; publicKey: Uint8Array }
  salt?: Uint8Array
}): Buffer {
  const plaintext = typeof params.payload === 'string' ? Buffer.from(params.payload, 'utf8') : Buffer.from(params.payload)
  if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) {
    throw new Error('Push payload exceeds maximum byte budget.')
  }
  const uaPublic = decodeBase64Url(params.p256dh)
  const authSecret = decodeBase64Url(params.auth)
  if (!uaPublic || uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid recipient p256dh key.')
  }
  if (!authSecret || authSecret.length !== 16) {
    throw new Error('Invalid recipient auth secret.')
  }

  const ecdh = createECDH('prime256v1')
  let asPublic: Buffer
  if (params.ephemeralKeyPair) {
    ecdh.setPrivateKey(Buffer.from(params.ephemeralKeyPair.privateKey))
    asPublic = Buffer.from(params.ephemeralKeyPair.publicKey)
  } else {
    ecdh.generateKeys()
    asPublic = ecdh.getPublicKey(undefined, 'uncompressed')
  }
  const ecdhSecret = ecdh.computeSecret(uaPublic)

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaPublic, asPublic])
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32))

  const salt = params.salt ? Buffer.from(params.salt) : randomBytes(16)
  if (salt.length !== 16) {
    throw new Error('Salt must be 16 bytes.')
  }

  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12))

  const paddedRecord = Buffer.concat([plaintext, Buffer.from([0x02])])
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const encrypted = Buffer.concat([cipher.update(paddedRecord), cipher.final(), cipher.getAuthTag()])

  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length)
  salt.copy(header, 0)
  header.writeUInt32BE(DEFAULT_RECORD_SIZE, 16)
  header.writeUInt8(asPublic.length, 20)
  asPublic.copy(header, 21)

  return Buffer.concat([header, encrypted])
}

export async function sendWebPushNotification(options: SendWebPushOptions): Promise<SendWebPushResult> {
  const endpointCheck = validatePushEndpoint(options.subscription.endpoint, options.endpointOptions)
  if (!endpointCheck.ok) {
    return { ok: false, status: 0, expired: false, error: endpointCheck.error }
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const ttlSeconds = Math.max(60, Math.min(86_400, options.ttlSeconds ?? DEFAULT_TTL_SECONDS))
  const authorization = buildVapidAuthorizationHeader({
    endpointOrigin: endpointCheck.url.origin,
    vapid: options.vapid,
    nowMs: options.nowMs,
  })
  const encryptedBody = encryptWebPushPayload({
    payload: options.payload,
    p256dh: options.subscription.keys.p256dh,
    auth: options.subscription.keys.auth,
  })

  let response: Response
  try {
    response = await fetchImpl(endpointCheck.normalized, {
      method: 'POST',
      headers: {
        authorization,
        'content-type': 'application/octet-stream',
        'content-encoding': 'aes128gcm',
        ttl: String(ttlSeconds),
        urgency: 'high',
      },
      body: new Uint8Array(encryptedBody),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    return { ok: false, status: 0, expired: false, error: 'Push service request failed or timed out.' }
  }

  if (response.status >= 300 && response.status < 400) {
    return { ok: false, status: response.status, expired: false, error: 'Push service redirect blocked.' }
  }
  if (response.status === 404 || response.status === 410) {
    return { ok: false, status: response.status, expired: true, error: 'Push subscription expired.' }
  }
  if (!response.ok) {
    return { ok: false, status: response.status, expired: false, error: `Push service returned HTTP ${response.status}.` }
  }
  return { ok: true, status: response.status, expired: false }
}
