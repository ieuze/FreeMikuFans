import { recordBiliCdnSample } from '../api/bilibili.js'
import { hostOf } from './rewrite.js'
import { fileKey, parseContentRange, parseRange } from './routing.js'

// Scheme plugins are shared by all players. Each attempt belongs to exactly
// one player, even when two ranges of the same signed URL are in flight.
const registeredEngines = new WeakSet()
const attempts = new WeakMap()

function header(headers, name) {
  return headers?.[name] ?? Object.entries(headers || {}).find(([key]) => key.toLowerCase() === name)?.[1]
}

function expectedRangeLength(range, contentRange) {
  // Some cross-origin fetches hide Content-Range. A bounded request still
  // gives us the expected size, but only a visible total can prove early EOF.
  if (!contentRange) { return range.length }
  const received = parseContentRange(contentRange)
  if (!received || received.start !== range.start || received.end < received.start) { return 0 }
  const lastByte = Number.isFinite(received.total) ? received.total - 1 : Infinity
  const requestedEnd = Number.isFinite(range.end) ? range.end : Infinity
  const expectedEnd = Math.min(lastByte, requestedEnd)
  if (Number.isFinite(expectedEnd) && received.end !== expectedEnd) { return 0 }
  return received.end - received.start + 1
}

function rangePlugin(shaka, uri, request, type, progressUpdated, headersReceived, config) {
  const state = attempts.get(request)
  const { HttpFetchPlugin } = shaka.net
  if (!state?.range) {
    return HttpFetchPlugin.parse(uri, request, type, progressUpdated, headersReceived, config)
  }

  const { range, session } = state
  const startedAt = Date.now()
  let expected = range.length
  let loaded = 0
  let lastHeaders = null
  let settled = false
  let textError = false

  function onStuckWinner({ winnerUrl }) {
    if (settled || state.rangeBug || state.byRace || request.attempt) { return }
    if (!fileKey(uri) || fileKey(uri) !== fileKey(winnerUrl)) { return }
    // The next attempt must keep this request's file, signature and Range.
    request.uris = [uri, winnerUrl, ...request.uris.slice(1).filter(url => url !== winnerUrl)]
    state.byRace = true
    operation.abort()
  }

  function onHeaders(headers) {
    lastHeaders = headers
    const contentRange = header(headers, 'content-range')
    expected = expectedRangeLength(range, contentRange)
    const length = Number(header(headers, 'content-length'))
    const contentType = header(headers, 'content-type') || ''
    textError = /^text\/|xml|json/i.test(contentType)
    // Electron exposes Content-Range on CDN responses, including chunked 206.
    // Stop unbounded media downloads before Shaka buffers the entire file.
    const unboundedMedia = !contentRange && !length && /^(video|audio)\/|^application\/octet-stream/i.test(contentType)
    if (unboundedMedia || (!textError && (expected === 0 || length > expected))) {
      state.rangeBug = true
      operation.abort()
      return
    }
    session.onHeaders(uri, headers, state)
    headersReceived(headers)
  }

  function onProgress(time, bytes, remaining) {
    if (settled || state.rangeBug || state.byRace) { return }
    // HttpFetchPlugin reports deltas to Shaka. The estimator needs cumulative
    // bytes per attempt, including when there is no Content-Length.
    loaded += bytes
    if (loaded > expected && !textError) {
      state.rangeBug = true
      operation.abort()
      return
    }
    progressUpdated(time, bytes, remaining)
    const total = expected || loaded + Math.max(0, remaining || 0)
    session.onProgress(uri, loaded, total, Date.now() - startedAt, lastHeaders, {
      id: state, uris: request.uris, onStuckWinner
    })
  }

  const operation = HttpFetchPlugin.parse(uri, request, type, onProgress, onHeaders, config)
  function finish(response, error) {
    settled = true
    session.endRequest(state)
    const { Severity, Category, Code } = shaka.util.Error
    // Response filters run *after* NetworkingEngine's retry loop. Reject here
    // even if a 200 body completed before the first progress event.
    const bytes = response?.data?.byteLength
    if (state.rangeBug || (response && (response.status !== 206 || !bytes ||
      (Number.isFinite(expected) && bytes !== expected)))) {
      state.rangeBug = true
      const status = response?.status ?? (header(lastHeaders, 'content-range') ? 206 : 200)
      throw new shaka.util.Error(Severity.RECOVERABLE, Category.NETWORK, Code.BAD_HTTP_STATUS, uri, status)
    }
    if (state.byRace) {
      throw new shaka.util.Error(Severity.RECOVERABLE, Category.NETWORK, Code.TIMEOUT, uri)
    }
    if (error) { throw error }
    return response
  }
  // Aborting an already buffered fetch can still resolve it. Handle both
  // outcomes without chain() converting that success to OPERATION_ABORTED.
  return new shaka.util.AbortableOperation(
    operation.promise.then(response => finish(response), error => finish(null, error)),
    () => operation.abort()
  )
}

export function registerCdnNetworkFilters(shaka, player, session) {
  const { NetworkingEngine, HttpFetchPlugin } = shaka.net
  const { SEGMENT } = NetworkingEngine.RequestType
  const engine = player.getNetworkingEngine()
  if (!registeredEngines.has(NetworkingEngine) && HttpFetchPlugin?.isSupported()) {
    const plugin = rangePlugin.bind(null, shaka)
    const priority = NetworkingEngine.PluginPriority.APPLICATION
    NetworkingEngine.registerScheme('https', plugin, priority, true)
    NetworkingEngine.registerScheme('http', plugin, priority, true)
    registeredEngines.add(NetworkingEngine)
  }

  engine.registerRequestFilter((type, request) => {
    if (type !== SEGMENT || !request.uris.some(url => /^(?:https?:)?\/\//i.test(url))) { return }
    // Keep retries in Shaka's existing backup order.
    if (!request.attempt) {
      request.uris = session.prepareRequestUris(request.uris)
    }
    const range = parseRange(header(request.headers, 'range'))
    attempts.set(request, { session, range, rangeBug: false, byRace: false })
  })

  engine.registerResponseFilter((type, response) => {
    if (type !== SEGMENT || ![200, 206].includes(response.status)) { return }
    const uri = response.uri || response.originalUri
    const host = hostOf(uri).split(':')[0]
    const bytes = response.data?.byteLength
    if (!host || !bytes) { return }
    const timeMs = Math.max(1, response.timeMs || 0)
    session.onComplete(uri, bytes, timeMs, response.headers)
    const sample = { ttfbMs: response.originalRequest?.timeToFirstByte || timeMs }
    // Tiny init/sidx/audio payloads are dominated by round-trip latency.
    if (bytes >= 131_072) {
      sample.bytesPerSec = bytes / timeMs * 1000
    }
    recordBiliCdnSample(host, sample)
  })

  player.addEventListener('downloadfailed', ({ requestType, request, error, aborted }) => {
    const state = attempts.get(request)
    if (requestType !== SEGMENT || !state || state.byRace) { return }
    const { OPERATION_ABORTED, ATTEMPTS_EXHAUSTED } = shaka.util.Error.Code
    // Shaka marks its connection/stall timer aborts before translating 7001
    // to TIMEOUT. Seek, ABR and teardown cancellations do not set this flag.
    if (error?.code === ATTEMPTS_EXHAUSTED || (error?.code === OPERATION_ABORTED && !aborted)) { return }
    const uri = request.uris[(request.attempt || 0) % request.uris.length]
    const host = hostOf(uri).split(':')[0]
    if (!host) { return }
    session.onFailure(uri, { rangeBug: state.rangeBug })
    recordBiliCdnSample(host, { failed: true, rangeBug: state.rangeBug })
  })
}
