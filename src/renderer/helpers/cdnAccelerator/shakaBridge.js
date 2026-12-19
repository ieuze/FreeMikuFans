/**
 * Native Shaka Player 5 Bridge for Bilibili CDN Accelerator.
 *
 * Connects Shaka's `requestFilter`, `biliRangeAwareHttpPlugin`, `responseFilter`, and
 * `downloadfailed` hooks to the MIT `realzza/bilibili-accelerator` v0.5.1+ routing core
 * without any `fetch`/`XHR` monkey-patching.
 */

import { rankBiliCdnUrls } from '../api/bilibili.js'
import {
  cleanHost,
  describeCdnHost,
  getCdnCatalog,
  isValidHostname,
} from './catalog.js'
import {
  classifyCdnHost,
  hostOf,
  isAkamaiHost,
  isLiveStreamUrl,
  isUposHost,
  replaceHost,
  rewriteStreamUrl,
  throughputMbps,
  unwrapSzbdydUrl,
} from './rewrite.js'
import {
  AUDIO_ID_RE,
  ERROR_WINDOW_MS,
  MAX_SWITCHES,
  MIN_SAMPLE_BYTES,
  MIN_TOTAL_BYTES,
  RACE_BYTES,
  RACE_TIMEOUT_MS,
  RANGE_BUG_COOLDOWN_MS,
  cacheVerdict,
  candidatesFor,
  clearLearnedHistory as clearGlobalLearnedHistory,
  createEstimator,
  evaluate,
  fileKey,
  getLearnedHosts,
  getSanitizedDiagnostics as buildSanitizedDiagnostics,
  getTimezoneKey,
  loadHostHistory,
  manualTestOtherServers,
  nextCooldown,
  pickChallengers,
  raceVerdict,
  recentRate,
  recordFailure,
  recordSample,
  repIdOf,
  runChallengerRace,
  saveHostHistory,
  stuckRaceVerdict,
  urlFor,
} from './routing.js'

const MAX_SPEED_HISTORY = 30
const MAX_PROGRESS_SAMPLES = 20

/**
 * Check whether a URI is an HTTP(S) or protocol-relative URL (excluding `data:`, `blob:`, etc.).
 * @param {unknown} uri
 * @returns {boolean}
 */
function isHttpUri(uri) {
  return typeof uri === 'string' && /^(?:https?:)?\/\//i.test(uri.trim())
}

/**
 * Normalize mode string to `'auto' | 'fixed' | 'off'`.
 * @param {string | null | undefined} mode
 * @returns {'auto' | 'fixed' | 'off'}
 */
function normalizeMode(mode) {
  if (mode === 'fixed' || mode === 'force') { return 'fixed' }
  if (mode === 'off') { return 'off' }
  return 'auto'
}

/**
 * Normalize MCDN strategy string to `'proxy-all' | 'proxy-v1' | 'replace'`.
 * @param {string | null | undefined} mcdnMode
 * @returns {'proxy-all' | 'proxy-v1' | 'replace'}
 */
function normalizeMcdnMode(mcdnMode) {
  if (mcdnMode === 'proxy-v1' || mcdnMode === 'replace') { return mcdnMode }
  return 'proxy-all'
}

/**
 * Create a per-video Shaka 5 CDN Accelerator routing session.
 *
 * @param {{
 *   enabled?: boolean,
 *   mode?: 'auto' | 'fixed' | 'off',
 *   fixedHost?: string,
 *   customHost?: string,
 *   mcdnMode?: 'proxy-all' | 'proxy-v1' | 'replace',
 *   preferOverseas?: boolean,
 *   getBufferAheadS?: () => number,
 *   getRequiredBps?: () => number,
 *   isDocumentHidden?: () => boolean,
 *   fetchImpl?: typeof fetch,
 *   now?: () => number,
 *   onUpdate?: (snapshot: ReturnType<ReturnType<typeof createCdnAcceleratorSession>['getSnapshot']>) => void,
 * }} [options]
 */
export function createCdnAcceleratorSession(options = {}) {
  const config = {
    enabled: options.enabled !== false,
    mode: normalizeMode(options.mode),
    fixedHost: cleanHost(options.fixedHost),
    customHost: cleanHost(options.customHost),
    mcdnMode: normalizeMcdnMode(options.mcdnMode),
    preferOverseas: options.preferOverseas !== false,
  }

  const getBufferAheadS = typeof options.getBufferAheadS === 'function'
    ? options.getBufferAheadS
    : () => 10
  const getRequiredBps = typeof options.getRequiredBps === 'function'
    ? options.getRequiredBps
    : () => 0
  const isDocumentHidden = typeof options.isDocumentHidden === 'function'
    ? options.isDocumentHidden
    : () => (typeof document !== 'undefined' && document.visibilityState === 'hidden')
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now()
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null

  /** @type {Map<string, { key: string, isAudio: boolean, urls: Record<string, string>, issued: string[] }>} */
  const reps = new Map()
  /** @type {string | null} */
  let primaryVideoKey = null

  /** @type {string | null} */
  let activeHost = null
  /** @type {string | null} */
  let switchedHost = null
  /** @type {string | null} */
  let detourHost = null
  /** @type {'hit' | 'miss' | null} */
  let cacheStatus = null

  /** @type {Map<string, ReturnType<typeof createEstimator>>} */
  const estimators = new Map()
  /** @type {Map<string, { uri: string, host: string, key: string | null, startedAt: number, firstByteAt: number | null, loaded: number, total: number, samples: Array<[number, number]>, rateBps: number, cache: 'hit' | 'miss' | null }>} */
  const inflightMap = new Map()
  /** @type {Map<string, number[]>} */
  const errorTimestamps = new Map()
  /** @type {Map<string, number>} */
  const rangeBugCooldowns = new Map()
  /** @type {Record<string, boolean>} */
  const measuredHosts = {}
  /** @type {Record<string, number>} */
  const lostRaceAt = {}

  /** @type {number[]} */
  const speedHistory = []
  /** @type {Array<{ at: number, from: string | null, to: string, trigger: string, winnerMbps: number, currentMbps: number }>} */
  const switches = []
  /** @type {Array<{ host: string, ok: boolean, status: number, rangeBug: boolean, ms: number, bytes: number, mbps: number, cache: 'hit' | 'miss' | null }>} */
  let lastProbeResults = []

  let latestTransferBps = 0
  let racing = false
  let cooldownUntil = 0
  let lastNoSwitchCooldownMs = 0
  let destroyed = false
  /** @type {AbortController | null} */
  let raceAbortController = null

  function emitUpdate() {
    if (destroyed || !onUpdate) { return }
    try {
      onUpdate(getSnapshot())
    } catch {
      // Never let UI callback failures disrupt Shaka networking
    }
  }

  function isHostInRangeBugCooldown(host, now = nowFn()) {
    if (!host) { return false }
    const until = rangeBugCooldowns.get(host)
    if (!until) { return false }
    if (until <= now) {
      rangeBugCooldowns.delete(host)
      return false
    }
    return true
  }

  function getActiveRangeBugHosts(now = nowFn()) {
    const out = []
    for (const [host, until] of rangeBugCooldowns.entries()) {
      if (until > now) {
        out.push(host)
      } else {
        rangeBugCooldowns.delete(host)
      }
    }
    return out
  }

  function getEstimator(host) {
    let est = estimators.get(host)
    if (!est) {
      est = createEstimator()
      estimators.set(host, est)
    }
    return est
  }

  function pruneAndCountErrors(host, now) {
    if (!host) { return 0 }
    const list = errorTimestamps.get(host)
    if (!list || list.length === 0) { return 0 }
    const cutoff = now - ERROR_WINDOW_MS
    const recent = list.filter(ts => ts >= cutoff)
    if (recent.length > 0) {
      errorTimestamps.set(host, recent)
    } else {
      errorTimestamps.delete(host)
    }
    return recent.length
  }

  function getFailedCountsMap(now) {
    /** @type {Record<string, number>} */
    const out = {}
    for (const host of errorTimestamps.keys()) {
      const count = pruneAndCountErrors(host, now)
      if (count > 0) {
        out[host] = count
      }
    }
    return out
  }

  function getActiveRep() {
    if (primaryVideoKey && reps.has(primaryVideoKey)) {
      return reps.get(primaryVideoKey)
    }
    for (const rep of reps.values()) {
      if (!rep.isAudio) { return rep }
    }
    return reps.values().next().value || null
  }

  function registerIssuedUris(uris) {
    if (!Array.isArray(uris) || uris.length === 0) { return null }
    let key = null
    for (const u of uris) {
      key = fileKey(u)
      if (key) { break }
    }
    if (!key) { return null }

    const repId = repIdOf(key)
    const isAudio = Boolean(repId && AUDIO_ID_RE.test(repId))

    let rep = reps.get(key)
    if (!rep) {
      rep = { key, isAudio, urls: {}, issued: [] }
      reps.set(key, rep)
    }
    if (!isAudio && !primaryVideoKey) {
      primaryVideoKey = key
    }

    for (const raw of uris) {
      if (typeof raw !== 'string' || !raw) { continue }
      const candidate = unwrapSzbdydUrl(raw) || raw
      const info = classifyCdnHost(candidate)
      if (info.isLive || info.isPcdn || info.isMcdn || !info.host) { continue }
      if (fileKey(candidate) !== key) { continue }
      if (!rep.urls[info.host]) {
        rep.urls[info.host] = candidate
        rep.issued.push(info.host)
      }
    }

    return rep
  }

  function buildUrlForHostFromUris(rankedUris, targetHost, rep) {
    const cleanTarget = cleanHost(targetHost)
    if (!cleanTarget || !isValidHostname(cleanTarget)) { return null }

    // 1. Prefer issued URL for that exact host (critical for Akamai)
    for (const u of rankedUris) {
      if (hostOf(u).split(':')[0] === cleanTarget) {
        return u
      }
    }
    if (rep && rep.urls[cleanTarget]) {
      return rep.urls[cleanTarget]
    }

    // 2. Host-swap onto a clean UPOS source URL (never swap Akamai URL tokens!)
    if (isAkamaiHost(cleanTarget)) {
      return null
    }
    if (rep) {
      const fromRep = urlFor(rep, cleanTarget)
      if (fromRep) { return fromRep }
    }
    const uposSource = rankedUris.find(u => isUposHost(u)) ||
      rankedUris.find((u) => {
        const c = classifyCdnHost(u)
        return !c.isAkamai && !c.isLive && !c.isMcdn
      })
    if (!uposSource) { return null }
    return replaceHost(uposSource, cleanTarget)
  }

  function prependUnique(url, list) {
    if (!url) { return list }
    const out = [url]
    for (const item of list) {
      if (item && item !== url) {
        out.push(item)
      }
    }
    return out
  }

  /**
   * Prepare Shaka request URIs on `requestFilter`.
   * - **NEVER** reorders when `attempt > 0` so Shaka's retry loop iterates backups cleanly!
   * - On `attempt === 0`, prepends fixed/detour/switched URL ahead of `rankBiliCdnUrls(uris)`.
   * - Leaves live `/live-bvc/` URLs untouched.
   *
   * @param {string[]} uris
   * @param {number} [attempt]
   * @returns {string[]}
   */
  function prepareRequestUris(uris, attempt = 0) {
    if (!Array.isArray(uris) || uris.length === 0) {
      return uris
    }
    // CRITICAL INVARIANT: NEVER reorder retries (`attempt > 0`)!
    if (attempt > 0) {
      return uris
    }

    // Ignore non-HTTP(S) URIs (e.g. `data:text/vtt` embedded subtitles or `blob:` manifests)
    if (!uris.some(isHttpUri)) {
      return uris
    }

    if (uris.some(u => isLiveStreamUrl(u))) {
      return uris
    }

    const rep = registerIssuedUris(uris)
    const ranked = rankBiliCdnUrls(uris)
    if (ranked.length === 0) {
      return uris
    }

    if (!config.enabled || config.mode === 'off') {
      if (!activeHost) {
        activeHost = hostOf(ranked[0]).split(':')[0] || null
      }
      return ranked
    }

    const now = nowFn()
    const hasCleanIssued = ranked.some((u) => {
      const c = classifyCdnHost(u)
      return !c.isPcdn && !c.isMcdn
    })

    let baseList = ranked
    // Only rewrite/proxy MCDN/PCDN when NO clean issued backup exists!
    if (!hasCleanIssued) {
      const rescued = []
      for (const u of ranked) {
        const rw = rewriteStreamUrl(u, {
          enabled: true,
          mode: 'auto',
          fixedHost: config.fixedHost,
          customHost: config.customHost,
          mcdnMode: config.mcdnMode,
        })
        if (rw.changed && rw.url && !rescued.includes(rw.url)) {
          rescued.push(rw.url)
        }
      }
      if (rescued.length > 0) {
        baseList = [...rescued, ...ranked.filter(u => !rescued.includes(u))]
      }
    }

    // Filter out rangeBug-cooled hosts from the #1 slot when an alternative exists
    if (baseList.length > 1 && isHostInRangeBugCooldown(hostOf(baseList[0]).split(':')[0], now)) {
      const healthy = baseList.filter(u => !isHostInRangeBugCooldown(hostOf(u).split(':')[0], now))
      if (healthy.length > 0) {
        const cooled = baseList.filter(u => !healthy.includes(u))
        baseList = [...healthy, ...cooled]
      }
    }

    // Fixed mode: prepend customHost || fixedHost ahead of ranked failover backups
    if (config.mode === 'fixed') {
      const pinned = config.customHost || config.fixedHost
      if (pinned && !isHostInRangeBugCooldown(pinned, now)) {
        const fixedUrl = buildUrlForHostFromUris(baseList, pinned, rep)
        if (fixedUrl) {
          activeHost = pinned
          return prependUnique(fixedUrl, baseList)
        }
      }
      if (!activeHost) {
        activeHost = hostOf(baseList[0]).split(':')[0] || null
      }
      return baseList
    }

    // Auto mode: one-shot stuck-fragment detour > switched activeHost > start-native
    if (detourHost && !isHostInRangeBugCooldown(detourHost, now)) {
      const detourUrl = buildUrlForHostFromUris(baseList, detourHost, rep)
      detourHost = null
      if (detourUrl) {
        return prependUnique(detourUrl, baseList)
      }
    } else {
      detourHost = null
    }

    if (switchedHost && !isHostInRangeBugCooldown(switchedHost, now)) {
      const switchedUrl = buildUrlForHostFromUris(baseList, switchedHost, rep)
      if (switchedUrl) {
        activeHost = switchedHost
        return prependUnique(switchedUrl, baseList)
      }
    } else if (switchedHost && isHostInRangeBugCooldown(switchedHost, now)) {
      switchedHost = null
    }

    // Start-native: keep Bilibili's best clean issued host at index 0
    const firstHost = hostOf(baseList[0]).split(':')[0] || null
    if (!activeHost && firstHost) {
      activeHost = firstHost
    }
    return baseList
  }

  function getCurrentBps() {
    if (activeHost && estimators.has(activeHost)) {
      const est = estimators.get(activeHost).estimate()
      if (est != null && est > 0) { return est }
    }
    return latestTransferBps
  }

  async function launchEvidenceRace(verdictInput, { stuckReq = null, onStuckWinner = null } = {}) {
    if (destroyed || racing || !config.enabled || config.mode !== 'auto') { return }
    if (isDocumentHidden()) { return }

    const now = nowFn()
    if (switches.length >= MAX_SWITCHES || now < cooldownUntil) { return }

    const rep = getActiveRep()
    if (!rep) { return }

    const current = activeHost || rep.issued[0] || null
    const catalog = getCdnCatalog()
    const candidates = candidatesFor(rep, catalog.candidatePool)
    const tzKey = getTimezoneKey()
    const history = loadHostHistory(tzKey)

    const challengers = pickChallengers({
      candidates,
      current,
      issued: rep.issued,
      measured: measuredHosts,
      failed: getFailedCountsMap(now),
      lost: lostRaceAt,
      rangeBugCooldowns,
      history,
      preferOverseas: config.preferOverseas,
      now,
    })

    if (challengers.length === 0) { return }

    racing = true
    raceAbortController = new AbortController()
    emitUpdate()

    try {
      const results = await runChallengerRace({
        challengers,
        urlForHost: host => urlFor(rep, host),
        rangeStart: 0,
        raceBytes: RACE_BYTES,
        timeoutMs: RACE_TIMEOUT_MS,
        fetchImpl,
        signal: raceAbortController.signal,
      })

      if (destroyed) { return }

      const finishNow = nowFn()
      lastProbeResults = results
      const latestHistory = loadHostHistory(tzKey)

      for (const r of results) {
        measuredHosts[r.host] = true
        if (r.rangeBug) {
          rangeBugCooldowns.set(r.host, finishNow + RANGE_BUG_COOLDOWN_MS)
          recordFailure(latestHistory, r.host, finishNow)
        } else if (r.ok && r.mbps > 0) {
          recordSample(latestHistory, r.host, r.mbps, finishNow)
        } else if (r.error !== 'Aborted') {
          recordFailure(latestHistory, r.host, finishNow)
        }
      }
      saveHostHistory(latestHistory, tzKey)

      const sustainedBps = current && estimators.has(current)
        ? (estimators.get(current).estimate() || 0)
        : 0
      const recentErrors = current ? pruneAndCountErrors(current, finishNow) : 0

      let decision
      if (verdictInput.trigger === 'stuck' && stuckReq) {
        decision = stuckRaceVerdict(
          results,
          stuckReq.rateBps || 0,
          sustainedBps,
          recentErrors,
          RACE_BYTES
        )
      } else {
        const baselineBps = verdictInput.trigger === 'errors' ? 0 : sustainedBps
        decision = raceVerdict(results, baselineBps, RACE_BYTES)
      }

      if (decision.switchTo) {
        const winnerRes = results.find(r => r.host === decision.switchTo)
        const prevHost = current
        switchedHost = decision.switchTo
        activeHost = decision.switchTo
        cacheStatus = winnerRes?.cache || null
        estimators.delete(decision.switchTo)

        switches.push({
          at: finishNow,
          from: prevHost,
          to: decision.switchTo,
          trigger: verdictInput.trigger,
          winnerMbps: winnerRes ? Math.round(winnerRes.mbps * 100) / 100 : 0,
          currentMbps: Math.round((getCurrentBps() / 1e6) * 100) / 100,
        })
        lastNoSwitchCooldownMs = 0
        cooldownUntil = finishNow + nextCooldown('switch', switches.length, 0)

        if (onStuckWinner) {
          const winnerUrl = urlFor(rep, decision.switchTo)
          if (winnerUrl) {
            onStuckWinner({ winnerUrl, winnerHost: decision.switchTo, isVideoSwitch: true })
          }
        }
      } else if (decision.retryOn) {
        detourHost = decision.retryOn
        lastNoSwitchCooldownMs = nextCooldown('no-switch', switches.length, lastNoSwitchCooldownMs)
        cooldownUntil = finishNow + lastNoSwitchCooldownMs

        if (onStuckWinner) {
          const winnerUrl = urlFor(rep, decision.retryOn)
          if (winnerUrl) {
            onStuckWinner({ winnerUrl, winnerHost: decision.retryOn, isVideoSwitch: false })
          }
        }
      } else {
        for (const r of results) {
          if (r.host) {
            lostRaceAt[r.host] = finishNow
          }
        }
        lastNoSwitchCooldownMs = nextCooldown('no-switch', switches.length, lastNoSwitchCooldownMs)
        cooldownUntil = finishNow + lastNoSwitchCooldownMs
      }
    } finally {
      racing = false
      raceAbortController = null
      emitUpdate()
    }
  }

  function maybeEvaluateAndRace(now, { stuckReq = null, onStuckWinner = null } = {}) {
    if (destroyed || racing || !config.enabled || config.mode !== 'auto') { return }
    if (isDocumentHidden()) { return }
    if (switches.length >= MAX_SWITCHES || now < cooldownUntil) { return }

    const current = activeHost
    const est = current ? estimators.get(current) : null
    const requiredBps = Number(getRequiredBps()) || 0
    const bufferAheadS = Number(getBufferAheadS()) || 0
    const recentErrors = current ? pruneAndCountErrors(current, now) : 0

    const trigger = evaluate({
      now,
      requiredBps,
      bufferAheadS,
      inflight: Array.from(inflightMap.values()),
      estimateBps: est ? est.estimate() : null,
      measuredBytes: est ? est.bytes() : 0,
      measuredMs: est ? est.ms() : 0,
      recentErrors,
    })

    if (trigger) {
      launchEvidenceRace(trigger, {
        stuckReq: trigger.req || stuckReq,
        onStuckWinner,
      })
    }
  }

  /**
   * Notify session when HTTP response headers arrive for a segment request.
   * @param {string} uri
   * @param {Headers | Record<string, string> | Array<{ name: string, value: string }> | null | undefined} headers
   */
  function onHeaders(uri, headers) {
    if (!isHttpUri(uri)) { return }
    const now = nowFn()
    const host = hostOf(uri).split(':')[0]
    const verdict = cacheVerdict(headers)
    if (verdict) {
      cacheStatus = verdict
    }
    const existing = inflightMap.get(uri)
    if (existing) {
      if (!existing.firstByteAt) { existing.firstByteAt = now }
      if (verdict) { existing.cache = verdict }
    } else if (host) {
      inflightMap.set(uri, {
        uri,
        host,
        key: fileKey(uri),
        startedAt: now,
        firstByteAt: now,
        loaded: 0,
        total: 0,
        samples: [[now, 0]],
        rateBps: 0,
        cache: verdict,
      })
    }
    if (verdict) {
      emitUpdate()
    }
  }

  /**
   * Feed in-flight segment transfer progress from Shaka's `progressUpdated` callback.
   * @param {string} uri
   * @param {number} bytesLoaded
   * @param {number} totalBytes
   * @param {number} elapsedMs
   * @param {Headers | Record<string, string> | null} [headers]
   * @param {{ onStuckWinner?: (info: { winnerUrl: string, winnerHost: string, isVideoSwitch: boolean }) => void }} [meta]
   */
  function onProgress(uri, bytesLoaded, totalBytes, elapsedMs, headers = null, meta = {}) {
    if (!isHttpUri(uri)) { return }
    const now = nowFn()
    const host = hostOf(uri).split(':')[0]
    if (!host) { return }

    if (!activeHost) {
      activeHost = host
    }

    const verdict = headers ? cacheVerdict(headers) : null
    if (verdict) {
      cacheStatus = verdict
    }

    let req = inflightMap.get(uri)
    if (!req) {
      const startedAt = now - Math.max(0, Number(elapsedMs) || 0)
      req = {
        uri,
        host,
        key: fileKey(uri),
        startedAt,
        firstByteAt: bytesLoaded > 0 ? now : null,
        loaded: Math.max(0, Number(bytesLoaded) || 0),
        total: Math.max(0, Number(totalBytes) || 0),
        samples: [[startedAt, 0]],
        rateBps: 0,
        cache: verdict,
      }
      inflightMap.set(uri, req)
    } else {
      if (bytesLoaded > 0 && !req.firstByteAt) {
        req.firstByteAt = now
      }
      req.loaded = Math.max(req.loaded, Number(bytesLoaded) || 0)
      if (totalBytes > 0) {
        req.total = Number(totalBytes)
      }
      if (verdict) {
        req.cache = verdict
      }
    }

    req.samples.push([now, req.loaded])
    if (req.samples.length > MAX_PROGRESS_SAMPLES) {
      req.samples.shift()
    }
    req.rateBps = recentRate(req.samples, now, 2000)

    maybeEvaluateAndRace(now, { stuckReq: req, onStuckWinner: meta?.onStuckWinner })
  }

  /**
   * Feed completed segment telemetry from Shaka's `responseFilter`.
   * @param {string} uri
   * @param {number} bytes
   * @param {number} timeMs
   * @param {Headers | Record<string, string> | null} [headers]
   */
  function onComplete(uri, bytes, timeMs, headers = null) {
    if (!isHttpUri(uri)) { return }
    inflightMap.delete(uri)

    const now = nowFn()
    const host = hostOf(uri).split(':')[0]
    if (!host) { return }

    const verdict = headers ? cacheVerdict(headers) : null
    if (verdict) {
      cacheStatus = verdict
    }

    if (!activeHost) {
      activeHost = host
    }

    const numBytes = Number(bytes) || 0
    const durationMs = Number(timeMs) || 0

    if (numBytes >= MIN_SAMPLE_BYTES && durationMs > 0) {
      const est = getEstimator(host)
      est.sample(durationMs, numBytes)
      measuredHosts[host] = true

      const mbps = throughputMbps(numBytes, durationMs)
      latestTransferBps = mbps * 1e6
      speedHistory.push(Math.round(mbps * 100) / 100)
      if (speedHistory.length > MAX_SPEED_HISTORY) {
        speedHistory.shift()
      }

      if (numBytes >= MIN_TOTAL_BYTES) {
        const tzKey = getTimezoneKey()
        const history = loadHostHistory(tzKey)
        recordSample(history, host, mbps, now)
        saveHostHistory(history, tzKey)
      }
    }

    maybeEvaluateAndRace(now)
    emitUpdate()
  }

  /**
   * Feed segment download failures (including Akamai `rangeBug` 200 OK aborts).
   * - If `abortedByRace` is true, returns cleanly without penalizing the host.
   * - If `rangeBug` is true, places the host on a 180s cooldown and clears `activeHost` if it matched.
   *
   * @param {string} uri
   * @param {{ rangeBug?: boolean, abortedByRace?: boolean, status?: number }} [info]
   */
  function onFailure(uri, { rangeBug = false, abortedByRace = false } = {}) {
    if (!isHttpUri(uri)) { return }
    inflightMap.delete(uri)
    if (abortedByRace) {
      return
    }

    const now = nowFn()
    const host = hostOf(uri).split(':')[0]
    if (!host) { return }

    const tzKey = getTimezoneKey()
    const history = loadHostHistory(tzKey)
    recordFailure(history, host, now)
    saveHostHistory(history, tzKey)

    if (rangeBug) {
      rangeBugCooldowns.set(host, now + RANGE_BUG_COOLDOWN_MS)
      if (switchedHost === host) {
        switchedHost = null
      }
      if (activeHost === host) {
        activeHost = null
      }
      emitUpdate()
      return
    }

    const list = errorTimestamps.get(host) || []
    list.push(now)
    errorTimestamps.set(host, list)
    pruneAndCountErrors(host, now)

    maybeEvaluateAndRace(now)
    emitUpdate()
  }

  /**
   * Manually test candidate servers (for the "Test other servers" UI button).
   * @returns {Promise<{
   *   ok: boolean,
   *   reason?: string,
   *   results: Array<any>,
   *   fastestHost: string | null,
   *   switchedTo: string | null,
   * }>}
   */
  async function manualProbe() {
    if (destroyed) {
      return { ok: false, reason: 'destroyed', results: [], fastestHost: null, switchedTo: null }
    }
    const rep = getActiveRep()
    if (!rep) {
      return { ok: false, reason: 'no-active-stream', results: [], fastestHost: null, switchedTo: null }
    }
    if (racing) {
      return { ok: false, reason: 'already-racing', results: lastProbeResults, fastestHost: null, switchedTo: null }
    }

    const now = nowFn()
    const catalog = getCdnCatalog()
    const candidates = candidatesFor(rep, catalog.candidatePool)
      .filter(h => !isHostInRangeBugCooldown(h, now))

    racing = true
    raceAbortController = new AbortController()
    emitUpdate()

    try {
      const probe = await manualTestOtherServers({
        candidates,
        currentHost: activeHost,
        urlForHost: host => urlFor(rep, host),
        rangeStart: 0,
        raceBytes: RACE_BYTES,
        timeoutMs: RACE_TIMEOUT_MS,
        fetchImpl,
        signal: raceAbortController.signal,
        now,
      })

      if (destroyed) {
        return { ok: false, reason: 'destroyed', results: [], fastestHost: null, switchedTo: null }
      }

      const finishNow = nowFn()
      lastProbeResults = probe.results

      for (const r of probe.results) {
        measuredHosts[r.host] = true
        if (r.rangeBug) {
          rangeBugCooldowns.set(r.host, finishNow + RANGE_BUG_COOLDOWN_MS)
        }
      }

      let switchedTo = null
      if (probe.fastestHost && config.enabled && config.mode === 'auto') {
        const winnerRes = probe.results.find(r => r.host === probe.fastestHost)
        const currentMbps = getCurrentBps() / 1e6
        if (!activeHost || (winnerRes && winnerRes.mbps > currentMbps)) {
          const prevHost = activeHost
          switchedHost = probe.fastestHost
          activeHost = probe.fastestHost
          cacheStatus = winnerRes?.cache || null
          estimators.delete(probe.fastestHost)
          switchedTo = probe.fastestHost
          switches.push({
            at: finishNow,
            from: prevHost,
            to: probe.fastestHost,
            trigger: 'manual',
            winnerMbps: winnerRes ? Math.round(winnerRes.mbps * 100) / 100 : 0,
            currentMbps: Math.round(currentMbps * 100) / 100,
          })
        }
      }

      return {
        ok: true,
        results: probe.results,
        fastestHost: probe.fastestHost,
        switchedTo,
      }
    } finally {
      racing = false
      raceAbortController = null
      emitUpdate()
    }
  }

  /**
   * Update session configuration dynamically without recreating the session.
   * @param {Partial<typeof config>} partial
   */
  function updateConfig(partial = {}) {
    if (!partial || typeof partial !== 'object') { return }
    if (typeof partial.enabled === 'boolean') { config.enabled = partial.enabled }
    if (partial.mode != null) { config.mode = normalizeMode(partial.mode) }
    if (partial.fixedHost != null) { config.fixedHost = cleanHost(partial.fixedHost) }
    if (partial.customHost != null) { config.customHost = cleanHost(partial.customHost) }
    if (partial.mcdnMode != null) { config.mcdnMode = normalizeMcdnMode(partial.mcdnMode) }
    if (typeof partial.preferOverseas === 'boolean') { config.preferOverseas = partial.preferOverseas }

    if (!config.enabled || config.mode === 'off') {
      switchedHost = null
      detourHost = null
    } else if (config.mode === 'fixed') {
      const pinned = config.customHost || config.fixedHost
      if (pinned) {
        activeHost = pinned
      }
      switchedHost = null
      detourHost = null
    }
    emitUpdate()
  }

  /**
   * Return an immutable snapshot for the in-player popover, Stats for Nerds, and Settings.
   */
  function getSnapshot() {
    const now = nowFn()
    const rep = getActiveRep()
    const catalog = getCdnCatalog()
    const currentBps = getCurrentBps()
    const requiredBps = Number(getRequiredBps()) || 0
    const candidateHosts = rep
      ? candidatesFor(rep, catalog.candidatePool)
      : [...catalog.candidatePool]

    return {
      enabled: config.enabled,
      mode: config.mode,
      activeHost,
      activeHostInfo: describeCdnHost(activeHost),
      cacheStatus,
      currentBps,
      currentMbps: Math.round((currentBps / 1e6) * 100) / 100,
      requiredBps,
      speedHistory: speedHistory.slice(),
      switches: switches.slice(),
      candidateHosts,
      issuedHosts: rep ? rep.issued.slice() : [],
      racing,
      learnedHosts: getLearnedHosts(now),
      rangeBugHosts: getActiveRangeBugHosts(now),
      lastProbeResults: lastProbeResults.slice(),
    }
  }

  function clearLearnedHistory() {
    clearGlobalLearnedHistory()
    emitUpdate()
  }

  function getSanitizedDiagnostics() {
    return buildSanitizedDiagnostics(getSnapshot())
  }

  function destroy() {
    destroyed = true
    if (raceAbortController) {
      try {
        raceAbortController.abort()
      } catch {
        // Ignore abort errors
      }
      raceAbortController = null
    }
    inflightMap.clear()
    reps.clear()
    estimators.clear()
    errorTimestamps.clear()
  }

  return {
    updateConfig,
    prepareRequestUris,
    onHeaders,
    onProgress,
    onComplete,
    onFailure,
    manualProbe,
    getSnapshot,
    clearLearnedHistory,
    getSanitizedDiagnostics,
    destroy,
  }
}
