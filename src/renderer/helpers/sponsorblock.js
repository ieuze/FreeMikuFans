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
const PRIVATE_HOST_RE = /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1\]|::1)/i

export const BSB_MIRROR_NODES_STORAGE_KEY = 'fmf_bsb_mirror_nodes_v1'
export const BSB_MIRROR_NODES_TTL_MS = 24 * 60 * 60 * 1000
export const BSB_MIRROR_PRIMARY_ENDPOINT = 'https://bsb.prts.cc/api/mirror/nodes'
export const BSB_MIRROR_FALLBACK_ENDPOINT = 'https://nkbe.top/bilisponsorblock/servers.v4.json'

export const BSB_OTA_REGEX_STORAGE_KEY = 'fmf_bsb_ota_sponsor_regex_v1'
export const BSB_OTA_REGEX_TTL_MS = 24 * 60 * 60 * 1000
export const BSB_OTA_PRIMARY_ENDPOINT = 'https://bsb.prts.cc/api/ota'
export const BSB_OTA_FALLBACK_ENDPOINT = 'https://raw.githubusercontent.com/HSSkyBoy/BiliFlashDrop/master/ota/sponsorRegex.json'

const MIRROR_SYNC_TIMEOUT_MS = 8000
const SYNC_RETRY_MS = 5 * 60 * 1000

let configuredBaseUrl = DEFAULT_BSB_URL
/** @type {number | null} */
let mirrorNodesSyncedAt = null
let mirrorNodesSource = 'builtin'
/** @type {Array<{ id: string, pattern: string, version: number, enabled: boolean, locales: Record<string, string>, regex: RegExp }> | null} */
let compiledOtaSponsorRules = null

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
  let fallbackNodes = Array.isArray(config.fallbackNodes) && config.fallbackNodes.length > 0
    ? config.fallbackNodes.map(normalizeBsbBaseUrl)
    : [...BSB_FALLBACK_NODES]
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
      const clearPending = () => {
        if (inFlight.get(cacheKey) === pending) {
          inFlight.delete(cacheKey)
        }
      }
      // Keep the original rejection for callers without creating a rejected finally promise.
      pending.then(clearPending, clearPending)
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

  function setDynamicFallbackNodes(urls) {
    if (!Array.isArray(urls)) { return }
    const next = []
    const seen = new Set()
    for (const raw of urls) {
      const clean = normalizeBsbBaseUrl(raw)
      if (clean && !seen.has(clean)) {
        seen.add(clean)
        next.push(clean)
      }
    }
    if (next.length > 0) {
      fallbackNodes = next
    }
  }

  function getFallbackNodes() {
    return fallbackNodes.slice()
  }

  return {
    fetchHashBucket,
    clearCache,
    resetNodeStates,
    getNodeStatesSnapshot,
    setDynamicFallbackNodes,
    getFallbackNodes,
    getOrderedNodes,
  }
}

export const bsbRouter = createBsbServerRouter()

export function clearBsbCache() {
  bsbRouter.clearCache()
}

/**
 * Validate a strict HTTPS origin URL suitable for a BSB mirror node.
 * Rejects non-HTTPS schemes, dead legacy `bsbsb.top`, and localhost/private IPs.
 * @param {string | null | undefined} rawUrl
 * @returns {string | null}
 */
function validateHttpsBsbOrigin(rawUrl) {
  if (typeof rawUrl !== 'string') { return null }
  const trimmed = rawUrl.trim()
  if (!trimmed || isLegacyDeadBsbUrl(trimmed)) { return null }
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') { return null }
  if (!parsed.hostname || PRIVATE_HOST_RE.test(parsed.hostname)) { return null }
  return parsed.origin
}

function readBsbStorageJson(key) {
  try {
    if (typeof globalThis.localStorage === 'undefined') { return null }
    const raw = globalThis.localStorage.getItem(key)
    if (!raw) { return null }
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function writeBsbStorageJson(key, value) {
  try {
    if (typeof globalThis.localStorage === 'undefined') { return }
    globalThis.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota or non-browser errors
  }
}

function isFresh(timestamp, ttl, now = Date.now()) {
  return Number.isFinite(timestamp) && now >= timestamp && now - timestamp < ttl
}

// Share a single refresh across all cards/comments, including when storage is disabled.
function createRefreshTask(sync, ttl) {
  let pending = null
  let result = null
  let lastAttempt = null
  return (force = false) => {
    if (pending) { return pending }
    if (!force && result && (result.ok ? isFresh(result.syncedAt, ttl) : isFresh(lastAttempt, SYNC_RETRY_MS))) {
      return Promise.resolve(result)
    }
    lastAttempt = Date.now()
    pending = sync({ force }).then((value) => {
      result = value
      return value
    }).finally(() => {
      pending = null
    })
    return pending
  }
}

export const ensureBsbMirrors = createRefreshTask(refreshBsbMirrorNodes, BSB_MIRROR_NODES_TTL_MS)
export const ensureBsbSponsorRules = createRefreshTask(syncBsbOtaSponsorRegex, BSB_OTA_REGEX_TTL_MS)

function parsePrimaryMirrorPayload(payload) {
  const rawNodes = Array.isArray(payload?.nodes) ? payload.nodes : []
  const primaries = []
  const mirrors = []
  const seen = new Set()

  for (const node of rawNodes) {
    if (!node || typeof node !== 'object') { continue }
    if (node.online !== true || node.ready !== true) { continue }
    const origin = validateHttpsBsbOrigin(node.url)
    if (!origin || seen.has(origin)) { continue }
    seen.add(origin)
    if (node.type === 'primary') {
      primaries.push(origin)
    } else {
      mirrors.push(origin)
    }
  }

  return [...primaries, ...mirrors]
}

function parseFallbackServerListPayload(payload) {
  const rawServers = Array.isArray(payload?.servers) ? payload.servers : []
  const primaries = []
  const mirrors = []
  const seen = new Set()

  for (const server of rawServers) {
    if (!server || typeof server !== 'object') { continue }
    const origin = validateHttpsBsbOrigin(server.url)
    if (!origin || seen.has(origin)) { continue }
    seen.add(origin)
    if (server.role === 'primary') {
      primaries.push(origin)
    } else {
      mirrors.push(origin)
    }
  }

  return [...primaries, ...mirrors]
}

async function fetchJsonWithTimeout(url, { fetchImpl = globalThis.fetch, timeoutMs = MIRROR_SYNC_TIMEOUT_MS, signal } = {}) {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) {
      throw signal.reason || new DOMException('Aborted', 'AbortError')
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    const text = await response.text()
    let data = null
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
    return { ok: response.ok, status: response.status, data, text }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

// Hydrate dynamic fallback nodes from persisted localStorage on startup (0 network cost).
;(function hydratePersistedMirrorNodes() {
  const stored = readBsbStorageJson(BSB_MIRROR_NODES_STORAGE_KEY)
  if (!Array.isArray(stored?.nodes) || !isFresh(stored.syncedAt, BSB_MIRROR_NODES_TTL_MS)) { return }
  const valid = stored.nodes.map(validateHttpsBsbOrigin).filter(Boolean)
  if (valid.length > 0) {
    bsbRouter.setDynamicFallbackNodes(valid)
    mirrorNodesSyncedAt = stored.syncedAt
    mirrorNodesSource = typeof stored.source === 'string' && stored.source
      ? stored.source
      : 'cache'
  }
})()

/**
 * Fetch and validate live Re:BSB mirror nodes from `https://bsb.prts.cc/api/mirror/nodes`
 * (falling back to `https://nkbe.top/bilisponsorblock/servers.v4.json`), cache for 24h in
 * `localStorage` (`fmf_bsb_mirror_nodes_v1`), and update `bsbRouter` dynamically.
 *
 * @param {{
 *   force?: boolean,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 *   now?: () => number,
 * }} [options]
 * @returns {Promise<{
 *   ok: boolean,
 *   fromCache: boolean,
 *   source: string,
 *   nodes: string[],
 *   syncedAt: number | null,
 *   count: number,
 *   error?: string,
 * }>}
 */
export async function refreshBsbMirrorNodes({
  force = false,
  fetchImpl = globalThis.fetch,
  signal,
  now = () => Date.now(),
} = {}) {
  const currentTime = now()

  if (mirrorNodesSyncedAt != null && !isFresh(mirrorNodesSyncedAt, BSB_MIRROR_NODES_TTL_MS, currentTime)) {
    bsbRouter.setDynamicFallbackNodes(BSB_FALLBACK_NODES)
    mirrorNodesSyncedAt = null
    mirrorNodesSource = 'builtin'
  }
  if (!force) {
    const cached = readBsbStorageJson(BSB_MIRROR_NODES_STORAGE_KEY)
    if (
      cached &&
      Array.isArray(cached.nodes) &&
      isFresh(cached.syncedAt, BSB_MIRROR_NODES_TTL_MS, currentTime)
    ) {
      const validCached = cached.nodes.map(validateHttpsBsbOrigin).filter(Boolean)
      if (validCached.length > 0) {
        bsbRouter.setDynamicFallbackNodes(validCached)
        mirrorNodesSyncedAt = cached.syncedAt
        mirrorNodesSource = cached.source || 'cache'
        return {
          ok: true,
          fromCache: true,
          source: mirrorNodesSource,
          nodes: validCached,
          syncedAt: cached.syncedAt,
          count: validCached.length,
        }
      }
    }
  }

  let nodes = []
  let source = ''
  let lastError = ''

  // 1. Primary live mirror registry (`online && ready`)
  try {
    const res = await fetchJsonWithTimeout(BSB_MIRROR_PRIMARY_ENDPOINT, { fetchImpl, signal })
    if (res.ok && res.data) {
      nodes = parsePrimaryMirrorPayload(res.data)
      if (nodes.length > 0) {
        source = BSB_MIRROR_PRIMARY_ENDPOINT
      } else {
        lastError = 'Primary mirror endpoint returned zero online+ready HTTPS nodes'
      }
    } else {
      lastError = `Primary mirror endpoint HTTP ${res.status}`
    }
  } catch (err) {
    lastError = err?.message || String(err)
  }

  // 2. Fallback mirror list (`servers.v4.json`)
  if (nodes.length === 0) {
    try {
      const res = await fetchJsonWithTimeout(BSB_MIRROR_FALLBACK_ENDPOINT, { fetchImpl, signal })
      if (res.ok && res.data) {
        nodes = parseFallbackServerListPayload(res.data)
        if (nodes.length > 0) {
          source = BSB_MIRROR_FALLBACK_ENDPOINT
        } else {
          lastError = 'Fallback server list returned zero valid HTTPS nodes'
        }
      } else {
        lastError = `Fallback server list HTTP ${res.status}`
      }
    } catch (err) {
      lastError = err?.message || String(err)
    }
  }

  if (nodes.length > 0) {
    bsbRouter.setDynamicFallbackNodes(nodes)
    mirrorNodesSyncedAt = currentTime
    mirrorNodesSource = source
    writeBsbStorageJson(BSB_MIRROR_NODES_STORAGE_KEY, {
      nodes,
      syncedAt: currentTime,
      source,
    })
    return {
      ok: true,
      fromCache: false,
      source,
      nodes,
      syncedAt: currentTime,
      count: nodes.length,
    }
  }

  const activeNodes = bsbRouter.getOrderedNodes(configuredBaseUrl)
  return {
    ok: false,
    fromCache: false,
    source: mirrorNodesSource,
    nodes: activeNodes,
    syncedAt: mirrorNodesSyncedAt,
    count: activeNodes.length,
    error: lastError || 'Failed to sync BSB mirror nodes',
  }
}

/**
 * Return current active BSB router status for the Settings UI card.
 * @returns {{
 *   primaryUrl: string,
 *   activeNodes: string[],
 *   syncedAt: number | null,
 *   count: number,
 *   source: string,
 *   nodeStates: Record<string, { failCount: number, openUntil: number, lastError: string }>,
 * }}
 */
export function getBsbRouterNodesStatus() {
  const activeNodes = bsbRouter.getOrderedNodes(configuredBaseUrl)
  return {
    primaryUrl: getConfiguredBsbUrl(),
    activeNodes,
    syncedAt: mirrorNodesSyncedAt,
    count: activeNodes.length,
    source: mirrorNodesSource,
    nodeStates: bsbRouter.getNodeStatesSnapshot(),
  }
}

function sanitizeOtaSponsorRules(rawRules) {
  if (!Array.isArray(rawRules)) { return [] }
  const out = []
  const seenIds = new Set()
  for (const item of rawRules.slice(0, 128)) {
    if (!item || typeof item !== 'object') { continue }
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const pattern = typeof item.pattern === 'string' ? item.pattern : ''
    if (!id || !pattern || pattern.length > 2048 || seenIds.has(id)) { continue }
    // Check syntax only. Actual matching runs in a time-limited Worker.
    try {
      // eslint-disable-next-line no-new
      new RegExp(pattern, 'i')
    } catch {
      continue
    }
    seenIds.add(id)
    out.push({
      id,
      pattern,
      enabled: item.enabled !== false,
      version: Number.isFinite(Number(item.version)) ? Number(item.version) : 1,
      locales: item.locales && typeof item.locales === 'object' ? { ...item.locales } : {},
    })
  }
  return out
}

function mergeVersionMonotoneRules(existingRules, incomingRules) {
  if (!Array.isArray(existingRules) || existingRules.length === 0) {
    return incomingRules
  }
  const existingById = new Map(existingRules.map(r => [r.id, r]))
  const incomingMaxVer = incomingRules.reduce((max, r) => Math.max(max, r.version || 0), 0)
  const existingMaxVer = existingRules.reduce((max, r) => Math.max(max, r.version || 0), 0)
  if (incomingMaxVer > existingMaxVer) {
    return incomingRules
  }
  const merged = []
  for (const inc of incomingRules) {
    const prev = existingById.get(inc.id)
    merged.push(prev && prev.version > inc.version ? prev : inc)
  }
  return merged
}

function compileOtaRules(rules) {
  const compiled = []
  for (const rule of rules || []) {
    if (!rule || rule.enabled === false || !rule.pattern) { continue }
    try {
      compiled.push({
        ...rule,
        regex: new RegExp(rule.pattern, 'i'),
      })
    } catch {
      // Skip invalid pattern
    }
  }
  return compiled
}

/**
 * Sync BiliFlashDrop OTA commercial sponsor regex rules for comment/goods checks.
 * - Explicitly ignores `503` / `ota_disabled` on `/api/ota` WITHOUT tripping `bsbRouter` node backoff.
 * - Falls back to `https://raw.githubusercontent.com/HSSkyBoy/BiliFlashDrop/master/ota/sponsorRegex.json`.
 * - Persists in `localStorage` (`fmf_bsb_ota_sponsor_regex_v1`) with a 24h TTL.
 *
 * @param {{
 *   force?: boolean,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 *   now?: () => number,
 * }} [options]
 * @returns {Promise<{
 *   ok: boolean,
 *   fromCache: boolean,
 *   source: string,
 *   syncedAt: number | null,
 *   rules: Array<{ id: string, pattern: string, enabled: boolean, version: number, locales: Record<string, string> }>,
 *   count: number,
 *   error?: string,
 * }>}
 */
export async function syncBsbOtaSponsorRegex({
  force = false,
  fetchImpl = globalThis.fetch,
  signal,
  now = () => Date.now(),
} = {}) {
  const currentTime = now()
  const cached = readBsbStorageJson(BSB_OTA_REGEX_STORAGE_KEY)
  const cachedRules = sanitizeOtaSponsorRules(cached?.rules)

  if (
    !force &&
    cached &&
    cachedRules.length > 0 &&
    isFresh(cached.syncedAt, BSB_OTA_REGEX_TTL_MS, currentTime)
  ) {
    compiledOtaSponsorRules = compileOtaRules(cachedRules)
    return {
      ok: true,
      fromCache: true,
      source: cached.source || 'cache',
      syncedAt: cached.syncedAt,
      rules: cachedRules,
      count: cachedRules.length,
    }
  }

  let incomingRules = []
  let source = ''
  let lastError = ''

  // 1. Optional primary OTA endpoint (silently skip 503 ota_disabled without touching bsbRouter backoff!)
  try {
    const primaryOtaUrl = `${getConfiguredBsbUrl()}/api/ota`
    const res = await fetchJsonWithTimeout(primaryOtaUrl, { fetchImpl, signal })
    const isOtaDisabled = res.status === 503 || res.data?.error === 'ota_disabled'
    if (res.ok && res.data && !isOtaDisabled) {
      const candidateList = res.data?.data?.rules || res.data?.sponsorRegex?.rules || res.data?.rules
      incomingRules = sanitizeOtaSponsorRules(candidateList)
      if (incomingRules.length > 0) {
        source = primaryOtaUrl
      }
    }
  } catch {
    // Ignore primary OTA errors and proceed directly to GitHub raw fallback without backoff
  }

  // 2. GitHub raw fallback (`HSSkyBoy/BiliFlashDrop/master/ota/sponsorRegex.json`)
  if (incomingRules.length === 0) {
    try {
      const res = await fetchJsonWithTimeout(BSB_OTA_FALLBACK_ENDPOINT, { fetchImpl, signal })
      if (res.ok && res.data) {
        const candidateList = res.data?.data?.rules || res.data?.rules
        incomingRules = sanitizeOtaSponsorRules(candidateList)
        if (incomingRules.length > 0) {
          source = BSB_OTA_FALLBACK_ENDPOINT
        } else {
          lastError = 'OTA sponsorRegex fallback contained no valid rules'
        }
      } else {
        lastError = `OTA sponsorRegex fallback HTTP ${res.status}`
      }
    } catch (err) {
      lastError = err?.message || String(err)
    }
  }

  if (incomingRules.length > 0) {
    const merged = mergeVersionMonotoneRules(cachedRules, incomingRules)
    compiledOtaSponsorRules = compileOtaRules(merged)
    writeBsbStorageJson(BSB_OTA_REGEX_STORAGE_KEY, {
      schemaVersion: 1,
      syncedAt: currentTime,
      source,
      rules: merged,
    })
    return {
      ok: true,
      fromCache: false,
      source,
      syncedAt: currentTime,
      rules: merged,
      count: merged.length,
    }
  }

  return {
    ok: false,
    fromCache: false,
    source: cached?.source || 'none',
    syncedAt: typeof cached?.syncedAt === 'number' ? cached.syncedAt : null,
    rules: cachedRules,
    count: cachedRules.length,
    error: lastError || 'Failed to sync BSB OTA sponsor regex rules',
  }
}

/**
 * Synchronously retrieve cached OTA sponsor regex rules from memory or `localStorage`.
 * @returns {Array<{ id: string, pattern: string, enabled: boolean, version: number, locales: Record<string, string>, regex: RegExp }>}
 */
export function getCachedBsbOtaSponsorRegex() {
  if (compiledOtaSponsorRules) {
    return compiledOtaSponsorRules
  }
  const cached = readBsbStorageJson(BSB_OTA_REGEX_STORAGE_KEY)
  const rules = sanitizeOtaSponsorRules(cached?.rules)
  compiledOtaSponsorRules = compileOtaRules(rules)
  return compiledOtaSponsorRules
}

/**
 * Check whether a comment or description string matches any enabled cached OTA sponsor regex rule.
 * @param {string | null | undefined} text
 * @param {ReturnType<typeof getCachedBsbOtaSponsorRegex>} [rules]
 * @returns {{ matched: boolean, ruleId: string | null }}
 */
export function matchesBsbOtaSponsorRegex(text, rules = getCachedBsbOtaSponsorRegex()) {
  if (typeof text !== 'string' || !text.trim()) {
    return { matched: false, ruleId: null }
  }
  for (const rule of rules) {
    if (rule.regex.test(text)) {
      return { matched: true, ruleId: rule.id }
    }
  }
  return { matched: false, ruleId: null }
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
  if (router === bsbRouter) { ensureBsbMirrors().catch(console.warn) }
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
  if (router === bsbRouter) { ensureBsbMirrors().catch(console.warn) }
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
