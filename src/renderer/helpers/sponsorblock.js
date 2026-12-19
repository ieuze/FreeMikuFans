export const DEFAULT_BSB_URL = 'https://bsb.prts.cc'

export const BSB_FALLBACK_NODES = [
  'https://bsb.prts.cc',
  'https://bsb.mugendaimewtype.com',
  'https://eo.bsb.9612306.xyz',
  'https://bsb.0doo.dev'
]

export const ALL_BSB_CATEGORIES = [
  'sponsor',
  'selfpromo',
  'exclusive_access',
  'interaction',
  'poi_highlight',
  'intro',
  'outro',
  'preview',
  'padding',
  'filler',
  'jumpscare',
  'music_offtopic',
  'aigc'
]

export const ALL_BSB_ACTION_TYPES = ['skip', 'mute', 'poi', 'full']

const DEFAULT_HASH_TIMEOUT_MS = 6000
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000
const MAX_CACHE_ENTRIES = 200
const DEFAULT_BACKOFF_LEVELS_MS = [
  15 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000
]

const LEGACY_DEAD_BSB_RE = /^https?:\/\/(?:www\.)?bsbsb\.top(?:\/.*)?$/i
const HTTP_URL_RE = /^https?:\/\//i

let configuredBaseUrl = DEFAULT_BSB_URL

/**
 * @typedef {
 *   'sponsor' | 'selfpromo' | 'exclusive_access' | 'interaction' |
 *   'poi_highlight' | 'intro' | 'outro' | 'preview' | 'recap' |
 *   'padding' | 'filler' | 'jumpscare' | 'music_offtopic' |
 *   'aigc' | 'aigc_voiceover' | 'aigc_script' | 'aigc_video' | 'aigc_overall' |
 *   'flash_drop' | 'uploader_intro'
 * } SponsorBlockCategory
 */

/**
 * @typedef {'skip' | 'mute' | 'poi' | 'full'} SponsorBlockActionType
 */

/**
 * @typedef {{
 *   uuid: string,
 *   UUID: string,
 *   videoID: string,
 *   cid: string | null,
 *   category: string,
 *   categoryKey: string,
 *   actionType: SponsorBlockActionType,
 *   startTime: number,
 *   endTime: number,
 *   segment: [number, number],
 *   description: string,
 *   votes: number,
 *   locked: number,
 *   videoDuration: number,
 *   source: 'bsb'
 * }} BsbSegment
 */

/**
 * @param {string} url
 * @returns {boolean}
 */
export function isLegacyDeadBsbUrl(url) {
  return typeof url === 'string' && LEGACY_DEAD_BSB_RE.test(url.trim())
}

/**
 * Normalize a configured BSB API URL, migrating blank or defunct `bsbsb.top` URLs to `DEFAULT_BSB_URL`.
 * @param {string | null | undefined} url
 * @returns {string}
 */
export function normalizeBsbBaseUrl(url) {
  if (typeof url !== 'string') {
    return DEFAULT_BSB_URL
  }
  const trimmed = url.trim().replace(/\/+$/, '')
  if (!trimmed || isLegacyDeadBsbUrl(trimmed) || !HTTP_URL_RE.test(trimmed)) {
    return DEFAULT_BSB_URL
  }
  return trimmed
}

/**
 * Update the module-level default BSB base URL (called by settings store side-effect handler).
 * @param {string | null | undefined} url
 */
export function setConfiguredBsbUrl(url) {
  configuredBaseUrl = normalizeBsbBaseUrl(url)
}

/**
 * @returns {string}
 */
export function getConfiguredBsbUrl() {
  return configuredBaseUrl
}

/**
 * Map sub-categories and aliases to their canonical settings/filter category key.
 * - `aigc_*` -> `'aigc'`
 * - `'recap'` -> `'preview'`
 * @param {string} category
 * @returns {string}
 */
export function getCategoryRecordKey(category) {
  const normalized = String(category || '').trim()
  if (normalized === 'aigc' || normalized.startsWith('aigc_')) {
    return 'aigc'
  }
  if (normalized === 'recap') {
    return 'preview'
  }
  return normalized
}

/**
 * Compute the 4-hex-character SHA-256 k-anonymity prefix for a Bilibili video ID.
 * @param {string} videoId
 * @returns {Promise<string>}
 */
export async function getVideoHashPrefix(videoId) {
  const videoIdBuffer = new TextEncoder().encode(String(videoId))
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', videoIdBuffer)
  const hashArray = new Uint8Array(hashBuffer)
  return hashArray[0].toString(16).padStart(2, '0') +
    hashArray[1].toString(16).padStart(2, '0')
}

/**
 * Race a shared promise against an optional AbortSignal without cancelling the shared request.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<T>}
 */
function raceWithAbort(promise, signal) {
  if (!signal) {
    return promise
  }
  if (signal.aborted) {
    return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason || new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
  })
}

/**
 * Create a BiliFlashDrop-compatible multi-node BSB ServerRouter with:
 * - 6s hash lookup timeout
 * - in-flight request deduplication per endpoint + 4-hex prefix
 * - non-JSON HTTP 200 rejection (guards against defunct nodes like `bsbsb.top`)
 * - exponential backoff cooldown per failing node
 * - automatic failover across primary + fallback mirror nodes
 * - 5-minute in-memory bucket cache
 * @param {{
 *   fallbackNodes?: string[],
 *   hashTimeoutMs?: number,
 *   cacheTtlMs?: number,
 *   backoffLevelsMs?: number[],
 *   fetchImpl?: typeof fetch,
 *   now?: () => number
 * }} [config]
 */
export function createBsbServerRouter(config = {}) {
  const fallbackNodes = Array.isArray(config.fallbackNodes) && config.fallbackNodes.length > 0
    ? config.fallbackNodes.map(normalizeBsbBaseUrl)
    : BSB_FALLBACK_NODES
  const hashTimeoutMs = Number(config.hashTimeoutMs) > 0 ? Number(config.hashTimeoutMs) : DEFAULT_HASH_TIMEOUT_MS
  const cacheTtlMs = Number(config.cacheTtlMs) > 0 ? Number(config.cacheTtlMs) : DEFAULT_CACHE_TTL_MS
  const backoffLevelsMs = Array.isArray(config.backoffLevelsMs) && config.backoffLevelsMs.length > 0
    ? config.backoffLevelsMs
    : DEFAULT_BACKOFF_LEVELS_MS
  const nowFn = typeof config.now === 'function' ? config.now : () => Date.now()
  const getFetch = () => config.fetchImpl || globalThis.fetch

  /** @type {Map<string, { failCount: number, openUntil: number, lastError: string }>} */
  const nodeStates = new Map()
  /** @type {Map<string, { data: any[], expiresAt: number }>} */
  const bucketCache = new Map()
  /** @type {Map<string, Promise<any[]>>} */
  const inFlight = new Map()

  function getNodeState(node) {
    let state = nodeStates.get(node)
    if (!state) {
      state = { failCount: 0, openUntil: 0, lastError: '' }
      nodeStates.set(node, state)
    }
    return state
  }

  function markNodeSuccess(node) {
    nodeStates.set(node, { failCount: 0, openUntil: 0, lastError: '' })
  }

  function markNodeFailure(node, reason) {
    const prev = getNodeState(node)
    const idx = Math.min(prev.failCount, backoffLevelsMs.length - 1)
    const baseDelay = backoffLevelsMs[idx]
    const jitter = baseDelay * 0.1 * ((Math.random() * 2) - 1)
    const delayMs = Math.max(1000, Math.round(baseDelay + jitter))
    nodeStates.set(node, {
      failCount: prev.failCount + 1,
      openUntil: nowFn() + delayMs,
      lastError: String(reason || 'unknown error')
    })
  }

  function getOrderedNodes(primaryBaseUrl) {
    const primary = normalizeBsbBaseUrl(primaryBaseUrl || configuredBaseUrl)
    const unique = []
    const seen = new Set()
    for (const candidate of [primary, ...fallbackNodes]) {
      const clean = normalizeBsbBaseUrl(candidate)
      if (!seen.has(clean)) {
        seen.add(clean)
        unique.push(clean)
      }
    }

    const now = nowFn()
    const healthy = []
    const cooledDown = []
    for (const node of unique) {
      const state = getNodeState(node)
      if (state.openUntil <= now) {
        healthy.push(node)
      } else {
        cooledDown.push({ node, openUntil: state.openUntil })
      }
    }

    cooledDown.sort((a, b) => a.openUntil - b.openUntil)
    return [...healthy, ...cooledDown.map(entry => entry.node)]
  }

  function readCache(cacheKey) {
    const hit = bucketCache.get(cacheKey)
    if (!hit) {
      return null
    }
    if (hit.expiresAt <= nowFn()) {
      bucketCache.delete(cacheKey)
      return null
    }
    return hit.data
  }

  function writeCache(cacheKey, data) {
    if (bucketCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = bucketCache.keys().next().value
      if (oldestKey !== undefined) {
        bucketCache.delete(oldestKey)
      }
    }
    bucketCache.set(cacheKey, {
      data,
      expiresAt: nowFn() + cacheTtlMs
    })
  }

  async function requestNodeBucket(node, endpointKind, hashPrefix) {
    const fetchImpl = getFetch()
    const url = `${node}/api/${endpointKind}/${hashPrefix}`
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), hashTimeoutMs)

    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json'
        },
        signal: controller.signal
      })

      if (response.status === 404) {
        markNodeSuccess(node)
        return []
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => '')
        throw new Error(`HTTP ${response.status}: ${errText.slice(0, 120)}`)
      }

      const rawText = await response.text()
      let parsed
      try {
        parsed = JSON.parse(rawText)
      } catch {
        // Reject non-JSON HTTP 200 responses (e.g. defunct bsbsb.top returning "Service unavailable")
        throw new Error(`Non-JSON 200 response from ${node}: ${rawText.slice(0, 80)}`)
      }

      if (!Array.isArray(parsed)) {
        throw new Error(`Unexpected JSON payload shape from ${node}`)
      }

      markNodeSuccess(node)
      return parsed
    } finally {
      clearTimeout(timeoutId)
    }
  }

  /**
   * Fetch a 4-hex k-anonymous hash bucket with deduplication, caching, and multi-node failover.
   * @param {'skipSegments' | 'videoLabels'} endpointKind
   * @param {string} hashPrefix
   * @param {{ baseUrl?: string, skipCache?: boolean, signal?: AbortSignal }} [options]
   * @returns {Promise<any[]>}
   */
  async function fetchHashBucket(endpointKind, hashPrefix, options = {}) {
    const primary = normalizeBsbBaseUrl(options.baseUrl || configuredBaseUrl)
    const cacheKey = `${endpointKind}:${hashPrefix}:${primary}`

    if (!options.skipCache) {
      const cached = readCache(cacheKey)
      if (cached !== null) {
        return cached
      }
    }

    let pending = inFlight.get(cacheKey)
    if (!pending) {
      pending = (async () => {
        const nodes = getOrderedNodes(primary)
        let lastError = null

        for (const node of nodes) {
          try {
            const data = await requestNodeBucket(node, endpointKind, hashPrefix)
            writeCache(cacheKey, data)
            return data
          } catch (error) {
            lastError = error
            markNodeFailure(node, error?.message || error)
          }
        }

        throw lastError || new Error(`All BSB nodes failed for ${endpointKind}/${hashPrefix}`)
      })()

      inFlight.set(cacheKey, pending)
      pending.finally(() => {
        if (inFlight.get(cacheKey) === pending) {
          inFlight.delete(cacheKey)
        }
      })
    }

    return raceWithAbort(pending, options.signal)
  }

  function clearCache() {
    bucketCache.clear()
  }

  function resetNodeStates() {
    nodeStates.clear()
  }

  function getNodeStatesSnapshot() {
    /** @type {Record<string, { failCount: number, openUntil: number, lastError: string }>} */
    const snapshot = {}
    for (const [node, state] of nodeStates.entries()) {
      snapshot[node] = { ...state }
    }
    return snapshot
  }

  return {
    fetchHashBucket,
    clearCache,
    resetNodeStates,
    getNodeStatesSnapshot
  }
}

export const bsbRouter = createBsbServerRouter()

export function clearBsbCache() {
  bsbRouter.clearCache()
}

/**
 * Filter a raw BSB bucket entry list client-side for a specific videoId, cid, categories, and actionTypes.
 * @param {any[]} bucketEntries
 * @param {string} videoId
 * @param {number | string | null} cid
 * @param {{
 *   categories?: string[] | null,
 *   actionTypes?: string[] | null
 * }} [options]
 * @returns {BsbSegment[]}
 */
export function filterBsbBucketSegments(bucketEntries, videoId, cid = null, options = {}) {
  if (!Array.isArray(bucketEntries) || !videoId) {
    return []
  }

  const hasCategoryFilter = Array.isArray(options.categories)
  if (hasCategoryFilter && options.categories.length === 0) {
    return []
  }

  /** @type {Set<string> | null} */
  let allowedCategoryKeys = null
  if (hasCategoryFilter) {
    allowedCategoryKeys = new Set()
    for (const cat of options.categories) {
      const raw = String(cat || '').trim()
      if (!raw) continue
      allowedCategoryKeys.add(raw)
      allowedCategoryKeys.add(getCategoryRecordKey(raw))
    }
  }

  const allowedActionTypes = new Set(
    Array.isArray(options.actionTypes) && options.actionTypes.length > 0
      ? options.actionTypes
      : ALL_BSB_ACTION_TYPES
  )

  const targetCid = cid != null && cid !== '' ? String(cid) : null
  const seenUuids = new Set()
  /** @type {BsbSegment[]} */
  const results = []

  for (const entry of bucketEntries) {
    if (!entry || entry.videoID !== videoId || !Array.isArray(entry.segments)) {
      continue
    }

    const entryCid = entry.cid != null && entry.cid !== '' ? String(entry.cid) : null

    for (const rawSeg of entry.segments) {
      if (!rawSeg || typeof rawSeg !== 'object') {
        continue
      }

      const segCid = rawSeg.cid != null && rawSeg.cid !== ''
        ? String(rawSeg.cid)
        : entryCid

      if (targetCid !== null && segCid !== null && segCid !== targetCid) {
        continue
      }

      const rawCategory = String(rawSeg.category || '').trim()
      if (!rawCategory) {
        continue
      }
      const categoryKey = getCategoryRecordKey(rawCategory)

      if (allowedCategoryKeys && !allowedCategoryKeys.has(rawCategory) && !allowedCategoryKeys.has(categoryKey)) {
        continue
      }

      const actionType = /** @type {SponsorBlockActionType} */ (
        typeof rawSeg.actionType === 'string' && rawSeg.actionType.trim()
          ? rawSeg.actionType.trim()
          : 'skip'
      )

      if (!allowedActionTypes.has(actionType)) {
        continue
      }

      const rawPair = Array.isArray(rawSeg.segment) ? rawSeg.segment : []
      let startTime = Number(rawPair[0])
      let endTime = Number(rawPair[1])

      if (actionType === 'full') {
        startTime = Number.isFinite(startTime) && startTime >= 0 ? startTime : 0
        endTime = Number.isFinite(endTime) && endTime > startTime
          ? endTime
          : (Number(rawSeg.videoDuration) || 0)
      } else if (actionType === 'poi') {
        if (!Number.isFinite(startTime) || startTime < 0) {
          continue
        }
        endTime = Number.isFinite(endTime) && endTime >= startTime ? endTime : startTime
      } else {
        if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime < 0 || endTime <= startTime) {
          continue
        }
      }

      const uuid = String(rawSeg.UUID || rawSeg.uuid || `bsb:${videoId}:${rawCategory}:${startTime.toFixed(3)}-${endTime.toFixed(3)}`)
      if (seenUuids.has(uuid)) {
        continue
      }
      seenUuids.add(uuid)

      results.push({
        uuid,
        UUID: uuid,
        videoID: videoId,
        cid: segCid ?? targetCid,
        category: rawCategory,
        categoryKey,
        actionType,
        startTime,
        endTime,
        segment: [startTime, endTime],
        description: typeof rawSeg.description === 'string' ? rawSeg.description : '',
        votes: Number(rawSeg.votes) || 0,
        locked: Number(rawSeg.locked) || 0,
        videoDuration: Number(rawSeg.videoDuration) || 0,
        source: 'bsb'
      })
    }
  }

  results.sort((a, b) => (a.startTime - b.startTime) || (a.endTime - b.endTime))
  return results
}

/**
 * Fetch segments from Re:BilibiliSponsorBlock / BiliFlashDrop using 4-hex k-anonymity buckets
 * (NO `categories`/`cid` query params) with automatic multi-node failover and client-side filtering.
 * @param {string} videoId Bilibili BV ID
 * @param {number | string | null} [cid]
 * @param {{
 *   baseUrl?: string,
 *   categories?: string[] | null,
 *   actionTypes?: string[] | null,
 *   skipCache?: boolean,
 *   signal?: AbortSignal,
 *   router?: ReturnType<typeof createBsbServerRouter>
 * }} [options]
 * @returns {Promise<BsbSegment[]>}
 */
export async function fetchBsbSegments(videoId, cid = null, options = {}) {
  const cleanVideoId = String(videoId || '').trim()
  if (!cleanVideoId) {
    return []
  }

  if (Array.isArray(options.categories) && options.categories.length === 0) {
    return []
  }

  const router = options.router || bsbRouter
  const hashPrefix = await getVideoHashPrefix(cleanVideoId)

  try {
    const bucket = await router.fetchHashBucket('skipSegments', hashPrefix, {
      baseUrl: options.baseUrl,
      skipCache: options.skipCache,
      signal: options.signal
    })
    return filterBsbBucketSegments(bucket, cleanVideoId, cid, {
      categories: options.categories,
      actionTypes: options.actionTypes
    })
  } catch (error) {
    if (error?.name !== 'AbortError') {
      console.error('failed to fetch BilibiliSponsorBlock segments', cleanVideoId, error)
    }
    throw error
  }
}

function getVideoLabelPriority(category) {
  const normalized = String(category || '').trim()
  if (!normalized) return 999
  if (normalized === 'aigc' || normalized.startsWith('aigc_')) {
    return normalized === 'aigc_overall' ? 100 : 110
  }
  switch (normalized) {
    case 'sponsor':
      return 10
    case 'selfpromo':
      return 20
    case 'exclusive_access':
      return 30
    default:
      return 50
  }
}

/**
 * Fetch full-video label (`GET /api/videoLabels/{hashPrefix}`) with bucket caching.
 * Prefers non-group labels (`sponsor`, `selfpromo`, `exclusive_access`) over `aigc_*`.
 * @param {string} videoId
 * @param {{
 *   baseUrl?: string,
 *   cid?: number | string | null,
 *   skipCache?: boolean,
 *   signal?: AbortSignal,
 *   router?: ReturnType<typeof createBsbServerRouter>
 * }} [options]
 * @returns {Promise<{ category: string, categoryKey: string, uuid: string, videoID: string } | null>}
 */
export async function fetchBsbVideoLabel(videoId, options = {}) {
  const cleanVideoId = String(videoId || '').trim()
  if (!cleanVideoId) {
    return null
  }

  const router = options.router || bsbRouter
  const hashPrefix = await getVideoHashPrefix(cleanVideoId)

  let bucket
  try {
    bucket = await router.fetchHashBucket('videoLabels', hashPrefix, {
      baseUrl: options.baseUrl,
      skipCache: options.skipCache,
      signal: options.signal
    })
  } catch (error) {
    if (error?.name !== 'AbortError') {
      console.warn('failed to fetch BilibiliSponsorBlock video label', cleanVideoId, error)
    }
    return null
  }

  if (!Array.isArray(bucket)) {
    return null
  }

  const targetCid = options.cid != null && options.cid !== '' ? String(options.cid) : null
  const candidates = []

  for (const entry of bucket) {
    if (!entry || entry.videoID !== cleanVideoId || !Array.isArray(entry.segments)) {
      continue
    }
    const entryCid = entry.cid != null && entry.cid !== '' ? String(entry.cid) : null
    for (const seg of entry.segments) {
      if (!seg || typeof seg !== 'object' || !seg.category) {
        continue
      }
      const segCid = seg.cid != null && seg.cid !== '' ? String(seg.cid) : entryCid
      if (targetCid !== null && segCid !== null && segCid !== targetCid) {
        continue
      }
      candidates.push(seg)
    }
  }

  if (candidates.length === 0) {
    return null
  }

  candidates.sort((a, b) => getVideoLabelPriority(a.category) - getVideoLabelPriority(b.category))
  const best = candidates[0]
  const category = String(best.category).trim()

  return {
    category,
    categoryKey: getCategoryRecordKey(category),
    uuid: String(best.UUID || best.uuid || ''),
    videoID: cleanVideoId
  }
}

/**
 * Backward-compatible wrapper matching `(videoId, categories, baseUrl, cid)`.
 * @param {string} videoId
 * @param {SponsorBlockCategory[] | null} [categories]
 * @param {string} [baseUrl]
 * @param {number | string | null} [cid]
 * @returns {Promise<BsbSegment[]>}
 */
export function sponsorBlockSegments(videoId, categories = null, baseUrl = undefined, cid = null) {
  return fetchBsbSegments(videoId, cid, { baseUrl, categories })
}

/**
 * Backward-compatible wrapper matching legacy `(videoId, categories, cid, baseUrl)`.
 * @param {string} videoId
 * @param {SponsorBlockCategory[] | null} [categories]
 * @param {number | string | null} [cid]
 * @param {string} [baseUrl]
 * @returns {Promise<BsbSegment[]>}
 */
export function sponsorBlockSkipSegments(videoId, categories = null, cid = null, baseUrl = undefined) {
  return fetchBsbSegments(videoId, cid, { baseUrl, categories })
}
