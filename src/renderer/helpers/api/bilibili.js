import { decodeDmSegMobileReply, parseDanmakuXml } from './danmakuDecoder.js'
import {
  isLiveStreamUrl,
  isMcdnHost,
  isPcdnHost,
  unwrapSzbdydUrl,
} from '../cdnAccelerator/rewrite.js'

const BILI_API = 'https://api.bilibili.com'
const BILI_APP = 'https://app.bilibili.com'
const BILI_WWW = 'https://www.bilibili.com'
const BILI_SPACE = 'https://space.bilibili.com'
const BILI_SEARCH = 'https://search.bilibili.com'
const BILI_SUGGEST_API = 'https://s.search.bilibili.com'
const BILI_COMMENT_CDN = 'https://comment.bilibili.com'

const SPI_URL = `${BILI_API}/x/frontend/finger/spi`
const GEN_WEB_TICKET_URL = `${BILI_API}/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket`
const WBI_NAV_URL = `${BILI_API}/x/web-interface/nav`
const VIEW_WBI_URL = `${BILI_API}/x/web-interface/wbi/view`
const VIEW_URL = `${BILI_API}/x/web-interface/view`
const PLAYURL_WBI_URL = `${BILI_API}/x/player/wbi/playurl`
const PLAYER_V2_WBI_URL = `${BILI_API}/x/player/wbi/v2`
const VIDEOSHOT_URL = `${BILI_API}/x/player/videoshot`
const RELATED_URL = `${BILI_API}/x/web-interface/archive/related`
const TAGS_URL = `${BILI_API}/x/web-interface/view/detail/tag`
const DM_VIEW_URL = `${BILI_API}/x/v2/dm/view`
const DM_SEG_URL = `${BILI_API}/x/v2/dm/web/seg.so`
const DM_SEG_WBI_URL = `${BILI_API}/x/v2/dm/wbi/web/seg.so`
const DM_XML_URL = `${BILI_API}/x/v1/dm/list.so`
const POPULAR_URL = `${BILI_API}/x/web-interface/popular`
const RANKING_URL = `${BILI_API}/x/web-interface/ranking/v2`
const HOME_RCMD_URL = `${BILI_API}/x/web-interface/index/top/rcmd`
const HOME_RCMD_WBI_URL = `${BILI_API}/x/web-interface/wbi/index/top/feed/rcmd`
const SEARCH_TYPE_URL = `${BILI_API}/x/web-interface/search/type`
const SEARCH_TYPE_WBI_URL = `${BILI_API}/x/web-interface/wbi/search/type`
const SEARCH_SUGGEST_URL = `${BILI_SUGGEST_API}/main/suggest`
const CHANNEL_CARD_URL = `${BILI_API}/x/web-interface/card`
const CHANNEL_CURSOR_APP_URL = `${BILI_APP}/x/v2/space/archive/cursor`
const CHANNEL_ARC_WBI_URL = `${BILI_API}/x/space/wbi/arc/search`
const CHANNEL_SEARCH_URL = `${BILI_API}/x/series/recArchivesByKeywords`
const CHANNEL_COLLECTIONS_URL = `${BILI_API}/x/polymer/web-space/seasons_series_list`
const SEASON_ARCHIVES_URL = `${BILI_API}/x/polymer/web-space/seasons_archives_list`
const SERIES_ARCHIVES_URL = `${BILI_API}/x/series/archives`
const SERIES_META_URL = `${BILI_API}/x/series/series`
const COMMENT_MAIN_WBI_URL = `${BILI_API}/x/v2/reply/wbi/main`
const COMMENT_REPLY_URL = `${BILI_API}/x/v2/reply/reply`

// Android AppSign credentials (PipePipe)
const APP_KEY = '1d8b6e7d45233436'
const APP_SEC = '560c52ccd288fed045859ed18bffd973'

// GenWebTicket HMAC key (PipePipe)
const TICKET_HMAC_KEY = 'XgwSnGZ1p'

// BV/AV conversion constants
const XOR_CODE = 23442827791579n
const MASK_CODE = 2251799813685247n
const BASE_TABLE = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf'

// WBI mixin key permutation table
const MIXIN_KEY_ENC_TABLE = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

// ---- RFC 1321 Pure-JS UTF-8 MD5 ----

const MD5_K = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
  0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
  0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
  0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
  0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
  0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
  0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
  0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
  0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]

const utf8Encoder = new TextEncoder()

/**
 * Compute RFC 1321 MD5 digest (32-char lowercase hex) over UTF-8 bytes of `input`.
 * @param {string} input
 * @returns {string}
 */
export function md5(input) {
  const src = utf8Encoder.encode(String(input))
  const origByteLen = src.length
  const paddedLen = (((origByteLen + 8) >> 6) + 1) << 6
  const buf = new Uint8Array(paddedLen)
  buf.set(src)
  buf[origByteLen] = 0x80

  const bitLenLow = (origByteLen * 8) >>> 0
  const bitLenHigh = Math.floor(origByteLen / 0x20000000) >>> 0
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, bitLenLow, true)
  view.setUint32(paddedLen - 4, bitLenHigh, true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const M = new Uint32Array(16)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      M[i] = view.getUint32(offset + i * 4, true)
    }

    let A = a0
    let B = b0
    let C = c0
    let D = d0

    for (let j = 0; j < 64; j++) {
      let F
      let g
      if (j < 16) {
        F = (B & C) | (~B & D)
        g = j
      } else if (j < 32) {
        F = (D & B) | (~D & C)
        g = (5 * j + 1) % 16
      } else if (j < 48) {
        F = B ^ C ^ D
        g = (3 * j + 5) % 16
      } else {
        F = C ^ (B | ~D)
        g = (7 * j) % 16
      }

      const sum = (F + A + MD5_K[j] + M[g]) >>> 0
      const shift = MD5_S[j]
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0
      A = D
      D = C
      C = B
      B = (B + rotated) >>> 0
    }

    a0 = (a0 + A) >>> 0
    b0 = (b0 + B) >>> 0
    c0 = (c0 + C) >>> 0
    d0 = (d0 + D) >>> 0
  }

  const out = new Uint8Array(16)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, a0, true)
  outView.setUint32(4, b0, true)
  outView.setUint32(8, c0, true)
  outView.setUint32(12, d0, true)

  let hex = ''
  for (let i = 0; i < 16; i++) {
    hex += out[i].toString(16).padStart(2, '0')
  }
  return hex
}

// ---- Basic Utilities ----

/**
 * Convert a Bilibili BV ID (`BV1...`) to numeric AV ID.
 * @param {string} bvid
 * @returns {number | null}
 */
export function bv2av(bvid) {
  if (!bvid || typeof bvid !== 'string') return null
  if (!/^BV1[\dA-Za-z]{9}$/.test(bvid)) return null

  const arr = [...bvid]
  ;[arr[3], arr[9]] = [arr[9], arr[3]]
  ;[arr[4], arr[7]] = [arr[7], arr[4]]
  const sub = arr.slice(3).join('')
  let r = 0n
  for (const ch of sub) {
    const idx = BASE_TABLE.indexOf(ch)
    if (idx === -1) return null
    r = r * 58n + BigInt(idx)
  }
  return Number((r & MASK_CODE) ^ XOR_CODE)
}

/**
 * Convert a numeric AV ID to a Bilibili BV ID (`BV1...`).
 * @param {number | string | bigint} aid
 * @returns {string | null}
 */
export function av2bv(aid) {
  if (aid == null || aid === '') return null
  let aidBig
  try {
    aidBig = typeof aid === 'bigint' ? aid : BigInt(Math.trunc(Number(aid)))
  } catch {
    return null
  }
  if (aidBig <= 0n) return null

  const bytes = ['B', 'V', '1', '0', '0', '0', '0', '0', '0', '0', '0', '0']
  const maxAid = 1n << 51n
  let bvIndex = bytes.length - 1
  let tmp = (maxAid | aidBig) ^ XOR_CODE
  while (tmp > 0n && bvIndex >= 3) {
    bytes[bvIndex] = BASE_TABLE[Number(tmp % 58n)]
    tmp = tmp / 58n
    bvIndex -= 1
  }
  ;[bytes[3], bytes[9]] = [bytes[9], bytes[3]]
  ;[bytes[4], bytes[7]] = [bytes[7], bytes[4]]
  return bytes.join('')
}

/**
 * Normalize protocol-relative (`//...`) and `http://` URLs to `https://`.
 * @param {string | null | undefined} url
 * @returns {string}
 */
export function fixUrl(url) {
  if (!url || typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`
  }
  if (trimmed.startsWith('http://')) {
    return `https://${trimmed.slice(7)}`
  }
  return trimmed
}

/**
 * Append Bilibili CDN WebP resize suffix (`@Ww_Hh_1c.webp` or `@Ww.webp`) to eligible `*.hdslb.com` URLs.
 * Leaves `.gif`, non-hdslb hosts, already-resized (`@`), query-signed (`?`), fragment (`#`), `data:`, and `app://` URLs untouched.
 * @param {string | null | undefined} url
 * @param {{ width?: number, height?: number, crop?: boolean, format?: string }} [options]
 * @returns {string}
 */
export function resizeBiliImage(url, { width, height, crop = true, format = 'webp' } = {}) {
  const normalized = fixUrl(url)
  if (!normalized) return ''

  const w = Number.isFinite(Number(width)) && Number(width) > 0 ? Math.round(Number(width)) : 0
  const h = Number.isFinite(Number(height)) && Number(height) > 0 ? Math.round(Number(height)) : 0
  if (!w && !h) return normalized

  if (normalized.includes('?') || normalized.includes('#') || normalized.includes('@')) {
    return normalized
  }

  let parsed
  try {
    parsed = new URL(normalized)
  } catch {
    return normalized
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return normalized
  }

  const host = parsed.hostname.toLowerCase()
  if (!host.endsWith('.hdslb.com')) {
    return normalized
  }

  if (!/\.(?:jpe?g|png|webp)$/i.test(parsed.pathname)) {
    return normalized
  }

  const safeFormat = typeof format === 'string' && /^[\da-z]+$/i.test(format)
    ? format.toLowerCase()
    : 'webp'

  if (w && h) {
    return `${normalized}@${w}w_${h}h${crop ? '_1c' : ''}.${safeFormat}`
  }
  if (w) {
    return `${normalized}@${w}w.${safeFormat}`
  }
  return `${normalized}@${h}h.${safeFormat}`
}

/**
 * Parse a Bilibili duration string (`"2:38"`, `"1:02:38"`, `"45"`) or number into integer seconds.
 * @param {string | number | null | undefined} str
 * @returns {number}
 */
export function parseDurationString(str) {
  if (typeof str === 'number') {
    return Number.isFinite(str) && str >= 0 ? Math.floor(str) : 0
  }
  if (!str || typeof str !== 'string') return 0
  const trimmed = str.trim()
  if (!trimmed) return 0
  if (/^\d+$/.test(trimmed)) {
    return parseInt(trimmed, 10)
  }
  const parts = trimmed.split(':').map(p => parseInt(p, 10))
  if (parts.some(n => Number.isNaN(n))) return 0
  return parts.reduce((acc, val) => acc * 60 + val, 0)
}

/**
 * Decode HTML entities in a single safe pass.
 * @param {string | null | undefined} str
 * @returns {string}
 */
export function unescapeHtml(str) {
  if (!str || typeof str !== 'string') return ''
  return str.replaceAll(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, dec, named) => {
    if (hex) {
      const code = parseInt(hex, 16)
      return Number.isNaN(code) ? match : String.fromCodePoint(code)
    }
    if (dec) {
      const code = parseInt(dec, 10)
      return Number.isNaN(code) ? match : String.fromCodePoint(code)
    }
    switch (named.toLowerCase()) {
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return '\''
      case 'nbsp': return ' '
      default: return match
    }
  })
}

/**
 * Strip HTML tags (such as `<em class="keyword">`) and unescape HTML entities.
 * @param {string | null | undefined} str
 * @returns {string}
 */
function stripHtmlAndUnescape(str) {
  if (!str || typeof str !== 'string') return ''
  return unescapeHtml(str.replaceAll(/<[^>]*>/g, ''))
}

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&apos;')
}

function utf8ToBase64(str) {
  const bytes = utf8Encoder.encode(str)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin)
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

function getFpUuid() {
  const DIGIT_MAP = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C', 'D', 'E', 'F', '10']
  const t = Date.now() % 100000
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < 32; i++) {
    if (i === 9 || i === 13 || i === 17 || i === 21) out += '-'
    out += DIGIT_MAP[bytes[i] & 0x0f]
  }
  return out + String(t).padStart(5, '0') + 'infoc'
}

async function hmacSha256Hex(keyStr, messageStr) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error('Web Crypto subtle API is unavailable')
  }
  const key = await subtle.importKey(
    'raw',
    utf8Encoder.encode(keyStr),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await subtle.sign('HMAC', key, utf8Encoder.encode(messageStr))
  const bytes = new Uint8Array(sig)
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

function resolveAid(idOrBvid) {
  if (typeof idOrBvid === 'number' && Number.isFinite(idOrBvid)) {
    return Math.trunc(idOrBvid)
  }
  if (typeof idOrBvid === 'string') {
    const trimmed = idOrBvid.trim()
    if (/^BV1[\dA-Za-z]{9}$/.test(trimmed)) {
      return bv2av(trimmed)
    }
    if (/^av\d+$/i.test(trimmed)) {
      return parseInt(trimmed.slice(2), 10)
    }
    if (/^\d+$/.test(trimmed)) {
      return parseInt(trimmed, 10)
    }
  }
  return null
}

function resolveBvid(idOrAv) {
  if (!idOrAv) return null
  if (typeof idOrAv === 'number') {
    return av2bv(idOrAv)
  }
  const trimmed = String(idOrAv).trim()
  if (/^BV1[\dA-Za-z]{9}$/.test(trimmed)) {
    return trimmed
  }
  if (/^av\d+$/i.test(trimmed)) {
    return av2bv(parseInt(trimmed.slice(2), 10))
  }
  if (/^\d+$/.test(trimmed)) {
    return av2bv(parseInt(trimmed, 10))
  }
  return null
}

// ---- DeviceForger & dm_img Fingerprint ----

const GPU_POOL = [
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4090 (0x00002684)' },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4080 SUPER (0x00002683)' },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4070 Ti (0x00002786)' },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4060 (0x00002882)' },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3090 (0x00002204)' },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3080 (0x00002216)' },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3070 (0x00002484)' },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3060 Ti (0x00002486)' },
  { vendor: 'AMD', model: 'AMD Radeon RX 7900 XTX (0x0000744C)' },
  { vendor: 'AMD', model: 'AMD Radeon RX 7800 XT (0x0000747F)' },
  { vendor: 'AMD', model: 'AMD Radeon RX 7700 XT (0x0000747E)' },
  { vendor: 'Intel', model: 'Intel(R) Arc(TM) A770 Graphics (0x000056A0)' },
  { vendor: 'Intel', model: 'Intel(R) UHD Graphics 770 (0x0000468A)' },
  { vendor: 'Intel', model: 'Intel(R) Iris(R) Xe Graphics (0x00009A49)' },
]

class DeviceForger {
  constructor() {
    this.regenerate()
  }

  regenerate() {
    this.chromeMajor = 130 + Math.floor(Math.random() * 8)
    this.chromeVersion = `${this.chromeMajor}.0.0.0`
    const gpuEntry = GPU_POOL[Math.floor(Math.random() * GPU_POOL.length)]
    this.gpuVendor = gpuEntry.vendor
    this.gpuModel = gpuEntry.model
    this.angleRendererInfo = `ANGLE (${gpuEntry.vendor}, ${gpuEntry.model} Direct3D11 vs_5_0 ps_5_0, D3D11)Google Inc. (${gpuEntry.vendor})`
    this.webglVersion = 'WebGL 1.0 (OpenGL ES 2.0 Chromium)'
    this.viewportWidth = 1800 + Math.floor(Math.random() * 61)
    this.viewportHeight = 930 + Math.floor(Math.random() * 61)
  }

  getUserAgent() {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${this.chromeVersion} Safari/537.36`
  }

  getDmImgParams() {
    const w = this.viewportWidth
    const h = this.viewportHeight
    const r1 = Math.floor(Math.random() * 114)
    const r2 = Math.floor(Math.random() * 514)

    // PipePipe encodeToBase64SubString: strip last 2 characters of base64!
    const dmImgStr = utf8ToBase64(this.webglVersion).slice(0, -2)
    const dmCoverImgStr = utf8ToBase64(this.angleRendererInfo).slice(0, -2)

    return {
      dm_img_list: '[]',
      dm_img_str: dmImgStr,
      dm_cover_img_str: dmCoverImgStr,
      dm_img_inter: JSON.stringify({
        ds: [],
        wh: [2 * w + 2 * h + 3 * r1, 4 * w - h + r1, r1],
        of: [r2, 2 * r2, r2],
      }),
    }
  }
}

const deviceForger = new DeviceForger()

// ---- User SESSDATA, Session Persistence & Parallel Visitor Cookie Bootstrap ----

const VISITOR_STORAGE_KEY = 'fmf_bili_visitor_v1'
const WBI_STORAGE_KEY = 'fmf_bili_wbi_v1'
const STORAGE_MIN_TTL_MS = 60 * 1000

let userCookieFragment = ''
let visitorCookieState = null
let cookieBootstrapPromise = null
let syntheticLocalCookie = ''

function readStorageJson(key) {
  try {
    if (typeof globalThis.localStorage === 'undefined') return null
    const raw = globalThis.localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function writeStorageJson(key, value) {
  try {
    if (typeof globalThis.localStorage === 'undefined') return
    globalThis.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore quota or non-browser storage errors
  }
}

function removeStorageKey(key) {
  try {
    if (typeof globalThis.localStorage === 'undefined') return
    globalThis.localStorage.removeItem(key)
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedVisitorCookies() {
  const parsed = readStorageJson(VISITOR_STORAGE_KEY)
  if (!parsed) return null

  const valid =
    typeof parsed.buvid3 === 'string' &&
    parsed.buvid3.length > 0 &&
    typeof parsed.cookieStr === 'string' &&
    parsed.cookieStr.length > 0 &&
    typeof parsed.expiresAt === 'number' &&
    Number.isFinite(parsed.expiresAt) &&
    parsed.expiresAt > Date.now() + STORAGE_MIN_TTL_MS

  if (!valid) {
    removeStorageKey(VISITOR_STORAGE_KEY)
    return null
  }

  return parsed
}

function getValidVisitorCookieState() {
  const now = Date.now()
  if (visitorCookieState && visitorCookieState.expiresAt > now) {
    return visitorCookieState
  }
  const persisted = loadPersistedVisitorCookies()
  if (persisted) {
    visitorCookieState = persisted
    return visitorCookieState
  }
  return null
}

function getSyntheticLocalCookie() {
  if (!syntheticLocalCookie) {
    const seg = (n) => randomHex(n).toUpperCase()
    const ts = Math.floor(Date.now() / 1000)
    const buvid3 = `${seg(4)}-${seg(2)}-${seg(2)}-${seg(2)}-${seg(6)}${String(Date.now() % 100000).padStart(5, '0')}infoc`
    const bLsid = `${randomHex(32).toUpperCase()}_${Date.now().toString(16).toUpperCase()}`
    const uuid = getFpUuid()
    const buvidFp = randomHex(16)
    syntheticLocalCookie = buildCookieString({
      buvid3,
      b_nut: String(ts),
      b_lsid: bLsid,
      _uuid: uuid,
      buvid_fp: buvidFp,
    })
  }
  return syntheticLocalCookie
}

/**
 * Configure optional user Bilibili SESSDATA cookie (called by Vuex settings module).
 * Accepts either raw SESSDATA token or full cookie string containing `SESSDATA=...`.
 * @param {string | null | undefined} sessdata
 */
export function setUserSessdata(sessdata) {
  if (!sessdata || typeof sessdata !== 'string') {
    userCookieFragment = ''
    return
  }
  const trimmed = sessdata.trim()
  if (!trimmed) {
    userCookieFragment = ''
    return
  }
  userCookieFragment = /(?:^|;\s*)SESSDATA=/i.test(trimmed)
    ? trimmed
    : `SESSDATA=${trimmed}`
}

/**
 * Whether the user has supplied an optional Bilibili SESSDATA cookie.
 * @returns {boolean}
 */
export function hasUserSessdata() {
  return Boolean(userCookieFragment)
}

function buildCookieString(parts) {
  return Object.entries(parts)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

/**
 * Low-level HTTP transport: uses Electron IPC `window.ftElectron.biliFetch` when available
 * (bypassing Chromium forbidden-header stripping), with fallback to `globalThis.fetch`
 * for non-Electron environments and Node unit tests.
 * @param {string} url
 * @param {{
 *   method?: 'GET' | 'POST',
 *   headers?: Record<string, string>,
 *   body?: string,
 *   responseType?: 'json' | 'text' | 'arrayBuffer',
 *   inflateRaw?: boolean
 * }} [options]
 * @returns {Promise<{ ok: boolean, status: number, headers: Record<string, string>, data: any }>}
 */
async function transportFetch(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    responseType = 'json',
    inflateRaw = false,
  } = options

  if (typeof window !== 'undefined' && window.ftElectron && typeof window.ftElectron.biliFetch === 'function') {
    return await window.ftElectron.biliFetch({
      url,
      method,
      headers,
      body,
      responseType,
      inflateRaw,
    })
  }

  // Fallback for Node unit tests / web builds
  const fetchOpts = { method, headers }
  if (body !== undefined) {
    fetchOpts.body = body
  }

  const response = await fetch(url, fetchOpts)
  const respHeaders = {}
  response.headers.forEach((value, key) => {
    respHeaders[key.toLowerCase()] = value
  })

  let data
  if (responseType === 'arrayBuffer') {
    data = await response.arrayBuffer()
  } else if (responseType === 'text') {
    if (inflateRaw) {
      const buf = await response.arrayBuffer()
      const decoded = new TextDecoder('utf-8').decode(buf)
      if (decoded.trimStart().startsWith('<')) {
        data = decoded
      } else if (typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw')
        const stream = new Blob([buf]).stream().pipeThrough(ds)
        data = await new Response(stream).text()
      } else {
        data = decoded
      }
    } else {
      data = await response.text()
    }
  } else {
    const text = await response.text()
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }

  return {
    ok: response.ok,
    status: response.status,
    headers: respHeaders,
    data,
  }
}

async function bootstrapVisitorCookies() {
  const bLsid = `${randomHex(32).toUpperCase()}_${Date.now().toString(16).toUpperCase()}`
  const uuid = getFpUuid()
  const buvidFp = randomHex(16)

  const baseHeaders = {
    'User-Agent': deviceForger.getUserAgent(),
    Referer: `${BILI_WWW}/`,
    Origin: BILI_WWW,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  }

  let buvid3 = ''
  let buvid4 = ''
  const ts = Math.floor(Date.now() / 1000)
  let bNut = String(ts)

  const spiPromise = transportFetch(SPI_URL, {
    method: 'GET',
    headers: baseHeaders,
    responseType: 'json',
  })

  const ticketPromise = (async () => {
    const hexsign = await hmacSha256Hex(TICKET_HMAC_KEY, `ts${ts}`)
    const ticketUrl = `${GEN_WEB_TICKET_URL}?key_id=ec02&hexsign=${hexsign}&context[ts]=${ts}&csrf=`
    return await transportFetch(ticketUrl, {
      method: 'POST',
      headers: baseHeaders,
      responseType: 'json',
    })
  })()

  // Opportunistically warm WBI keys in parallel on cold start (zero extra RTT!)
  if (!hasValidWbiKeys() && !wbiKeysPromise) {
    fetchWbiKeys(false).catch(() => {})
  }

  const [spiResult, ticketResult] = await Promise.allSettled([spiPromise, ticketPromise])

  if (spiResult.status === 'fulfilled') {
    const spiRes = spiResult.value
    if (spiRes.ok && spiRes.data?.code === 0 && spiRes.data?.data) {
      buvid3 = spiRes.data.data.b_3 || ''
      buvid4 = spiRes.data.data.b_4 || ''
      const dateHeader = spiRes.headers?.date
      if (dateHeader) {
        const parsedDate = Date.parse(dateHeader)
        if (!Number.isNaN(parsedDate)) {
          bNut = String(Math.floor(parsedDate / 1000))
        }
      }
    }
  } else {
    console.warn('Bilibili SPI cookie bootstrap failed:', spiResult.reason)
  }

  const cookieParts = {
    buvid3,
    buvid4,
    b_nut: bNut,
    b_lsid: bLsid,
    _uuid: uuid,
    buvid_fp: buvidFp,
  }

  let expiresAt = Date.now() + 2 * 3600 * 1000

  if (ticketResult.status === 'fulfilled') {
    const ticketRes = ticketResult.value
    if (ticketRes.ok && ticketRes.data?.code === 0 && ticketRes.data?.data?.ticket) {
      const { ticket, created_at: createdAt, ttl } = ticketRes.data.data
      const ticketExpires = (Number(createdAt) || ts) + (Number(ttl) || 259200)
      cookieParts.bili_ticket = ticket
      cookieParts.bili_ticket_expires = String(ticketExpires)
      // Refresh 5 minutes before expiry
      expiresAt = (ticketExpires - 300) * 1000
    }
  } else {
    console.warn('Bilibili GenWebTicket bootstrap failed:', ticketResult.reason)
  }

  const cookieStr = buildCookieString(cookieParts)
  if (!buvid3) {
    // Retry bootstrap sooner if SPI did not succeed
    expiresAt = Date.now() + 30 * 1000
  }

  visitorCookieState = {
    ...cookieParts,
    cookieStr,
    expiresAt,
  }

  if (buvid3) {
    writeStorageJson(VISITOR_STORAGE_KEY, visitorCookieState)
  }

  return visitorCookieState
}

async function ensureVisitorCookies(forceRefresh = false) {
  if (!forceRefresh) {
    const valid = getValidVisitorCookieState()
    if (valid) {
      return valid
    }
  }
  if (forceRefresh) {
    visitorCookieState = null
    syntheticLocalCookie = ''
    removeStorageKey(VISITOR_STORAGE_KEY)
    deviceForger.regenerate()
  }
  if (!cookieBootstrapPromise) {
    cookieBootstrapPromise = bootstrapVisitorCookies().finally(() => {
      cookieBootstrapPromise = null
    })
  }
  return await cookieBootstrapPromise
}

/**
 * Non-blocking eager warm-up of Bilibili visitor cookies (`spi` + `GenWebTicket`) and WBI keys (`nav`)
 * in parallel. Uses persisted `localStorage` caches when fresh (0 RTT on warm restarts).
 * @returns {Promise<void>}
 */
export async function prewarmBilibiliSession() {
  try {
    await Promise.allSettled([
      ensureVisitorCookies(false),
      fetchWbiKeys(false),
    ])
  } catch {
    // Best-effort eager warm-up
  }
}

async function buildRequestHeaders({ cookieMode = 'visitor', referer = `${BILI_WWW}/`, extraHeaders = {} } = {}) {
  const headers = {
    'User-Agent': deviceForger.getUserAgent(),
    Referer: referer,
    Origin: referer.startsWith(BILI_SPACE) ? BILI_SPACE : BILI_WWW,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    ...extraHeaders,
  }

  if (cookieMode === 'visitor-fast') {
    const cached = getValidVisitorCookieState()
    if (cached?.cookieStr) {
      headers.Cookie = cached.cookieStr
    } else {
      headers.Cookie = getSyntheticLocalCookie()
      prewarmBilibiliSession()
    }
  } else if (cookieMode === 'visitor') {
    const cookies = await ensureVisitorCookies(false)
    if (cookies.cookieStr) {
      headers.Cookie = cookies.cookieStr
    }
  } else if (cookieMode === 'user') {
    const cookies = await ensureVisitorCookies(false)
    const parts = [cookies.cookieStr, userCookieFragment].filter(Boolean)
    if (parts.length > 0) {
      headers.Cookie = parts.join('; ')
    }
  }
  // When cookieMode === 'none', intentionally omit Cookie header completely!

  return headers
}

/**
 * Execute a Bilibili HTTP request with optional automatic 412/-352 refresh & retry.
 * @param {string} url
 * @param {{
 *   method?: 'GET' | 'POST',
 *   cookieMode?: 'visitor' | 'visitor-fast' | 'user' | 'none',
 *   referer?: string,
 *   responseType?: 'json' | 'text' | 'arrayBuffer',
 *   inflateRaw?: boolean,
 *   extraHeaders?: Record<string, string>,
 *   retryOnRiskControl?: boolean
 * }} [options]
 */
async function biliRequest(url, options = {}) {
  const {
    method = 'GET',
    cookieMode = 'visitor',
    referer = `${BILI_WWW}/`,
    responseType = 'json',
    inflateRaw = false,
    extraHeaders = {},
    retryOnRiskControl = true,
  } = options

  const headers = await buildRequestHeaders({ cookieMode, referer, extraHeaders })
  const res = await transportFetch(url, { method, headers, responseType, inflateRaw })

  if (retryOnRiskControl && cookieMode !== 'none' && res.status === 412) {
    await ensureVisitorCookies(true)
    const retryHeaders = await buildRequestHeaders({ cookieMode, referer, extraHeaders })
    return await transportFetch(url, { method, headers: retryHeaders, responseType, inflateRaw })
  }

  return res
}

/**
 * Execute a Bilibili JSON API GET expecting `{ code: 0, data }`.
 * @param {string} url
 * @param {{
 *   cookieMode?: 'visitor' | 'visitor-fast' | 'user' | 'none',
 *   referer?: string,
 *   extraHeaders?: Record<string, string>,
 *   allowCodes?: number[]
 * }} [options]
 */
async function biliApiGet(url, options = {}) {
  const { allowCodes = [], ...reqOpts } = options
  const res = await biliRequest(url, { ...reqOpts, responseType: 'json' })

  if (!res.ok) {
    throw new Error(`Bilibili HTTP error: ${res.status}`)
  }

  const json = res.data
  if (!json || typeof json !== 'object') {
    throw new Error('Bilibili API returned non-JSON response')
  }

  if (json.code === 0 || allowCodes.includes(json.code)) {
    return json
  }

  if (json.code === -352 && reqOpts.cookieMode !== 'none') {
    await ensureVisitorCookies(true)
    const retryRes = await biliRequest(url, {
      ...reqOpts,
      responseType: 'json',
      retryOnRiskControl: false,
    })
    if (retryRes.ok && retryRes.data && (retryRes.data.code === 0 || allowCodes.includes(retryRes.data.code))) {
      return retryRes.data
    }
    throw new Error(`Bilibili risk control (-352): ${retryRes.data?.message || json.message || 'blocked'}`)
  }

  const err = new Error(`Bilibili API error ${json.code}: ${json.message || ''}`.trim())
  err.biliCode = json.code
  throw err
}

// ---- WBI Signing & Android AppSign ----

let wbiKeysCache = { imgKey: '', subKey: '', expiresAt: 0 }
let wbiKeysPromise = null

function loadPersistedWbiKeys() {
  const parsed = readStorageJson(WBI_STORAGE_KEY)
  if (!parsed) return null

  const valid =
    typeof parsed.imgKey === 'string' &&
    parsed.imgKey.length > 0 &&
    typeof parsed.subKey === 'string' &&
    parsed.subKey.length > 0 &&
    typeof parsed.expiresAt === 'number' &&
    Number.isFinite(parsed.expiresAt) &&
    parsed.expiresAt > Date.now() + STORAGE_MIN_TTL_MS

  if (!valid) {
    removeStorageKey(WBI_STORAGE_KEY)
    return null
  }

  return {
    imgKey: parsed.imgKey,
    subKey: parsed.subKey,
    expiresAt: parsed.expiresAt,
  }
}

function hasValidWbiKeys() {
  if (wbiKeysCache.expiresAt > Date.now() && wbiKeysCache.imgKey && wbiKeysCache.subKey) {
    return true
  }
  const persisted = loadPersistedWbiKeys()
  if (persisted) {
    wbiKeysCache = persisted
    return true
  }
  return false
}

export function getMixinKey(imgKey, subKey) {
  const raw = imgKey + subKey
  let result = ''
  for (let i = 0; i < 64; i++) {
    const ch = raw[MIXIN_KEY_ENC_TABLE[i]]
    if (ch !== undefined) {
      result += ch
    }
  }
  return result.slice(0, 32)
}

function formatWbiValue(val) {
  // Strip [!'()*] then encodeURIComponent (spaces stay %20, NEVER +)
  const cleaned = String(val).replaceAll(/[!'()*]/g, '')
  return encodeURIComponent(cleaned)
}

/**
 * Pure WBI parameter signing helper (used by `encWbi` and unit tests).
 * Adds `wts` BEFORE sorting keys lexicographically and encodes with `%20`.
 * @param {Record<string, string | number>} params
 * @param {string} mixinKey
 * @param {number} [wts]
 * @returns {{ query: string, w_rid: string, wts: string }}
 */
export function signWbiParams(params, mixinKey, wts = Math.floor(Date.now() / 1000)) {
  const wtsStr = String(wts)
  const allParams = {}
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) {
      allParams[k] = String(v)
    }
  }
  allParams.wts = wtsStr

  const sortedKeys = Object.keys(allParams).sort()
  const query = sortedKeys
    .map(k => `${encodeURIComponent(k)}=${formatWbiValue(allParams[k])}`)
    .join('&')

  const wRid = md5(query + mixinKey)
  return {
    query,
    w_rid: wRid,
    wts: wtsStr,
  }
}

export async function fetchWbiKeys(forceRefresh = false) {
  if (!forceRefresh && hasValidWbiKeys()) {
    return { imgKey: wbiKeysCache.imgKey, subKey: wbiKeysCache.subKey }
  }
  if (forceRefresh) {
    wbiKeysCache = { imgKey: '', subKey: '', expiresAt: 0 }
    removeStorageKey(WBI_STORAGE_KEY)
  }
  if (!wbiKeysPromise) {
    wbiKeysPromise = (async () => {
      // Note: /x/web-interface/nav returns code -101 ("未登录") anonymously while still populating wbi_img,
      // and does NOT require waiting for spi/GenWebTicket first — enabling parallel cold bootstrap!
      const cachedCookies = getValidVisitorCookieState()
      const navHeaders = {
        'User-Agent': deviceForger.getUserAgent(),
        Referer: `${BILI_WWW}/`,
        Origin: BILI_WWW,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...(cachedCookies?.cookieStr ? { Cookie: cachedCookies.cookieStr } : {}),
      }

      let json = null
      try {
        const res = await transportFetch(WBI_NAV_URL, {
          method: 'GET',
          headers: navHeaders,
          responseType: 'json',
        })
        if (res.ok && res.data && typeof res.data === 'object' && (res.data.code === 0 || res.data.code === -101)) {
          json = res.data
        }
      } catch {
        // Fallback below with full visitor cookies
      }

      if (!json) {
        json = await biliApiGet(WBI_NAV_URL, {
          cookieMode: 'visitor',
          allowCodes: [-101],
        })
      }

      const imgUrl = json.data?.wbi_img?.img_url
      const subUrl = json.data?.wbi_img?.sub_url
      if (!imgUrl || !subUrl) {
        throw new Error('WBI keys not found in nav response')
      }

      const extractStem = (u) => {
        const last = u.split('/').pop() || ''
        return last.split('.')[0] || ''
      }
      const imgKey = extractStem(imgUrl)
      const subKey = extractStem(subUrl)
      if (!imgKey || !subKey) {
        throw new Error('Could not extract WBI keys from nav URLs')
      }

      wbiKeysCache = {
        imgKey,
        subKey,
        expiresAt: Date.now() + 2 * 3600 * 1000,
      }
      writeStorageJson(WBI_STORAGE_KEY, wbiKeysCache)
      return { imgKey, subKey }
    })().finally(() => {
      wbiKeysPromise = null
    })
  }
  return await wbiKeysPromise
}

/**
 * Sign a Bilibili Web WBI endpoint URL with query parameters.
 * @param {string} baseUrl
 * @param {Record<string, string | number>} [params]
 * @returns {Promise<string>}
 */
export async function encWbi(baseUrl, params = {}) {
  const { imgKey, subKey } = await fetchWbiKeys()
  const mixinKey = getMixinKey(imgKey, subKey)
  const { query, w_rid: wRid } = signWbiParams(params, mixinKey)
  const sep = baseUrl.includes('?') ? '&' : '?'
  return `${baseUrl}${sep}${query}&w_rid=${wRid}`
}

/**
 * Sign a Bilibili Android Client API (`app.bilibili.com`) URL using MD5 AppSign.
 * @param {string} baseUrl
 * @param {Record<string, string | number>} [params]
 * @returns {string}
 */
export function appSign(baseUrl, params = {}) {
  const allParams = {}
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) {
      allParams[k] = String(v)
    }
  }
  allParams.appkey = APP_KEY
  if (!allParams.ts) {
    allParams.ts = String(Math.floor(Date.now() / 1000))
  }

  const sortedKeys = Object.keys(allParams).sort()
  const query = sortedKeys
    .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(allParams[k])}`)
    .join('&')

  const sign = md5(query + APP_SEC)
  const sep = baseUrl.includes('?') ? '&' : '?'
  return `${baseUrl}${sep}${query}&sign=${sign}`
}

/**
 * Perform a WBI-signed GET that re-signs fresh params if a -352 / 412 retry occurs.
 * @param {string} baseUrl
 * @param {() => Record<string, string | number>} buildParams
 * @param {{
 *   cookieMode?: 'visitor' | 'user' | 'none',
 *   referer?: string,
 *   allowCodes?: number[]
 * }} [options]
 */
async function biliWbiGet(baseUrl, buildParams, options = {}) {
  const { cookieMode = 'visitor', referer = `${BILI_WWW}/`, allowCodes = [] } = options
  const signedUrl = await encWbi(baseUrl, buildParams())
  const res = await biliRequest(signedUrl, {
    cookieMode,
    referer,
    responseType: 'json',
    retryOnRiskControl: false,
  })

  const needsRetry =
    res.status === 412 ||
    (res.ok && res.data && res.data.code === -352)

  if (needsRetry && cookieMode !== 'none') {
    await Promise.all([
      ensureVisitorCookies(true),
      fetchWbiKeys(true),
    ])
    const retryUrl = await encWbi(baseUrl, buildParams())
    const retryRes = await biliRequest(retryUrl, {
      cookieMode,
      referer,
      responseType: 'json',
      retryOnRiskControl: false,
    })
    if (!retryRes.ok) {
      throw new Error(`Bilibili HTTP error: ${retryRes.status}`)
    }
    const retryJson = retryRes.data
    if (!retryJson || typeof retryJson !== 'object') {
      throw new Error('Bilibili API returned non-JSON response')
    }
    if (retryJson.code === 0 || allowCodes.includes(retryJson.code)) {
      return retryJson
    }
    const err = new Error(`Bilibili API error ${retryJson.code}: ${retryJson.message || ''}`.trim())
    err.biliCode = retryJson.code
    throw err
  }

  if (!res.ok) {
    throw new Error(`Bilibili HTTP error: ${res.status}`)
  }
  const json = res.data
  if (!json || typeof json !== 'object') {
    throw new Error('Bilibili API returned non-JSON response')
  }
  if (json.code === 0 || allowCodes.includes(json.code)) {
    return json
  }
  const err = new Error(`Bilibili API error ${json.code}: ${json.message || ''}`.trim())
  err.biliCode = json.code
  throw err
}

// ---- Video Metadata Hints LRU & Normalization Helpers ----

const VIDEO_META_HINTS_MAX = 500
const videoMetaHints = new Map()

function rememberVideoMetaHint(bvid, aid, cid) {
  if (!bvid || typeof bvid !== 'string') return
  const numAid = Number(aid)
  const numCid = Number(cid)
  if (!Number.isFinite(numAid) || numAid <= 0 || !Number.isFinite(numCid) || numCid <= 0) {
    return
  }
  if (videoMetaHints.has(bvid)) {
    videoMetaHints.delete(bvid)
  } else if (videoMetaHints.size >= VIDEO_META_HINTS_MAX) {
    const oldestKey = videoMetaHints.keys().next().value
    if (oldestKey !== undefined) {
      videoMetaHints.delete(oldestKey)
    }
  }
  videoMetaHints.set(bvid, { aid: Math.trunc(numAid), cid: Math.trunc(numCid) })
}

function getVideoMetaHint(bvid) {
  if (!bvid || !videoMetaHints.has(bvid)) return null
  const entry = videoMetaHints.get(bvid)
  // Refresh LRU recency
  videoMetaHints.delete(bvid)
  videoMetaHints.set(bvid, entry)
  return entry
}

function normalizeArchiveVideo(item) {
  const aid = Number(item.aid ?? item.id) || 0
  const bvid = item.bvid || (aid ? av2bv(aid) : '')
  const cid = Number(item.cid) || undefined
  const pubSec = Number(item.pubdate ?? item.ctime ?? item.created) || 0

  if (bvid && aid && cid) {
    rememberVideoMetaHint(bvid, aid, cid)
  }

  return {
    type: 'video',
    videoId: bvid || '',
    aid,
    cid,
    title: stripHtmlAndUnescape(item.title || ''),
    author: unescapeHtml(item.owner?.name ?? item.author ?? ''),
    authorId: String(item.owner?.mid ?? item.mid ?? ''),
    authorThumbnail: fixUrl(item.owner?.face ?? item.upic),
    videoThumbnails: [{ url: fixUrl(item.pic ?? item.cover), quality: 'high' }],
    lengthSeconds: parseDurationString(item.duration ?? item.length),
    viewCount: Number(item.stat?.view ?? item.play) || 0,
    danmakuCount: Number(item.stat?.danmaku ?? item.danmaku ?? item.video_review) || 0,
    published: pubSec * 1000,
    description: unescapeHtml(item.desc ?? item.description ?? ''),
    isLive: false,
    isUpcoming: false,
  }
}

// ---- CDN Host EWMA Scoring & Mirror Ranking ----

const CDN_EWMA_ALPHA = 0.35
const CDN_ERROR_COOLDOWN_MS = 60 * 1000
const CDN_RANGE_BUG_COOLDOWN_MS = 180 * 1000

const cdnHostStats = new Map()

function normalizeCdnHost(hostOrUrl) {
  if (!hostOrUrl || typeof hostOrUrl !== 'string') return ''
  const trimmed = hostOrUrl.trim()
  if (!trimmed) return ''
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).hostname.toLowerCase()
    } catch {
      return ''
    }
  }
  return trimmed.split('/')[0].split(':')[0].toLowerCase()
}

function isDemotedCdnUrl(url) {
  if (!url || typeof url !== 'string') return false
  if (isLiveStreamUrl(url)) return false
  return isPcdnHost(url) || isMcdnHost(url)
}

function getInitialCdnPrior(hostname) {
  if (!hostname) return 60
  if (isPcdnHost(hostname, { portHeuristic: false }) || isMcdnHost(hostname)) {
    return 10
  }
  // Akamai overseas mirror: empirically ~20-50ms TTFB, 14-29 MB/s
  if (hostname.includes('mirrorakam') || hostname.endsWith('.akamaized.net')) {
    return 85
  }
  // Slower overseas mirrors (check cosov / *ov BEFORE standard mainland mirrorcos/mirrorali/mirrorhw)
  if (hostname.includes('mirrorcosov') || /mirror[a-z\d]*ov\./i.test(hostname)) {
    return 55
  }
  // Fast standard mainland mirrors
  if (
    hostname.includes('mirrorali') ||
    hostname.includes('mirrorhw') ||
    hostname.includes('mirrorcos') ||
    hostname.includes('mirror08') ||
    hostname.includes('mirrorbs') ||
    hostname.includes('mirrorbd')
  ) {
    return 80
  }
  return 65
}

function getDecayedPenalty(penalty, lastAt, cooldownMs, now) {
  if (!penalty || !lastAt) return 0
  const elapsed = Math.max(0, now - lastAt)
  if (elapsed >= cooldownMs) return 0
  return penalty * (1 - elapsed / cooldownMs)
}

function computeCdnHostScore(hostname, now = Date.now()) {
  const prior = getInitialCdnPrior(hostname)
  const entry = hostname ? cdnHostStats.get(hostname) : null
  if (!entry) return prior

  let baseScore = prior
  if (entry.sampleCount > 0) {
    const hasTtfb = entry.ewmaTtfbMs != null && entry.ewmaTtfbMs > 0
    const hasBps = entry.ewmaBytesPerSec != null && entry.ewmaBytesPerSec > 0
    const ttfbScore = hasTtfb ? 50 / (1 + entry.ewmaTtfbMs / 150) : null
    const mbPerSec = hasBps ? entry.ewmaBytesPerSec / (1024 * 1024) : 0
    const bwScore = hasBps ? Math.min(50, Math.log2(1 + Math.max(0, mbPerSec)) * 11) : null

    let observed = prior
    if (ttfbScore != null && bwScore != null) {
      observed = ttfbScore + bwScore
    } else if (ttfbScore != null) {
      observed = ttfbScore * 2
    } else if (bwScore != null) {
      observed = bwScore * 2
    }

    const weight = entry.sampleCount === 1 ? 0.85 : 1
    baseScore = observed * weight + prior * (1 - weight)
  }

  const errPenalty = getDecayedPenalty(entry.errorPenalty, entry.lastErrorAt, CDN_ERROR_COOLDOWN_MS, now)
  const rangePenalty = getDecayedPenalty(entry.rangeBugPenalty, entry.lastRangeBugAt, CDN_RANGE_BUG_COOLDOWN_MS, now)

  return baseScore - errPenalty - rangePenalty
}

/**
 * Update session-level EWMA CDN host score table (`cdnHostStats`).
 * Heavily penalizes `rangeBug` (e.g., Akamai `h3` HTTP `200 OK` on Range request) and errors
 * (with cooldown decay so transient errors recover after 60s), while rewarding low TTFB & high throughput.
 * @param {string} hostname
 * @param {{ ttfbMs?: number, bytesPerSec?: number, failed?: boolean, rangeBug?: boolean }} [sample]
 */
export function recordBiliCdnSample(hostname, { ttfbMs, bytesPerSec, failed = false, rangeBug = false } = {}) {
  const host = normalizeCdnHost(hostname)
  if (!host) return

  const now = Date.now()
  let entry = cdnHostStats.get(host)
  if (!entry) {
    entry = {
      ewmaTtfbMs: null,
      ewmaBytesPerSec: null,
      sampleCount: 0,
      errorPenalty: 0,
      rangeBugPenalty: 0,
      lastErrorAt: 0,
      lastRangeBugAt: 0,
      lastSuccessAt: 0,
    }
    cdnHostStats.set(host, entry)
  }

  // Decay existing penalties up to `now` before applying new update
  entry.errorPenalty = getDecayedPenalty(entry.errorPenalty, entry.lastErrorAt, CDN_ERROR_COOLDOWN_MS, now)
  entry.rangeBugPenalty = getDecayedPenalty(entry.rangeBugPenalty, entry.lastRangeBugAt, CDN_RANGE_BUG_COOLDOWN_MS, now)

  if (rangeBug) {
    entry.rangeBugPenalty = Math.min(300, entry.rangeBugPenalty + 150)
    entry.lastRangeBugAt = now
  }
  if (failed) {
    entry.errorPenalty = Math.min(120, entry.errorPenalty + 45)
    entry.lastErrorAt = now
  }

  if (!failed && !rangeBug) {
    const hasTtfb = typeof ttfbMs === 'number' && Number.isFinite(ttfbMs) && ttfbMs > 0
    const hasBps = typeof bytesPerSec === 'number' && Number.isFinite(bytesPerSec) && bytesPerSec > 0
    if (hasTtfb) {
      entry.ewmaTtfbMs = entry.ewmaTtfbMs == null
        ? ttfbMs
        : entry.ewmaTtfbMs * (1 - CDN_EWMA_ALPHA) + ttfbMs * CDN_EWMA_ALPHA
    }
    if (hasBps) {
      entry.ewmaBytesPerSec = entry.ewmaBytesPerSec == null
        ? bytesPerSec
        : entry.ewmaBytesPerSec * (1 - CDN_EWMA_ALPHA) + bytesPerSec * CDN_EWMA_ALPHA
    }
    if (hasTtfb || hasBps) {
      entry.sampleCount += 1
      entry.lastSuccessAt = now
      if (entry.errorPenalty > 0) {
        entry.errorPenalty *= 0.5
        entry.lastErrorAt = now
      }
    }
  }
}

/**
 * Deduplicate and rank candidate Bilibili media stream URLs by live `cdnHostStats` score & initial priors.
 * - Unwraps `*.szbdyd.com` `xy_usource` URLs (when non-live) so clean upstream UPOS hosts are promoted.
 * - Demotes (never drops!) M-CDN & PCDN (`mcdn.bilivideo`, `mountaintoys`, `nexusedgeio`, `ahdohpiechei`,
 *   `mirror14b`, `upos-*302*`, bare IPv4, non-default ports, `os=mcdn`, `szbdyd.com`, `xy*.bilivideo`, `pcdn`)
 *   behind clean issued backups.
 * @param {string[]} urls
 * @returns {string[]}
 */
export function rankBiliCdnUrls(urls) {
  if (!Array.isArray(urls) || urls.length === 0) return []

  const deduped = []
  const seen = new Set()
  const pushUnique = (u) => {
    if (u && !seen.has(u)) {
      seen.add(u)
      deduped.push(u)
    }
  }

  for (const raw of urls) {
    const normalized = fixUrl(raw)
    if (!normalized) continue
    if (!isLiveStreamUrl(normalized)) {
      const unwrapped = unwrapSzbdydUrl(normalized)
      if (unwrapped && !isDemotedCdnUrl(unwrapped)) {
        pushUnique(unwrapped)
      }
    }
    pushUnique(normalized)
  }

  if (deduped.length <= 1) return deduped

  const now = Date.now()
  const decorated = deduped.map((url, index) => ({
    url,
    index,
    demoted: isDemotedCdnUrl(url),
    score: computeCdnHostScore(normalizeCdnHost(url), now),
  }))

  decorated.sort((a, b) => {
    if (a.demoted !== b.demoted) {
      return a.demoted ? 1 : -1
    }
    if (b.score !== a.score) {
      return b.score - a.score
    }
    return a.index - b.index
  })

  return decorated.map(item => item.url)
}

// ---- Video Info & >480p PlayURL ----

function orderStreamUrls(stream) {
  const raw = []
  const primary = stream.baseUrl || stream.base_url || stream.url
  if (primary) raw.push(primary)

  const backups = stream.backupUrl || stream.backup_url
  if (Array.isArray(backups)) {
    for (const u of backups) {
      if (u) raw.push(u)
    }
  }

  return rankBiliCdnUrls(raw)
}

/**
 * Pick the lowest-bitrate DASH audio stream (`30216` preferred, ranked via `rankBiliCdnUrls`)
 * for local SponsorSkipperNet audio scanning without extra API calls.
 * @param {any} dash
 * @returns {{
 *   id: number,
 *   urls: string[],
 *   initRange: string,
 *   indexRange: string,
 *   bandwidth: number,
 *   mimeType: string,
 *   codecs: string
 * } | null}
 */
export function selectAudioScanStream(dash) {
  const rawAudios = Array.isArray(dash?.audio) ? dash.audio : []
  if (rawAudios.length === 0) {
    return null
  }

  const candidates = []
  for (const stream of rawAudios) {
    if (!stream || typeof stream !== 'object') {
      continue
    }
    const urls = orderStreamUrls(stream)
    const segmentBase = getSegmentBaseInfo(stream)
    if (urls.length === 0 || !segmentBase) {
      continue
    }
    candidates.push({
      id: Number(stream.id) || 0,
      urls,
      initRange: segmentBase.initRange,
      indexRange: segmentBase.indexRange,
      bandwidth: Number(stream.bandwidth) || 0,
      mimeType: stream.mimeType || stream.mime_type || 'audio/mp4',
      codecs: stream.codecs || ''
    })
  }

  if (candidates.length === 0) {
    return null
  }

  const preferred30216 = candidates.find(item => item.id === 30216)
  if (preferred30216) {
    return preferred30216
  }

  const aacCandidates = candidates.filter(item => item.codecs.toLowerCase().startsWith('mp4a'))
  const pool = aacCandidates.length > 0 ? aacCandidates : candidates
  pool.sort((a, b) => {
    const bwA = a.bandwidth > 0 ? a.bandwidth : Infinity
    const bwB = b.bandwidth > 0 ? b.bandwidth : Infinity
    return bwA - bwB
  })
  return pool[0]
}

function extractDeadlineFromUrl(url) {
  if (!url) return null
  try {
    const parsed = new URL(url)
    const raw = parsed.searchParams.get('deadline') || parsed.searchParams.get('expire')
    if (!raw) return null
    const sec = Number(raw)
    if (!Number.isFinite(sec) || sec <= 0) return null
    return new Date(sec * 1000)
  } catch {
    return null
  }
}

/**
 * Fetch complete Bilibili video metadata + DASH/durl streaming info (>480p via `try_look=1`).
 * @param {string} bvid
 * @param {number} [page]
 */
export async function getBilibiliVideoInfo(bvid, page = 1) {
  const resolvedBvid = resolveBvid(bvid)
  if (!resolvedBvid) {
    throw new Error(`Invalid Bilibili video ID: ${bvid}`)
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1)
  const referer = `${BILI_WWW}/video/${resolvedBvid}`
  const playCookieMode = hasUserSessdata() ? 'user' : 'visitor'
  const hint = pageNum === 1 ? getVideoMetaHint(resolvedBvid) : null

  const fetchViewWbi = async () => {
    try {
      return await biliWbiGet(
        VIEW_WBI_URL,
        () => ({ bvid: resolvedBvid }),
        { cookieMode: 'visitor', referer }
      )
    } catch {
      return await biliApiGet(
        `${VIEW_URL}?bvid=${encodeURIComponent(resolvedBvid)}`,
        { cookieMode: 'visitor', referer }
      )
    }
  }

  const fetchPlayData = async (aidVal, cidVal) => {
    const buildPlayParams = () => {
      const params = {
        avid: String(aidVal),
        bvid: resolvedBvid,
        cid: String(cidVal),
        qn: '120',
        fnver: '0',
        fnval: '4048',
        fourk: '1',
        web_location: '1315873',
        ...deviceForger.getDmImgParams(),
      }
      // CRITICAL: try_look=1 unlocks 720p & 1080p DASH streams anonymously!
      // Omit when user has provided SESSDATA.
      if (!hasUserSessdata()) {
        params.try_look = '1'
      }
      return params
    }

    let playJson = await biliWbiGet(PLAYURL_WBI_URL, buildPlayParams, {
      cookieMode: playCookieMode,
      referer,
    })
    let playData = playJson.data

    // Check risk-control captcha voucher (`v_voucher`)
    if (playData && !playData.dash && !playData.durl && playData.v_voucher) {
      await Promise.all([
        ensureVisitorCookies(true),
        fetchWbiKeys(true),
      ])
      playJson = await biliWbiGet(PLAYURL_WBI_URL, buildPlayParams, {
        cookieMode: playCookieMode,
        referer,
      })
      playData = playJson.data
      if (playData && !playData.dash && !playData.durl && playData.v_voucher) {
        throw new Error('Bilibili anti-bot challenge triggered (v_voucher)')
      }
    }

    return playData
  }

  let viewJson
  let speculativePlayResult = null

  if (hint) {
    // Warm path with cached { aid, cid } hint: ensure cookies + WBI ready (0ms when warm),
    // then fire view AND playurl in parallel (1 RTT total!)
    await Promise.all([
      ensureVisitorCookies(false),
      fetchWbiKeys(false),
    ])

    const [viewRes, playRes] = await Promise.allSettled([
      fetchViewWbi(),
      fetchPlayData(hint.aid, hint.cid),
    ])

    if (viewRes.status === 'rejected') {
      throw viewRes.reason
    }
    viewJson = viewRes.value
    speculativePlayResult = playRes
  } else if (!getValidVisitorCookieState() || !hasValidWbiKeys()) {
    // Cold direct URL without cached cid: fire non-WBI VIEW_URL in parallel with
    // visitor cookie + WBI key bootstrap (cuts cold Watch from 5 serial hops to 2 hops!)
    const fastViewPromise = biliRequest(
      `${VIEW_URL}?bvid=${encodeURIComponent(resolvedBvid)}`,
      {
        cookieMode: 'visitor-fast',
        referer,
        responseType: 'json',
        retryOnRiskControl: false,
      }
    ).then(res => (res.ok && res.data?.code === 0 && res.data?.data ? res.data : null))

    const [fastViewRes] = await Promise.allSettled([
      fastViewPromise,
      ensureVisitorCookies(false),
      fetchWbiKeys(false),
    ])

    if (fastViewRes.status === 'fulfilled' && fastViewRes.value) {
      viewJson = fastViewRes.value
    } else {
      viewJson = await fetchViewWbi()
    }
  } else {
    viewJson = await fetchViewWbi()
  }

  const videoData = viewJson.data
  if (!videoData) {
    throw new Error(`Video metadata missing for ${resolvedBvid}`)
  }

  const pages = (videoData.pages || []).map(p => ({
    cid: p.cid,
    page: p.page,
    part: unescapeHtml(p.part || ''),
    duration: Number(p.duration) || 0,
    width: p.dimension?.width || 0,
    height: p.dimension?.height || 0,
  }))

  const activePage =
    pages.find(p => p.page === pageNum) ||
    pages[pageNum - 1] ||
    pages[0] || {
      cid: videoData.cid,
      page: 1,
      part: '',
      duration: Number(videoData.duration) || 0,
      width: 0,
      height: 0,
    }

  const cid = activePage.cid || videoData.cid
  if (!cid) {
    throw new Error(`Could not determine cid for ${resolvedBvid}`)
  }

  // Always cache page-1 { aid, cid } hint for future 1-RTT parallel loads
  rememberVideoMetaHint(resolvedBvid, videoData.aid, pages[0]?.cid || videoData.cid)

  let playData
  if (
    speculativePlayResult &&
    hint &&
    Number(videoData.aid) === hint.aid &&
    Number(cid) === hint.cid
  ) {
    if (speculativePlayResult.status === 'fulfilled') {
      playData = speculativePlayResult.value
    } else {
      throw speculativePlayResult.reason
    }
  } else {
    playData = await fetchPlayData(videoData.aid, cid)
  }

  const authorName = unescapeHtml(videoData.owner?.name || '')
  const authorId = String(videoData.owner?.mid || '')
  const authorThumbnail = fixUrl(videoData.owner?.face)

  let ugcSeason = null
  if (videoData.ugc_season) {
    ugcSeason = {
      id: videoData.ugc_season.id,
      mid: String(videoData.ugc_season.mid || authorId),
      title: unescapeHtml(videoData.ugc_season.title || ''),
      cover: fixUrl(videoData.ugc_season.cover),
      epCount: Number(videoData.ugc_season.ep_count) || 0,
      episodes: (videoData.ugc_season.sections || []).flatMap(section =>
        (section.episodes || []).map(ep => {
          const epAid = Number(ep.aid) || 0
          const epBvid = ep.bvid || (epAid ? av2bv(epAid) : '')
          const epCid = Number(ep.cid) || undefined
          if (epBvid && epAid && epCid) {
            rememberVideoMetaHint(epBvid, epAid, epCid)
          }
          return {
            type: 'video',
            videoId: epBvid || '',
            aid: epAid,
            cid: epCid,
            title: unescapeHtml(ep.title || ep.arc?.title || ''),
            author: authorName,
            authorId: String(videoData.ugc_season.mid || authorId),
            authorThumbnail,
            videoThumbnails: [{ url: fixUrl(ep.arc?.pic || videoData.ugc_season.cover), quality: 'high' }],
            lengthSeconds: Number(ep.arc?.duration ?? ep.page?.duration) || 0,
            viewCount: Number(ep.arc?.stat?.view) || 0,
            danmakuCount: Number(ep.arc?.stat?.danmaku) || 0,
            published: (Number(ep.arc?.pubdate) || 0) * 1000,
            description: unescapeHtml(ep.arc?.desc || ''),
            isLive: false,
            isUpcoming: false,
          }
        })
      ),
    }
  }

  let normalizedDurl = null
  if (Array.isArray(playData?.durl) && playData.durl.length > 0) {
    normalizedDurl = playData.durl.map(entry => {
      const urls = orderStreamUrls(entry)
      const lengthMs = Number(entry.length) || 0
      return {
        order: Number(entry.order) || 1,
        url: urls[0] || '',
        backupUrl: urls.slice(1),
        lengthMs,
        lengthSeconds: Math.round(lengthMs / 1000),
        size: Number(entry.size) || 0,
      }
    })
  }

  const activeDuration =
    activePage.duration ||
    Number(playData?.dash?.duration) ||
    Number(videoData.duration) ||
    0

  return {
    videoId: resolvedBvid,
    aid: videoData.aid,
    cid,
    page: activePage.page || pageNum,
    title: unescapeHtml(videoData.title || ''),
    description: videoData.desc || '',
    thumbnail: fixUrl(videoData.pic),
    lengthSeconds: activeDuration,
    totalDurationSeconds: Number(videoData.duration) || activeDuration,
    viewCount: Number(videoData.stat?.view) || 0,
    likeCount: Number(videoData.stat?.like) || 0,
    coinCount: Number(videoData.stat?.coin) || 0,
    favoriteCount: Number(videoData.stat?.favorite) || 0,
    danmakuCount: Number(videoData.stat?.danmaku) || 0,
    shareCount: Number(videoData.stat?.share) || 0,
    replyCount: Number(videoData.stat?.reply) || 0,
    published: (Number(videoData.pubdate) || 0) * 1000,
    category: videoData.tname || '',
    author: authorName,
    authorId,
    authorThumbnail,
    staff: (videoData.staff || []).map(s => ({
      mid: String(s.mid || ''),
      title: s.title || '',
      name: unescapeHtml(s.name || ''),
      face: fixUrl(s.face),
      follower: Number(s.follower) || 0,
    })),
    pages,
    ugcSeason,
    dash: playData?.dash || null,
    audioScanStream: selectAudioScanStream(playData?.dash),
    durl: normalizedDurl,
    acceptQuality: playData?.accept_quality || [],
    acceptDescription: playData?.accept_description || [],
    isPaid: Boolean(videoData.rights?.pay),
  }
}

// ---- DASH MPD Generation (Shaka Player 5) ----

function getCodecFamily(stream) {
  if (stream.codecs) {
    const prefix = String(stream.codecs).split('.')[0].toLowerCase()
    if (prefix) return prefix
  }
  switch (Number(stream.codecid)) {
    case 7: return 'avc1'
    case 12: return 'hev1'
    case 13: return 'av01'
    default: return 'unknown'
  }
}

function getSegmentBaseInfo(stream) {
  const sb = stream.SegmentBase || stream.segment_base
  if (!sb) return null
  const initRange = sb.Initialization || sb.initialization || ''
  const indexRange = sb.indexRange || sb.index_range || ''
  if (!initRange || !indexRange) return null
  return { initRange, indexRange }
}

function isMediaTypeSupported(mimeType, codecs, skipCodecCheck) {
  if (skipCodecCheck || !codecs) return true
  if (typeof MediaSource === 'undefined' || typeof MediaSource.isTypeSupported !== 'function') {
    return true
  }
  try {
    return MediaSource.isTypeSupported(`${mimeType}; codecs="${codecs}"`)
  } catch {
    return true
  }
}

/**
 * Generate a Shaka Player 5 compliant DASH MPD XML + data URI from Bilibili `dash` JSON.
 * - Demotes M-CDN & PCDN hosts to last-resort fallback and ranks healthy mirrors via `rankBiliCdnUrls()`.
 * - Uses unique `<Representation id="v_${id}_${codecid}">` / `a_${id}`.
 * - Separates `<AdaptationSet>` per codec family (`avc1`, `av01`, `hev1`, audio codecs).
 * - Filters unsupported codecs via `MediaSource.isTypeSupported()` in browser environments.
 * @param {any} dashInput
 * @param {number} [durationSec]
 * @param {{ skipCodecCheck?: boolean }} [options]
 * @returns {{ manifestXml: string, manifestUri: string, expiryDate: Date | null }}
 */
export function generateBilibiliDashManifest(dashInput, durationSec = 0, options = {}) {
  const dash = dashInput?.dash || dashInput
  if (!dash || typeof dash !== 'object') {
    return { manifestXml: '', manifestUri: '', expiryDate: null }
  }

  const skipCodecCheck = Boolean(options.skipCodecCheck)
  const rawVideos = Array.isArray(dash.video) ? dash.video : []

  const rawAudios = []
  if (Array.isArray(dash.audio)) {
    rawAudios.push(...dash.audio)
  }
  if (dash.dolby?.audio) {
    if (Array.isArray(dash.dolby.audio)) {
      rawAudios.push(...dash.dolby.audio)
    } else {
      rawAudios.push(dash.dolby.audio)
    }
  }
  if (dash.flac?.audio) {
    if (Array.isArray(dash.flac.audio)) {
      rawAudios.push(...dash.flac.audio)
    } else {
      rawAudios.push(dash.flac.audio)
    }
  }

  const prepareStream = (stream, defaultMime) => {
    const urls = orderStreamUrls(stream)
    if (urls.length === 0) return null
    const mimeType = stream.mimeType || stream.mime_type || defaultMime
    const codecs = stream.codecs || ''
    return {
      id: stream.id,
      codecid: stream.codecid,
      codecFamily: getCodecFamily(stream),
      mimeType,
      codecs,
      bandwidth: Number(stream.bandwidth) || 0,
      width: Number(stream.width) || 0,
      height: Number(stream.height) || 0,
      frameRate: stream.frameRate || stream.frame_rate || '',
      sar: stream.sar || '1:1',
      urls,
      segmentBase: getSegmentBaseInfo(stream),
    }
  }

  let videoStreams = rawVideos
    .map(s => prepareStream(s, 'video/mp4'))
    .filter(Boolean)

  const supportedVideos = videoStreams.filter(s => isMediaTypeSupported(s.mimeType, s.codecs, skipCodecCheck))
  if (supportedVideos.length > 0) {
    videoStreams = supportedVideos
  }

  let audioStreams = rawAudios
    .map(s => prepareStream(s, 'audio/mp4'))
    .filter(Boolean)

  const supportedAudios = audioStreams.filter(s => isMediaTypeSupported(s.mimeType, s.codecs, skipCodecCheck))
  if (supportedAudios.length > 0) {
    audioStreams = supportedAudios
  }

  if (videoStreams.length === 0 && audioStreams.length === 0) {
    return { manifestXml: '', manifestUri: '', expiryDate: null }
  }

  const effectiveDuration = Number(dash.duration) || Number(durationSec) || 0
  const usedIds = new Set()
  const makeUniqueId = (base) => {
    if (!usedIds.has(base)) {
      usedIds.add(base)
      return base
    }
    let suffix = 1
    while (usedIds.has(`${base}_${suffix}`)) {
      suffix++
    }
    const candidate = `${base}_${suffix}`
    usedIds.add(candidate)
    return candidate
  }

  // Group video streams by codec family
  const videoByCodec = new Map()
  for (const stream of videoStreams) {
    const key = stream.codecFamily
    if (!videoByCodec.has(key)) {
      videoByCodec.set(key, [])
    }
    videoByCodec.get(key).push(stream)
  }

  const codecOrder = ['avc1', 'av01', 'hev1', 'hvc1']
  const sortedVideoGroups = Array.from(videoByCodec.entries()).sort(([a], [b]) => {
    const ia = codecOrder.indexOf(a)
    const ib = codecOrder.indexOf(b)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
  })

  // Group audio streams by mimeType + codec family
  const audioByCodec = new Map()
  for (const stream of audioStreams) {
    const key = `${stream.mimeType}|${stream.codecFamily}`
    if (!audioByCodec.has(key)) {
      audioByCodec.set(key, [])
    }
    audioByCodec.get(key).push(stream)
  }

  let xml = '<?xml version="1.0" encoding="utf-8"?>\n'
  xml += '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"\n'
  xml += '     profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"\n'
  xml += '     type="static"\n'
  xml += '     minBufferTime="PT1.5S"\n'
  xml += `     mediaPresentationDuration="PT${effectiveDuration}S">\n`
  xml += '  <Period id="0">\n'

  for (const [, group] of sortedVideoGroups) {
    group.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth))
    const mimeType = group[0].mimeType || 'video/mp4'
    xml += `    <AdaptationSet mimeType="${escapeXml(mimeType)}" contentType="video" segmentAlignment="true" startWithSAP="1">\n`

    for (const stream of group) {
      const repId = makeUniqueId(`v_${stream.id}_${stream.codecid || stream.codecFamily}`)
      const codecAttr = stream.codecs ? ` codecs="${escapeXml(stream.codecs)}"` : ''
      const bwAttr = stream.bandwidth ? ` bandwidth="${stream.bandwidth}"` : ''
      const wAttr = stream.width ? ` width="${stream.width}"` : ''
      const hAttr = stream.height ? ` height="${stream.height}"` : ''
      const frAttr = stream.frameRate ? ` frameRate="${escapeXml(stream.frameRate)}"` : ''
      const sarAttr = stream.sar ? ` sar="${escapeXml(stream.sar)}"` : ' sar="1:1"'

      xml += `      <Representation id="${escapeXml(repId)}"${codecAttr}${bwAttr}${wAttr}${hAttr}${frAttr}${sarAttr}>\n`
      for (const u of stream.urls) {
        xml += `        <BaseURL>${escapeXml(u)}</BaseURL>\n`
      }
      if (stream.segmentBase) {
        xml += `        <SegmentBase indexRange="${escapeXml(stream.segmentBase.indexRange)}" indexRangeExact="true">\n`
        xml += `          <Initialization range="${escapeXml(stream.segmentBase.initRange)}"/>\n`
        xml += '        </SegmentBase>\n'
      }
      xml += '      </Representation>\n'
    }

    xml += '    </AdaptationSet>\n'
  }

  for (const [, group] of audioByCodec.entries()) {
    group.sort((a, b) => b.bandwidth - a.bandwidth)
    const mimeType = group[0].mimeType || 'audio/mp4'
    xml += `    <AdaptationSet mimeType="${escapeXml(mimeType)}" contentType="audio" segmentAlignment="true" startWithSAP="1">\n`

    for (const stream of group) {
      const repId = makeUniqueId(`a_${stream.id}`)
      const codecAttr = stream.codecs ? ` codecs="${escapeXml(stream.codecs)}"` : ''
      const bwAttr = stream.bandwidth ? ` bandwidth="${stream.bandwidth}"` : ''

      xml += `      <Representation id="${escapeXml(repId)}"${codecAttr}${bwAttr}>\n`
      for (const u of stream.urls) {
        xml += `        <BaseURL>${escapeXml(u)}</BaseURL>\n`
      }
      if (stream.segmentBase) {
        xml += `        <SegmentBase indexRange="${escapeXml(stream.segmentBase.indexRange)}" indexRangeExact="true">\n`
        xml += `          <Initialization range="${escapeXml(stream.segmentBase.initRange)}"/>\n`
        xml += '        </SegmentBase>\n'
      }
      xml += '      </Representation>\n'
    }

    xml += '    </AdaptationSet>\n'
  }

  xml += '  </Period>\n'
  xml += '</MPD>\n'

  const firstUrl = videoStreams[0]?.urls[0] || audioStreams[0]?.urls[0] || ''
  const expiryDate = extractDeadlineFromUrl(firstUrl)
  const manifestUri = `data:application/dash+xml;charset=utf-8,${encodeURIComponent(xml)}`

  return {
    manifestXml: xml,
    manifestUri,
    expiryDate,
  }
}

// ---- Related Videos, Tags, Player V2 (Chapters & Subtitles), Storyboard, Danmaku ----

/**
 * Fetch related videos for a Bilibili video.
 * @param {string} bvid
 */
export async function getBilibiliRelated(bvid) {
  const resolvedBvid = resolveBvid(bvid)
  if (!resolvedBvid) return []

  const json = await biliApiGet(
    `${RELATED_URL}?bvid=${encodeURIComponent(resolvedBvid)}`,
    {
      cookieMode: 'visitor',
      referer: `${BILI_WWW}/video/${resolvedBvid}`,
    }
  )
  return (Array.isArray(json.data) ? json.data : []).map(normalizeArchiveVideo)
}

/**
 * Fetch tag names for a Bilibili video.
 * @param {string} bvid
 * @returns {Promise<string[]>}
 */
export async function getBilibiliTags(bvid) {
  const resolvedBvid = resolveBvid(bvid)
  if (!resolvedBvid) return []

  const json = await biliApiGet(
    `${TAGS_URL}?bvid=${encodeURIComponent(resolvedBvid)}`,
    {
      cookieMode: 'visitor',
      referer: `${BILI_WWW}/video/${resolvedBvid}`,
    }
  )
  return (Array.isArray(json.data) ? json.data : [])
    .map(t => t?.tag_name)
    .filter(Boolean)
}

function formatVttTimestamp(seconds) {
  const safe = Math.max(0, Number(seconds) || 0)
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`
}

function escapeVttText(text) {
  return String(text)
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replaceAll(/\n{2,}/g, '\n')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('-->', '--\u200B>')
}

function bccToVtt(bccJson) {
  const body = bccJson?.body
  if (!Array.isArray(body) || body.length === 0) return ''

  const lines = ['WEBVTT', '']
  for (const cue of body) {
    if (cue.content == null || cue.content === '') continue
    const fromSec = Math.max(0, Number(cue.from) || 0)
    const rawToSec = Number(cue.to)
    const toSec = Number.isFinite(rawToSec) && rawToSec > fromSec ? rawToSec : fromSec + 0.1
    const from = formatVttTimestamp(fromSec)
    const to = formatVttTimestamp(toSec)
    lines.push(`${from} --> ${to}`, escapeVttText(cue.content), '')
  }
  return lines.join('\n')
}

function normalizeBiliLanguageCode(lan) {
  if (!lan || typeof lan !== 'string') return 'und'
  const stripped = lan.replace(/^ai-/i, '')
  if (stripped.toLowerCase() === 'zh') return 'zh-CN'
  return stripped
}

/**
 * Format chapter start time in seconds as `"M:SS"` or `"H:MM:SS"`.
 * @param {number} seconds
 */
function formatChapterTimestamp(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}

/**
 * Fetch subtitle metadata from `/x/v2/dm/view` (returns signed `aisubtitle.hdslb.com` URLs
 * for both creator and AI-generated subtitles even without login / SESSDATA).
 * @param {number} aid
 * @param {number | string} cid
 * @returns {Promise<Array<object>>}
 */
async function fetchDmViewSubtitles(aid, cid) {
  const url = `${DM_VIEW_URL}?type=1&oid=${encodeURIComponent(String(cid))}&pid=${encodeURIComponent(String(aid))}`
  const cookieModes = hasUserSessdata() ? ['user', 'visitor', 'none'] : ['visitor', 'none']

  for (const cookieMode of cookieModes) {
    try {
      const resp = await biliRequest(url, {
        cookieMode,
        responseType: 'json',
        retryOnRiskControl: false,
      })
      if (resp.ok && resp.data && resp.data.code === 0) {
        const list = resp.data.data?.subtitle?.subtitles
        if (Array.isArray(list) && list.some(s => Boolean(s?.subtitle_url))) {
          return list
        }
        return Array.isArray(list) ? list : []
      }
    } catch {
      // Try next cookie mode
    }
  }
  return []
}

/**
 * Fetch chapters (`view_points`) and subtitles (converted BCC -> WebVTT) from `/x/player/wbi/v2`,
 * falling back to `/x/v2/dm/view` for anonymous subtitle tracks when `/x/player/wbi/v2` omits
 * subtitle URLs (`need_login_subtitle: true`).
 * @param {number | string} aid
 * @param {number | string} cid
 */
export async function getBilibiliPlayerV2(aid, cid) {
  const resolvedAid = resolveAid(aid)
  if (!resolvedAid || !cid) {
    return { chapters: [], captions: [], needLoginSubtitle: false }
  }

  let data = {}
  const cookieMode = hasUserSessdata() ? 'user' : 'visitor'
  try {
    const json = await biliWbiGet(
      PLAYER_V2_WBI_URL,
      () => ({
        aid: String(resolvedAid),
        cid: String(cid),
        web_location: '1315873',
        ...deviceForger.getDmImgParams(),
      }),
      { cookieMode }
    )
    data = json.data || {}
  } catch (err) {
    console.warn('Failed to fetch Bilibili player/wbi/v2, will still try dm/view subtitles:', err)
  }

  const chapters = (Array.isArray(data.view_points) ? data.view_points : []).map(vp => {
    const startSeconds = Number(vp.from) || 0
    return {
      title: unescapeHtml(vp.content || ''),
      startSeconds,
      endSeconds: Number(vp.to) || 0,
      timestamp: formatChapterTimestamp(startSeconds),
      thumbnail: resizeBiliImage(vp.imgUrl || vp.logoUrl, { width: 320, height: 180 }),
    }
  })

  let subtitleList = Array.isArray(data.subtitle?.subtitles) ? data.subtitle.subtitles : []
  if (!subtitleList.some(sub => Boolean(sub?.subtitle_url))) {
    const dmSubtitles = await fetchDmViewSubtitles(resolvedAid, cid)
    if (dmSubtitles.some(sub => Boolean(sub?.subtitle_url))) {
      subtitleList = dmSubtitles
    }
  }

  const captions = []
  const seenUrls = new Set()

  await Promise.all(
    subtitleList.map(async (sub) => {
      const subUrl = fixUrl(sub.subtitle_url)
      if (!subUrl || seenUrls.has(subUrl)) return
      seenUrls.add(subUrl)
      try {
        const resp = await biliRequest(subUrl, {
          cookieMode: 'none',
          responseType: 'json',
          retryOnRiskControl: false,
        })
        if (!resp.ok || !resp.data) return
        const vtt = bccToVtt(resp.data)
        if (!vtt) return
        captions.push({
          label: sub.lan_doc || sub.lan || 'Unknown',
          language: normalizeBiliLanguageCode(sub.lan),
          url: `data:text/vtt;charset=utf-8,${encodeURIComponent(vtt)}`,
          mimeType: 'text/vtt',
        })
      } catch (err) {
        console.warn('Failed to fetch Bilibili subtitle:', subUrl, err)
      }
    })
  )

  return {
    chapters,
    captions,
    needLoginSubtitle: Boolean(data.need_login_subtitle) && captions.length === 0,
  }
}

/**
 * Fetch seek-preview storyboard sprite sheets and return a WebVTT data URI (`#xywh=...`).
 * @param {string} bvid
 * @returns {Promise<string | null>}
 */
export async function getBilibiliStoryboardVtt(bvid) {
  const resolvedBvid = resolveBvid(bvid)
  if (!resolvedBvid) return null

  const json = await biliApiGet(
    `${VIDEOSHOT_URL}?index=1&bvid=${encodeURIComponent(resolvedBvid)}`,
    {
      cookieMode: 'visitor',
      referer: `${BILI_WWW}/video/${resolvedBvid}`,
    }
  )

  const data = json.data
  if (!data || !Array.isArray(data.image) || data.image.length === 0 || !Array.isArray(data.index) || data.index.length === 0) {
    return null
  }

  const images = data.image.map(fixUrl).filter(Boolean)
  if (images.length === 0) return null

  const timestamps = data.index
  const w = Number(data.img_x_size) || 160
  const h = Number(data.img_y_size) || 90
  const cols = Number(data.img_x_len) || 10
  const rows = Number(data.img_y_len) || 10
  const perSheet = cols * rows

  const blocks = ['WEBVTT']
  for (let i = 0; i < timestamps.length; i++) {
    const sheetIdx = Math.floor(i / perSheet)
    if (sheetIdx >= images.length) break

    const start = Number(timestamps[i]) || 0
    const nextStart = i + 1 < timestamps.length ? Number(timestamps[i + 1]) : start + 5
    const end = nextStart > start ? nextStart : start + 1

    const localIdx = i % perSheet
    const x = (localIdx % cols) * w
    const y = Math.floor(localIdx / cols) * h

    blocks.push(
      `${formatVttTimestamp(start)} --> ${formatVttTimestamp(end)}\n${images[sheetIdx]}#xywh=${x},${y},${w},${h}`
    )
  }

  if (blocks.length <= 1) return null
  const vtt = blocks.join('\n\n') + '\n'
  return `data:text/vtt;charset=utf-8,${encodeURIComponent(vtt)}`
}

function isLikelyJsonBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  return bytes.length > 0 && bytes[0] === 0x7b // '{'
}

/**
 * Fetch one 6-minute Danmaku segment (`segmentIndex` is 1-indexed).
 * Primary: Protobuf `/x/v2/dm/web/seg.so`; Fallback #1: WBI seg.so; Fallback #2 (seg 1): XML `list.so`.
 * @param {number | string} aid
 * @param {number | string} cid
 * @param {number} [segmentIndex]
 */
export async function getBilibiliDanmakuSegment(aid, cid, segmentIndex = 1) {
  const resolvedAid = resolveAid(aid)
  const seg = Math.max(1, parseInt(segmentIndex, 10) || 1)
  if (!cid) {
    return { state: 0, elems: [] }
  }

  // Primary: /x/v2/dm/web/seg.so (protobuf)
  try {
    const url = `${DM_SEG_URL}?type=1&oid=${encodeURIComponent(String(cid))}&pid=${encodeURIComponent(String(resolvedAid || 0))}&segment_index=${seg}`
    const res = await biliRequest(url, {
      cookieMode: 'visitor',
      responseType: 'arrayBuffer',
    })
    if (res.ok && res.data && !isLikelyJsonBuffer(res.data)) {
      return decodeDmSegMobileReply(res.data)
    }
  } catch (err) {
    console.warn('Primary danmaku seg.so failed, trying WBI fallback:', err)
  }

  // Fallback #1: WBI /x/v2/dm/wbi/web/seg.so (protobuf)
  try {
    const wbiUrl = await encWbi(DM_SEG_WBI_URL, {
      type: '1',
      oid: String(cid),
      pid: String(resolvedAid || 0),
      segment_index: String(seg),
      web_location: '1315873',
    })
    const res = await biliRequest(wbiUrl, {
      cookieMode: 'visitor',
      responseType: 'arrayBuffer',
    })
    if (res.ok && res.data && !isLikelyJsonBuffer(res.data)) {
      return decodeDmSegMobileReply(res.data)
    }
  } catch (err) {
    console.warn('WBI danmaku seg.so failed:', err)
  }

  // Fallback #2 (segment 1 only): XML /x/v1/dm/list.so -> comment.bilibili.com/{cid}.xml
  if (seg === 1) {
    for (const xmlUrl of [`${DM_XML_URL}?oid=${encodeURIComponent(String(cid))}`, `${BILI_COMMENT_CDN}/${encodeURIComponent(String(cid))}.xml`]) {
      try {
        const res = await biliRequest(xmlUrl, {
          cookieMode: xmlUrl.startsWith(BILI_API) ? 'visitor' : 'none',
          responseType: 'text',
          inflateRaw: true,
        })
        if (res.ok && typeof res.data === 'string' && res.data.includes('<d ')) {
          return parseDanmakuXml(res.data)
        }
      } catch (err) {
        console.warn('XML danmaku fallback failed:', xmlUrl, err)
      }
    }
  }

  return { state: 0, elems: [] }
}

// ---- Discovery Feeds: Popular, Ranking, Home Recommendations ----

/**
 * Fetch Bilibili paginated Popular feed (`/x/web-interface/popular`).
 * @param {number} [page]
 * @param {number} [pageSize]
 */
export async function getBilibiliPopular(page = 1, pageSize = 20) {
  const pn = Math.max(1, parseInt(page, 10) || 1)
  const ps = Math.max(1, parseInt(pageSize, 10) || 20)
  const json = await biliApiGet(
    `${POPULAR_URL}?pn=${pn}&ps=${ps}`,
    { cookieMode: 'visitor-fast' }
  )
  const list = Array.isArray(json.data?.list) ? json.data.list : []
  return {
    videos: list.map(normalizeArchiveVideo),
    hasMore: !json.data?.no_more && list.length > 0,
  }
}

/**
 * Fetch Bilibili Top 100 Ranking by category `rid` (`/x/web-interface/ranking/v2`).
 * @param {number} [rid]
 */
export async function getBilibiliRanking(rid = 0) {
  const json = await biliApiGet(
    `${RANKING_URL}?rid=${encodeURIComponent(String(rid))}&type=all`,
    { cookieMode: 'visitor-fast' }
  )
  const list = Array.isArray(json.data?.list) ? json.data.list : []
  return list.map(normalizeArchiveVideo)
}

let rcmdFreshIdx = 0

/**
 * Fetch Bilibili Home Recommendations (`/x/web-interface/wbi/index/top/feed/rcmd` primary,
 * with `/x/web-interface/index/top/rcmd` fallback).
 * Increments `fresh_idx` / `fresh_idx_1h` / `brush` / `fetch_row` per call so every
 * Refresh click returns fresh, distinct videos.
 * @param {number} [freshIdx]
 */
export async function getBilibiliHomeRcmd(freshIdx) {
  const idx = typeof freshIdx === 'number' && freshIdx > 0 ? freshIdx : ++rcmdFreshIdx

  try {
    const wbiJson = await biliWbiGet(
      HOME_RCMD_WBI_URL,
      () => ({
        web_location: '1430650',
        fresh_type: '4',
        feed_version: 'V8',
        homepage_ver: '1',
        fresh_idx: String(idx),
        fresh_idx_1h: String(idx),
        fetch_row: String((idx - 1) * 4 + 1),
        brush: String(idx),
        ps: '30',
      }),
      { cookieMode: 'visitor' }
    )
    const items = (Array.isArray(wbiJson.data?.item) ? wbiJson.data.item : [])
      .filter(item => item && item.goto === 'av' && item.bvid)
    if (items.length > 0) {
      return items.map(normalizeArchiveVideo)
    }
  } catch (err) {
    console.warn('Home WBI feed/rcmd failed, falling back to top/rcmd:', err)
  }

  const json = await biliApiGet(
    `${HOME_RCMD_URL}?fresh_type=3`,
    { cookieMode: 'visitor' }
  )
  return (Array.isArray(json.data?.item) ? json.data.item : [])
    .filter(item => item && item.goto === 'av' && item.bvid)
    .map(normalizeArchiveVideo)
}

// ---- Search & Autocomplete ----

function normalizeSearchUser(item) {
  const id = String(item.mid || '')
  const name = unescapeHtml(item.uname || '')
  const thumbnail = fixUrl(item.upic)
  const description = unescapeHtml(item.usign || '')
  const subscribers = Number(item.fans) || 0
  const videoCount = Number(item.videos) || 0

  return {
    type: 'channel',
    id,
    authorId: id,
    name,
    author: name,
    thumbnail,
    authorThumbnails: [{ url: thumbnail }],
    subscribers,
    subCount: subscribers,
    videos: videoCount,
    videoCount,
    description,
    descriptionShort: description,
    verified: item.official_verify?.type != null && item.official_verify.type !== -1,
    officialTitle: item.official_verify?.desc || '',
  }
}

function normalizeSearchBangumi(item) {
  const mediaId = item.media_id || 0
  const seasonId = item.season_id || 0
  const cover = fixUrl(item.cover)
  return {
    type: 'bangumi',
    id: String(seasonId || mediaId || ''),
    mediaId,
    seasonId,
    title: stripHtmlAndUnescape(item.title || ''),
    cover,
    videoThumbnails: [{ url: cover, quality: 'high' }],
    description: unescapeHtml(item.desc || ''),
    areas: item.areas || '',
    styles: item.styles || '',
    score: item.media_score?.score ?? null,
    epCount: Number(item.ep_size) || 0,
    published: (Number(item.pubtime) || 0) * 1000,
    url: fixUrl(item.url) || (seasonId ? `${BILI_WWW}/bangumi/play/ss${seasonId}` : ''),
  }
}

/**
 * Search Bilibili via `/x/web-interface/search/type` (with WBI fallback).
 * @param {string} query
 * @param {{ searchType?: string, order?: string, duration?: string, page?: number }} [options]
 */
export async function searchBilibili(query, { searchType = 'video', order = 'totalrank', duration = '0', page = 1 } = {}) {
  const trimmed = String(query || '').trim()
  if (!trimmed) {
    return { results: [], numResults: 0, numPages: 0, hasMore: false }
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1)
  const buildParams = () => {
    const params = {
      search_type: searchType,
      keyword: trimmed,
      page: String(pageNum),
      page_size: '20',
    }
    if (searchType === 'video') {
      params.order = order || 'totalrank'
      params.duration = String(duration ?? '0')
    }
    return params
  }

  let data = null

  // Primary: /x/web-interface/search/type with visitor cookies (avoids anonymous WBI v_voucher trap)
  try {
    const qs = new URLSearchParams(buildParams()).toString()
    const json = await biliApiGet(`${SEARCH_TYPE_URL}?${qs}`, {
      cookieMode: 'visitor',
      referer: `${BILI_SEARCH}/`,
    })
    if (json.data && !json.data.v_voucher) {
      data = json.data
    }
  } catch (err) {
    console.warn('Primary search/type failed, falling back to WBI search/type:', err)
  }

  // Fallback: WBI /x/web-interface/wbi/search/type
  if (!data) {
    const wbiJson = await biliWbiGet(
      SEARCH_TYPE_WBI_URL,
      () => ({
        ...buildParams(),
        web_location: '1430654',
        ...deviceForger.getDmImgParams(),
      }),
      {
        cookieMode: 'visitor',
        referer: `${BILI_SEARCH}/`,
      }
    )
    data = wbiJson.data || {}
  }

  const rawItems = Array.isArray(data.result) ? data.result : []

  let results
  if (searchType === 'bili_user') {
    results = rawItems.map(normalizeSearchUser)
  } else if (searchType === 'media_bangumi' || searchType === 'media_ft') {
    results = rawItems.map(normalizeSearchBangumi)
  } else {
    results = rawItems
      .filter(item => item && (item.bvid || item.aid))
      .map(normalizeArchiveVideo)
  }

  const numResults = Number(data.numResults) || results.length
  const numPages = Number(data.numPages) || (results.length > 0 ? pageNum : 0)

  return {
    results,
    numResults,
    numPages,
    hasMore: pageNum < numPages && results.length > 0,
  }
}

/**
 * Fetch Bilibili search autocomplete suggestions (`s.search.bilibili.com/main/suggest`).
 * @param {string} query
 * @returns {Promise<string[]>}
 */
export async function getBilibiliSearchSuggestions(query) {
  const trimmed = String(query || '').trim()
  if (!trimmed) return []

  const res = await biliRequest(
    `${SEARCH_SUGGEST_URL}?term=${encodeURIComponent(trimmed)}`,
    {
      cookieMode: 'none',
      referer: `${BILI_WWW}/`,
      responseType: 'json',
      retryOnRiskControl: false,
    }
  )

  if (!res.ok || !res.data) return []
  const tags = res.data.result?.tag
  if (!Array.isArray(tags)) return []
  return tags.map(t => t?.value).filter(Boolean)
}

// ---- Channel (UP主): Profile, 3-Tier Videos, Search, Collections ----

/**
 * Fetch Bilibili UP主 channel profile, banner, avatar, and stats via `/x/web-interface/card`.
 * @param {string | number} mid
 */
export async function getBilibiliChannelInfo(mid) {
  const midStr = String(mid || '').trim()
  if (!midStr) {
    throw new Error('Bilibili channel mid is required')
  }

  const json = await biliApiGet(
    `${CHANNEL_CARD_URL}?photo=true&mid=${encodeURIComponent(midStr)}`,
    {
      cookieMode: 'visitor',
      referer: `${BILI_SPACE}/${midStr}`,
    }
  )

  const data = json.data || {}
  const card = data.card || {}
  const space = data.space || {}

  return {
    id: String(card.mid || midStr),
    name: unescapeHtml(card.name || ''),
    thumbnail: fixUrl(card.face),
    banner: fixUrl(space.l_img || space.s_img),
    description: card.sign || '',
    subscribers: Number(data.follower ?? card.fans) || 0,
    videoCount: Number(data.archive_count) || 0,
    verified: card.Official?.type != null && card.Official.type !== -1,
    officialTitle: card.Official?.title || card.official_verify?.desc || '',
  }
}

/**
 * Fetch channel uploaded videos using 3-tier resilient strategy:
 * Tier 1: Android Client Cursor API (`app.bilibili.com/x/v2/space/archive/cursor`, immune to 412)
 * Tier 2: Web Space WBI fallback (`/x/space/wbi/arc/search`)
 * @param {string | number} mid
 * @param {{ order?: 'pubdate' | 'click', cursorAid?: string | null }} [options]
 */
export async function getBilibiliChannelVideos(mid, { order = 'pubdate', cursorAid = null } = {}) {
  const midStr = String(mid || '').trim()
  if (!midStr) {
    return { videos: [], hasNext: false, nextAid: null }
  }

  const sortOrder = order === 'click' ? 'click' : 'pubdate'
  const isWebFallbackCursor = typeof cursorAid === 'string' && cursorAid.startsWith('page:')

  // Tier 1: Android Client Cursor API (AppSign)
  if (!isWebFallbackCursor) {
    try {
      const appParams = {
        vmid: midStr,
        order: sortOrder,
        mobi_app: 'android',
      }
      if (cursorAid) {
        appParams.aid = String(cursorAid)
      }
      const signedUrl = appSign(CHANNEL_CURSOR_APP_URL, appParams)
      const json = await biliApiGet(signedUrl, {
        cookieMode: 'none',
        referer: `${BILI_SPACE}/${midStr}`,
      })

      const items = Array.isArray(json.data?.item) ? json.data.item : []
      const videos = items.map(item => {
        const aid = Number(item.param) || 0
        const bvid = item.bvid || (aid ? av2bv(aid) : '')
        const cid = Number(item.cid ?? item.first_cid) || undefined
        if (bvid && aid && cid) {
          rememberVideoMetaHint(bvid, aid, cid)
        }
        return {
          type: 'video',
          videoId: bvid || '',
          aid,
          cid,
          title: unescapeHtml(item.title || ''),
          author: unescapeHtml(item.author || ''),
          authorId: midStr,
          videoThumbnails: [{ url: fixUrl(item.cover), quality: 'high' }],
          lengthSeconds: Number(item.duration) || 0,
          viewCount: Number(item.play) || 0,
          danmakuCount: Number(item.danmaku) || 0,
          published: (Number(item.ctime) || 0) * 1000,
          description: '',
          isLive: false,
          isUpcoming: false,
        }
      })

      const hasNext = Boolean(json.data?.has_next) && items.length > 0
      const lastParam = items.length > 0 ? items[items.length - 1]?.param : null
      return {
        videos,
        hasNext,
        nextAid: hasNext && lastParam ? String(lastParam) : null,
      }
    } catch (err) {
      console.warn('Android channel cursor API failed, falling back to Web WBI:', err)
    }
  }

  // Tier 2: Web Space WBI fallback
  const pageNum = isWebFallbackCursor ? Math.max(1, parseInt(cursorAid.slice(5), 10) || 1) : 1
  const webJson = await biliWbiGet(
    CHANNEL_ARC_WBI_URL,
    () => ({
      mid: midStr,
      order: sortOrder,
      ps: '25',
      pn: String(pageNum),
      order_avoided: 'true',
      platform: 'web',
      web_location: '333.1387',
      ...deviceForger.getDmImgParams(),
    }),
    {
      cookieMode: 'visitor',
      referer: `${BILI_SPACE}/${midStr}/video`,
    }
  )

  const vlist = Array.isArray(webJson.data?.list?.vlist) ? webJson.data.list.vlist : []
  const videos = vlist.map(v => ({
    ...normalizeArchiveVideo(v),
    authorId: String(v.mid || midStr),
  }))
  const totalCount = Number(webJson.data?.page?.count) || 0
  const hasNext = pageNum * 25 < totalCount && videos.length > 0

  return {
    videos,
    hasNext,
    nextAid: hasNext ? `page:${pageNum + 1}` : null,
  }
}

/**
 * Search videos within a specific UP主 channel (Tier 3 cookie-free endpoint + client-side fallback).
 * @param {string | number} mid
 * @param {string} keyword
 * @param {number} [page]
 */
export async function searchBilibiliChannelVideos(mid, keyword, page = 1) {
  const midStr = String(mid || '').trim()
  const kw = String(keyword || '').trim()
  if (!midStr || !kw) {
    return { videos: [], hasMore: false }
  }

  const pn = Math.max(1, parseInt(page, 10) || 1)

  try {
    // CRITICAL: send WITHOUT cookies per PipePipe spec
    const url = `${CHANNEL_SEARCH_URL}?mid=${encodeURIComponent(midStr)}&keywords=${encodeURIComponent(kw)}&pn=${pn}&ps=20`
    const json = await biliApiGet(url, {
      cookieMode: 'none',
      referer: `${BILI_SPACE}/${midStr}`,
    })
    const archives = Array.isArray(json.data?.archives) ? json.data.archives : []
    const videos = archives.map(item => ({
      ...normalizeArchiveVideo(item),
      authorId: midStr,
    }))
    const total = Number(json.data?.page?.total) || 0
    return {
      videos,
      hasMore: pn * 20 < total && videos.length > 0,
    }
  } catch (err) {
    console.warn('Channel keyword search API failed, falling back to client-side cursor filter:', err)
  }

  // Client-side fallback via Tier 1 Android cursor API (up to 3 pages)
  const lowerKw = kw.toLowerCase()
  const matched = []
  let cursorAid = null
  for (let i = 0; i < 3; i++) {
    const res = await getBilibiliChannelVideos(midStr, { order: 'pubdate', cursorAid })
    for (const v of res.videos) {
      if (v.title.toLowerCase().includes(lowerKw) || v.description.toLowerCase().includes(lowerKw)) {
        matched.push(v)
      }
    }
    if (!res.hasNext || !res.nextAid) break
    cursorAid = res.nextAid
  }
  return { videos: matched, hasMore: false }
}

/**
 * Fetch a channel's Collections (合集 / seasons) and Series (系列 / series).
 * @param {string | number} mid
 * @param {number} [page]
 */
export async function getBilibiliChannelCollections(mid, page = 1) {
  const midStr = String(mid || '').trim()
  if (!midStr) {
    return { playlists: [], hasMore: false }
  }

  const pn = Math.max(1, parseInt(page, 10) || 1)
  const url = `${CHANNEL_COLLECTIONS_URL}?mid=${encodeURIComponent(midStr)}&page_num=${pn}&page_size=20`
  const json = await biliApiGet(url, {
    cookieMode: 'visitor',
    referer: `${BILI_SPACE}/${midStr}`,
  })

  const itemsLists = json.data?.items_lists || {}
  const seasons = Array.isArray(itemsLists.seasons_list) ? itemsLists.seasons_list : []
  const series = Array.isArray(itemsLists.series_list) ? itemsLists.series_list : []

  const playlists = []

  for (const s of seasons) {
    const meta = s.meta || {}
    const thumb = fixUrl(meta.cover || s.archives?.[0]?.pic)
    const ownerId = String(meta.mid || midStr)
    playlists.push({
      type: 'playlist',
      playlistId: `season:${ownerId}:${meta.season_id}`,
      title: unescapeHtml(meta.name || ''),
      description: meta.description || '',
      thumbnail: thumb,
      playlistThumbnail: thumb,
      author: '',
      authorId: ownerId,
      channelName: '',
      channelId: ownerId,
      videoCount: Number(meta.total) || 0,
      published: (Number(meta.ptime) || 0) * 1000,
      collectionType: 'season',
    })
  }

  for (const s of series) {
    const meta = s.meta || {}
    const thumb = fixUrl(s.archives?.[0]?.pic)
    const ownerId = String(meta.mid || midStr)
    playlists.push({
      type: 'playlist',
      playlistId: `series:${ownerId}:${meta.series_id}`,
      title: unescapeHtml(meta.name || ''),
      description: meta.description || '',
      thumbnail: thumb,
      playlistThumbnail: thumb,
      author: '',
      authorId: ownerId,
      channelName: '',
      channelId: ownerId,
      videoCount: Number(meta.total) || 0,
      published: (Number(meta.ctime) || 0) * 1000,
      collectionType: 'series',
    })
  }

  const total = Number(itemsLists.page?.total) || playlists.length
  return {
    playlists,
    hasMore: pn * 20 < total && playlists.length > 0,
  }
}

/**
 * Fetch videos inside a Bilibili Season (合集) playlist.
 * @param {string | number} mid
 * @param {string | number} seasonId
 * @param {number} [page]
 */
export async function getBilibiliSeasonPlaylist(mid, seasonId, page = 1) {
  const midStr = String(mid || '').trim()
  const sidStr = String(seasonId || '').trim()
  const pn = Math.max(1, parseInt(page, 10) || 1)

  const url = `${SEASON_ARCHIVES_URL}?mid=${encodeURIComponent(midStr)}&season_id=${encodeURIComponent(sidStr)}&sort_reverse=false&page_num=${pn}&page_size=30`
  const archivesPromise = biliApiGet(url, {
    cookieMode: 'visitor',
    referer: `${BILI_SPACE}/${midStr}`,
  })
  const infoPromise = pn === 1
    ? getBilibiliChannelInfo(midStr).catch(() => null)
    : Promise.resolve(null)

  const [json, info] = await Promise.all([archivesPromise, infoPromise])

  const data = json.data || {}
  const meta = data.meta || {}
  const archives = Array.isArray(data.archives) ? data.archives : []
  const authorName = info?.name || ''

  const videos = archives.map(item => ({
    ...normalizeArchiveVideo(item),
    author: authorName || unescapeHtml(item.author || ''),
    authorId: midStr,
  }))

  const videoCount = Number(data.page?.total ?? meta.total) || videos.length

  return {
    playlistId: `season:${midStr}:${sidStr}`,
    title: unescapeHtml(meta.name || ''),
    description: meta.description || '',
    thumbnail: fixUrl(meta.cover || archives[0]?.pic),
    author: authorName,
    authorId: midStr,
    videoCount,
    videos,
    hasMore: pn * 30 < videoCount && videos.length > 0,
  }
}

/**
 * Fetch videos inside a Bilibili Series (系列) playlist.
 * @param {string | number} mid
 * @param {string | number} seriesId
 * @param {number} [page]
 */
export async function getBilibiliSeriesPlaylist(mid, seriesId, page = 1) {
  const midStr = String(mid || '').trim()
  const sidStr = String(seriesId || '').trim()
  const pn = Math.max(1, parseInt(page, 10) || 1)

  const url = `${SERIES_ARCHIVES_URL}?mid=${encodeURIComponent(midStr)}&series_id=${encodeURIComponent(sidStr)}&only_normal=true&sort=desc&pn=${pn}&ps=30`
  const archivesPromise = biliApiGet(url, {
    cookieMode: 'visitor',
    referer: `${BILI_SPACE}/${midStr}`,
  })
  const metaPromise = pn === 1
    ? biliApiGet(`${SERIES_META_URL}?series_id=${encodeURIComponent(sidStr)}`, {
        cookieMode: 'visitor',
        referer: `${BILI_SPACE}/${midStr}`,
      }).catch(() => null)
    : Promise.resolve(null)
  const infoPromise = pn === 1
    ? getBilibiliChannelInfo(midStr).catch(() => null)
    : Promise.resolve(null)

  const [json, metaJson, info] = await Promise.all([archivesPromise, metaPromise, infoPromise])

  const data = json.data || {}
  const archives = Array.isArray(data.archives) ? data.archives : []

  const title = metaJson?.data?.meta ? unescapeHtml(metaJson.data.meta.name || '') : ''
  const description = metaJson?.data?.meta?.description || ''
  const authorName = info?.name || ''

  const videos = archives.map(item => ({
    ...normalizeArchiveVideo(item),
    author: authorName || unescapeHtml(item.author || ''),
    authorId: midStr,
  }))

  const videoCount = Number(data.page?.total) || videos.length

  return {
    playlistId: `series:${midStr}:${sidStr}`,
    title,
    description,
    thumbnail: fixUrl(archives[0]?.pic),
    author: authorName,
    authorId: midStr,
    videoCount,
    videos,
    hasMore: pn * 30 < videoCount && videos.length > 0,
  }
}

// ---- Comments & Paginated Replies (CRITICAL ZERO-COOKIE RULE) ----

const COMMENT_GOODS_URL_RE = /mall\.bilibili\.com|taobao\.com|tmall\.com|jd\.com|pinduoduo\.com|b23\.tv\/mall/i

// Only run commercial-language rules on comments that actually include a link.
// Ordinary blue search terms and plain discussion of a product must stay visible.
export function getCommentLinkText(content) {
  const text = content?.message || ''
  const links = Object.values(content?.jump_url || {})
  const hasLink = links.length
    ? links.some(entry => entry && !entry.extra?.is_word_search && (entry.pc_url || entry.url || entry.app_url_schema))
    : /https?:\/\//i.test(text)
  return hasLink ? text.slice(0, 4096) : ''
}

/**
 * Detect whether a Bilibili comment contains a commercial goods link in `content.jump_url`.
 * Explicitly returns `false` for regular blue search-word links (`extra.is_word_search === true`).
 * @param {any} item
 * @returns {boolean}
 */
export function detectCommentGoodsLink(item) {
  const jumpUrl = item?.content?.jump_url
  if (!jumpUrl || typeof jumpUrl !== 'object') {
    return false
  }

  const entries = Array.isArray(jumpUrl) ? jumpUrl : Object.values(jumpUrl)
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const extra = entry.extra && typeof entry.extra === 'object' ? entry.extra : {}
    if (extra.is_word_search === true) {
      continue
    }
    if (
      Boolean(entry.goods_item_id || extra.goods_item_id) ||
      Number(entry.goods_show_type || extra.goods_show_type) > 0 ||
      Number(entry.goods_cm_control || extra.goods_cm_control) > 0
    ) {
      return true
    }
    const urls = [entry.pc_url, entry.url, entry.app_url_schema]
    for (const candidateUrl of urls) {
      if (typeof candidateUrl === 'string' && COMMENT_GOODS_URL_RE.test(candidateUrl)) {
        return true
      }
    }
  }

  return false
}

function normalizeBilibiliComment(r, { isPinned = false, upperMid = null, fallbackOid = '' } = {}) {
  const id = String(r.rpid_str || r.rpid || '')
  const authorId = String(r.member?.mid || '')
  const avatar = fixUrl(r.member?.avatar)
  const text = r.content?.message || ''
  const ctime = Number(r.ctime) || 0
  const rcount = Number(r.rcount) || 0

  return {
    id,
    rpidStr: id,
    oid: String(r.oid || fallbackOid),
    author: unescapeHtml(r.member?.uname || ''),
    authorId,
    authorThumb: avatar,
    text,
    hasGoodsLink: detectCommentGoodsLink(r),
    linkText: getCommentLinkText(r.content),
    pictures: (Array.isArray(r.content?.pictures) ? r.content.pictures : []).map(p => ({
      src: fixUrl(p.img_src),
      width: Number(p.img_width) || 0,
      height: Number(p.img_height) || 0,
    })),
    likes: Number(r.like) || 0,
    ctime,
    published: ctime * 1000,
    replyCount: rcount,
    numReplies: rcount,
    isPinned: Boolean(isPinned),
    isHearted: Boolean(r.up_action?.like),
    isOwner: Boolean(upperMid && authorId === String(upperMid)),
    replies: (Array.isArray(r.replies) ? r.replies : []).map(rr =>
      normalizeBilibiliComment(rr, { isPinned: false, upperMid, fallbackOid: String(r.oid || fallbackOid) })
    ),
  }
}

/**
 * Fetch top-level comments via `/x/v2/reply/wbi/main`.
 * CRITICAL: Sends ZERO cookies when anonymous (otherwise Bilibili silently caps to 3 comments!).
 * @param {number | string} aid
 * @param {{ mode?: number, offset?: string }} [options]
 */
export async function getBilibiliComments(aid, { mode = 3, offset = '' } = {}) {
  const resolvedAid = resolveAid(aid)
  if (!resolvedAid) {
    return {
      comments: [],
      pinnedComments: [],
      totalCount: 0,
      isEnd: true,
      nextOffset: '',
      isDisabled: false,
    }
  }

  const cookieMode = hasUserSessdata() ? 'user' : 'none'
  const paginationStr = JSON.stringify({ offset: offset || '' })

  const json = await biliWbiGet(
    COMMENT_MAIN_WBI_URL,
    () => ({
      oid: String(resolvedAid),
      type: '1',
      mode: String(mode === 2 ? 2 : 3),
      pagination_str: paginationStr,
      plat: '1',
      web_location: '1315875',
    }),
    {
      cookieMode,
      allowCodes: [12002],
    }
  )

  if (json.code === 12002) {
    return {
      comments: [],
      pinnedComments: [],
      totalCount: 0,
      isEnd: true,
      nextOffset: '',
      isDisabled: true,
    }
  }

  const data = json.data || {}
  const upperMid = data.upper?.mid ?? null
  const oidStr = String(resolvedAid)

  const pinnedRaw = []
  if (Array.isArray(data.top_replies)) {
    pinnedRaw.push(...data.top_replies)
  }
  if (data.top?.upper && !pinnedRaw.some(r => String(r.rpid_str || r.rpid) === String(data.top.upper.rpid_str || data.top.upper.rpid))) {
    pinnedRaw.push(data.top.upper)
  }

  const pinnedComments = pinnedRaw.map(r =>
    normalizeBilibiliComment(r, { isPinned: true, upperMid, fallbackOid: oidStr })
  )
  const pinnedIds = new Set(pinnedComments.map(c => c.id))

  const repliesRaw = Array.isArray(data.replies) ? data.replies : []
  const comments = repliesRaw
    .map(r => normalizeBilibiliComment(r, { isPinned: false, upperMid, fallbackOid: oidStr }))
    .filter(c => !pinnedIds.has(c.id))

  const nextOffset = data.cursor?.pagination_reply?.next_offset || ''
  const isEnd = Boolean(data.cursor?.is_end) || !nextOffset
  const totalCount = Number(data.cursor?.all_count) || (pinnedComments.length + comments.length)

  return {
    comments,
    pinnedComments,
    totalCount,
    isEnd,
    nextOffset,
    isDisabled: false,
  }
}

/**
 * Fetch paginated replies for a root comment via `/x/v2/reply/reply`.
 * Keeps `pn` as the LAST query parameter per PipePipe requirement.
 * @param {number | string} aid
 * @param {string} rootRpid
 * @param {number} [page]
 */
export async function getBilibiliCommentReplies(aid, rootRpid, page = 1) {
  const resolvedAid = resolveAid(aid)
  const rootStr = String(rootRpid || '').trim()
  if (!resolvedAid || !rootStr) {
    return { replies: [], totalCount: 0, hasMore: false }
  }

  const pn = Math.max(1, parseInt(page, 10) || 1)
  // Keep `pn` strictly as the LAST parameter!
  const url = `${COMMENT_REPLY_URL}?type=1&ps=10&web_location=333.788&oid=${encodeURIComponent(String(resolvedAid))}&root=${encodeURIComponent(rootStr)}&pn=${pn}`

  const json = await biliApiGet(url, {
    cookieMode: hasUserSessdata() ? 'user' : 'none',
  })

  const data = json.data || {}
  const upperMid = data.upper?.mid ?? null
  const rawReplies = Array.isArray(data.replies) ? data.replies : []
  const replies = rawReplies.map(r =>
    normalizeBilibiliComment(r, { isPinned: false, upperMid, fallbackOid: String(resolvedAid) })
  )

  const totalCount = Number(data.page?.count) || replies.length
  const pageSize = Number(data.page?.size) || 10

  return {
    replies,
    totalCount,
    hasMore: pn * pageSize < totalCount && replies.length > 0,
  }
}

// ---- URL Parsing & b23.tv Redirect Resolution ----

function parseTimestampParam(raw) {
  if (!raw) return 0
  const str = String(raw).trim()
  if (!str) return 0
  if (/^\d+(?:\.\d+)?$/.test(str)) {
    return Math.floor(parseFloat(str))
  }
  const match = str.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i)
  if (match && (match[1] || match[2] || match[3])) {
    return (Number(match[1]) || 0) * 3600 + (Number(match[2]) || 0) * 60 + (Number(match[3]) || 0)
  }
  return 0
}

/**
 * Synchronously parse a Bilibili URL, bare BV/AV ID, space URL, collection/series URL,
 * search URL, or `b23.tv` short link.
 * @param {string} input
 * @returns {null
 *   | { type: 'video', videoId: string, page: number, timestamp: number }
 *   | { type: 'channel', channelId: string }
 *   | { type: 'playlist', playlistId: string }
 *   | { type: 'search', query: string }
 *   | { type: 'b23', url: string }}
 */
export function parseBilibiliUrl(input) {
  if (!input || typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed) return null

  // Bare BV ID
  if (/^BV1[\dA-Za-z]{9}$/.test(trimmed)) {
    return { type: 'video', videoId: trimmed, page: 1, timestamp: 0 }
  }

  // Bare AV ID
  const bareAv = trimmed.match(/^av(\d+)$/i)
  if (bareAv) {
    const bvid = av2bv(parseInt(bareAv[1], 10))
    if (bvid) {
      return { type: 'video', videoId: bvid, page: 1, timestamp: 0 }
    }
    return null
  }

  // Allow schemeless Bilibili URLs
  let candidate = trimmed
  if (/^(?:(?:www|m|space|search|player)\.)?bilibili\.com\/|^(?:b23\.tv|bili2233\.cn)\//i.test(candidate)) {
    candidate = `https://${candidate}`
  }

  let urlObj
  try {
    urlObj = new URL(candidate)
  } catch {
    return null
  }

  const host = urlObj.hostname.toLowerCase()
  const pathname = urlObj.pathname

  // Short links: b23.tv / bili2233.cn
  if (host === 'b23.tv' || host === 'www.b23.tv' || host === 'bili2233.cn') {
    const directBv = pathname.match(/^\/(BV1[\dA-Za-z]{9})\/?$/)
    if (directBv) {
      return {
        type: 'video',
        videoId: directBv[1],
        page: Math.max(1, parseInt(urlObj.searchParams.get('p'), 10) || 1),
        timestamp: parseTimestampParam(urlObj.searchParams.get('t')),
      }
    }
    if (pathname && pathname !== '/') {
      return { type: 'b23', url: urlObj.toString() }
    }
    return null
  }

  // Search URL: search.bilibili.com
  if (host === 'search.bilibili.com') {
    const kw = urlObj.searchParams.get('keyword')
    if (kw) {
      return { type: 'search', query: kw }
    }
    return null
  }

  // Space / Channel / Collection / Series URLs: space.bilibili.com
  if (host === 'space.bilibili.com') {
    const collectionMatch = pathname.match(/^\/(\d+)\/channel\/collectiondetail\/?$/)
    if (collectionMatch && urlObj.searchParams.get('sid')) {
      return {
        type: 'playlist',
        playlistId: `season:${collectionMatch[1]}:${urlObj.searchParams.get('sid')}`,
      }
    }

    const seriesMatch = pathname.match(/^\/(\d+)\/channel\/seriesdetail\/?$/)
    if (seriesMatch && urlObj.searchParams.get('sid')) {
      return {
        type: 'playlist',
        playlistId: `series:${seriesMatch[1]}:${urlObj.searchParams.get('sid')}`,
      }
    }

    // Modern space lists URL: space.bilibili.com/{mid}/lists/{sid}?type=season|series
    const listsMatch = pathname.match(/^\/(\d+)\/lists\/(\d+)\/?$/)
    if (listsMatch) {
      const listType = urlObj.searchParams.get('type') === 'series' ? 'series' : 'season'
      return {
        type: 'playlist',
        playlistId: `${listType}:${listsMatch[1]}:${listsMatch[2]}`,
      }
    }

    const spaceMatch = pathname.match(/^\/(\d+)(?:\/|$)/)
    if (spaceMatch) {
      return { type: 'channel', channelId: spaceMatch[1] }
    }
    return null
  }

  // Embed player URL: player.bilibili.com/player.html?bvid=...
  if (host === 'player.bilibili.com') {
    const bvidParam = urlObj.searchParams.get('bvid') || urlObj.searchParams.get('aid')
    const resolved = resolveBvid(bvidParam)
    if (resolved) {
      return {
        type: 'video',
        videoId: resolved,
        page: Math.max(1, parseInt(urlObj.searchParams.get('p') || urlObj.searchParams.get('page'), 10) || 1),
        timestamp: parseTimestampParam(urlObj.searchParams.get('t')),
      }
    }
    return null
  }

  // Main / mobile bilibili.com URLs
  if (host === 'bilibili.com' || host === 'www.bilibili.com' || host === 'm.bilibili.com') {
    const videoMatch = pathname.match(/^\/video\/(BV1[\dA-Za-z]{9}|av\d+)/i)
    if (videoMatch) {
      const videoId = resolveBvid(videoMatch[1])
      if (videoId) {
        return {
          type: 'video',
          videoId,
          page: Math.max(1, parseInt(urlObj.searchParams.get('p'), 10) || 1),
          timestamp: parseTimestampParam(urlObj.searchParams.get('t')),
        }
      }
    }

    // Medialist collection / series URL
    const medialistMatch = pathname.match(/^\/medialist\/play\/(\d+)/)
    if (medialistMatch) {
      const business = urlObj.searchParams.get('business')
      const businessId = urlObj.searchParams.get('business_id')
      if (business === 'space_collection' && businessId) {
        return { type: 'playlist', playlistId: `season:${medialistMatch[1]}:${businessId}` }
      }
      if (business === 'space_series' && businessId) {
        return { type: 'playlist', playlistId: `series:${medialistMatch[1]}:${businessId}` }
      }
    }

    // Mobile space link: m.bilibili.com/space/{mid}
    const mobileSpaceMatch = pathname.match(/^\/space\/(\d+)(?:\/|$)/)
    if (mobileSpaceMatch) {
      return { type: 'channel', channelId: mobileSpaceMatch[1] }
    }
  }

  return null
}

/**
 * Resolve a `b23.tv` short URL without following redirects (uses main-process IPC in Electron).
 * @param {string} url
 * @returns {Promise<string | null>}
 */
export async function resolveB23Url(url) {
  if (!url || typeof url !== 'string') return null

  if (typeof window !== 'undefined' && window.ftElectron && typeof window.ftElectron.biliResolveRedirect === 'function') {
    return await window.ftElectron.biliResolveRedirect(url)
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': deviceForger.getUserAgent(),
      },
    })
    return res.headers.get('location') || null
  } catch (err) {
    console.warn('Failed to resolve b23.tv URL:', url, err)
    return null
  }
}
