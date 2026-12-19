/**
 * Bilibili VOD Evidence-Only CDN Routing Engine, Dual-EWMA Estimator & 206-Guarded Racer.
 *
 * Faithful MIT port of `realzza/bilibili-accelerator` v0.5.1 + PR #47 (`src/core/routing.js`)
 * enhanced with strict `status === 206` header guards (aborting Akamai full-file `200 OK`
 * responses immediately during races), Beijing time-band + timezone `localStorage` persistence,
 * and on-demand `manualTestOtherServers()` probing.
 *
 * MIT License
 * Copyright (c) 2026 realzza
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 */

import { describeCdnHost, getCdnCatalog } from './catalog.js'
import { hostOf, isAkamaiHost, isUposHost, sanitizeUrlForDiagnostics } from './rewrite.js'

// Race parameters: 768 KiB probe, 4s timeout
export const RACE_BYTES = 768 * 1024
export const RACE_TIMEOUT_MS = 4000

// Dual-EWMA estimator (fast=2s, slow=5s, min(fast, slow), ignore <16 KiB, require >=128 KiB)
export const EWMA_FAST_HALF_LIFE_S = 2
export const EWMA_SLOW_HALF_LIFE_S = 5
export const MIN_SAMPLE_BYTES = 16 * 1024
export const MIN_TOTAL_BYTES = 128 * 1024

// Stuck-fragment detection thresholds (tightened on cache MISS per PR #47)
export const STUCK_MIN_FRAGMENT_BYTES = 128 * 1024
export const STUCK_MIN_TRANSFER_MS = 500
export const STUCK_NO_FIRST_BYTE_MS = 1000
export const STUCK_URGENT_BUFFER_S = 3
export const STUCK_RATE_FACTOR = 1.3
export const STUCK_MIN_REMAINING_MS = 1000
export const STUCK_MARGIN_MS = 2000
export const MISS_MIN_TRANSFER_MS = 200
export const MISS_MIN_FRAGMENT_BYTES = 32 * 1024
export const MISS_NO_FIRST_BYTE_MS = 500

// Sustained shortfall thresholds
export const SHORTFALL_RATE_FACTOR = 1.2
export const SHORTFALL_MIN_BYTES = 4 * 1024 * 1024
export const SHORTFALL_MIN_MS = 8000
export const SHORTFALL_BUFFER_S = 30

// Error window & switching guardrails
export const ERROR_WINDOW_MS = 30000
export const ERROR_LIMIT = 2
export const SWITCH_GAIN = 1.5
export const MAX_SWITCHES = 4
export const SWITCH_BACKOFF_MS = 10000 // 10 -> 20 -> 40 -> 80s
export const NO_SWITCH_COOLDOWN_MS = 15000
export const MAX_COOLDOWN_MS = 120000
export const LOST_RACE_REST_MS = 60000
export const RANGE_BUG_COOLDOWN_MS = 180000

// Learned history decay (3-day half-life all-hours, 7-day per Beijing band, 1h failure penalty)
export const HISTORY_STORAGE_KEY = 'fmf_bili_accel_history_v1'
export const HISTORY_HALF_LIFE_MS = 3 * 24 * 60 * 60 * 1000
export const BAND_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000
export const BAND_PRIOR = 1
export const BEIJING_UTC_OFFSET_H = 8
export const RECENT_FAILURE_MS = 60 * 60 * 1000
export const EXPLORE_RATE = 0.2
export const UNKNOWN_HOST_MBPS = 10

export const AUDIO_ID_RE = /^30(?:2\d\d|25\d)$/

// ---- Fragment identity ----

/**
 * Extract the representation filename (`<cid>-1-<repId>.m4s`) identifying identical bytes across hosts.
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
export function fileKey(value) {
  let url
  try {
    url = new URL(String(value || ''))
  } catch {
    return null
  }
  const name = url.pathname.slice(url.pathname.lastIndexOf('/') + 1)
  return /\.(?:m4s|mp4|flv)$/i.test(name) ? name : null
}

/**
 * @param {string | null | undefined} key
 * @returns {string | null}
 */
export function cidOf(key) {
  const m = /^(\d+)/.exec(String(key || ''))
  return m ? m[1] : null
}

/**
 * @param {string | null | undefined} key
 * @returns {string | null}
 */
export function repIdOf(key) {
  const m = /-(\d+)\.(?:m4s|mp4|flv)$/i.exec(String(key || ''))
  return m ? m[1] : null
}

/**
 * Parse an HTTP `Range: bytes=start-end` header string.
 * @param {string | null | undefined} value
 * @returns {{ start: number, end: number, length: number } | null}
 */
export function parseRange(value) {
  const m = /bytes=(\d+)-(\d*)/i.exec(String(value || ''))
  if (!m) { return null }
  const start = Number(m[1])
  const end = m[2] === '' ? NaN : Number(m[2])
  return { start, end, length: Number.isNaN(end) ? NaN : end - start + 1 }
}

/**
 * Parse an HTTP `Content-Range: bytes start-end/total` header string.
 * @param {string | null | undefined} value
 * @returns {{ start: number, end: number, total: number } | null}
 */
export function parseContentRange(value) {
  const m = /^\s*bytes\s+(\d+)-(\d+)\/(\d+|\*)\s*$/i.exec(String(value || ''))
  if (!m) { return null }
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === '*' ? NaN : Number(m[3]),
  }
}

// ---- Representation table & host swapping ----

/**
 * Build a URL for `host` for representation `rep`:
 * - Uses Bilibili's issued URL for `host` when present (required for Akamai).
 * - Otherwise swaps the host onto an issued clean UPOS URL when `host` is a UPOS mirror.
 * @param {{ urls: Record<string, string>, issued: string[] } | null} rep
 * @param {string} host
 * @returns {string | null}
 */
export function urlFor(rep, host) {
  if (!rep || !host) { return null }
  const lower = String(host).toLowerCase()
  if (rep.urls[lower]) {
    return rep.urls[lower]
  }
  if (!isUposHost(lower) || isAkamaiHost(lower)) {
    return null
  }
  const source = rep.issued.filter(isUposHost).map(h => rep.urls[h])[0]
  if (!source) { return null }
  try {
    const next = new URL(source)
    next.host = lower
    next.protocol = 'https:'
    next.port = ''
    return next.toString()
  } catch {
    return null
  }
}

/**
 * Return every reachable candidate host for a representation (issued hosts first, then pool mirrors).
 * @param {{ urls: Record<string, string>, issued: string[] } | null} rep
 * @param {string[]} [pool]
 * @returns {string[]}
 */
export function candidatesFor(rep, pool) {
  if (!rep) { return [] }
  const out = rep.issued.slice()
  const activePool = Array.isArray(pool) && pool.length > 0
    ? pool
    : getCdnCatalog().candidatePool
  for (const h of activePool) {
    const host = String(h || '').toLowerCase()
    if (host && !out.includes(host) && urlFor(rep, host)) {
      out.push(host)
    }
  }
  return out
}

// ---- Dual-EWMA goodput estimator ----

/**
 * Exponentially weighted moving average with half-life in seconds and zero-bias correction.
 * @param {number} halfLifeS
 */
export function createEwma(halfLifeS) {
  const alpha = Math.exp(Math.log(0.5) / halfLifeS)
  let estimate = 0
  let totalWeight = 0
  return {
    sample(weight, value) {
      const adjAlpha = Math.pow(alpha, weight)
      estimate = value * (1 - adjAlpha) + adjAlpha * estimate
      totalWeight += weight
    },
    get() {
      const zeroFactor = 1 - Math.pow(alpha, totalWeight)
      return zeroFactor > 0 ? estimate / zeroFactor : 0
    },
  }
}

/**
 * Dual-EWMA goodput estimator (`fast=2s`, `slow=5s`, `min(fast, slow)`).
 * Ignores transfers `<16 KiB` and requires `>=128 KiB` cumulative bytes before returning an estimate.
 */
export function createEstimator() {
  const fast = createEwma(EWMA_FAST_HALF_LIFE_S)
  const slow = createEwma(EWMA_SLOW_HALF_LIFE_S)
  let bytes = 0
  let ms = 0
  return {
    sample(durationMs, numBytes) {
      if (!(durationMs > 0) || !(numBytes >= MIN_SAMPLE_BYTES)) {
        return false
      }
      const bps = (8000 * numBytes) / durationMs
      fast.sample(durationMs / 1000, bps)
      slow.sample(durationMs / 1000, bps)
      bytes += numBytes
      ms += durationMs
      return true
    },
    estimate() {
      return bytes >= MIN_TOTAL_BYTES ? Math.min(fast.get(), slow.get()) : null
    },
    bytes() { return bytes },
    ms() { return ms },
  }
}

/**
 * Compute transfer rate (bps) over the trailing `windowMs` of `[[timeMs, loadedBytes], ...]`.
 * @param {Array<[number, number]>} samples
 * @param {number} now
 * @param {number} windowMs
 * @returns {number}
 */
export function recentRate(samples, now, windowMs) {
  if (!Array.isArray(samples) || samples.length === 0) { return 0 }
  const last = samples[samples.length - 1]
  let first = samples[0]
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    if (now - samples[i][0] <= windowMs) {
      first = samples[i]
    } else {
      break
    }
  }
  if (first === last) {
    first = samples[0]
  }
  const dt = last[0] - first[0]
  return dt > 0 ? (8000 * (last[1] - first[1])) / dt : 0
}

// ---- Cache verdict & evidence triggers ----

/**
 * Inspect response headers (`Headers`, plain object, or `[{ name, value }]`) for CDN edge cache status.
 * Supports EdgeOne (`eo-cache-status`), Alibaba (`x-cache`, `x-cache-status`), Cloudflare (`cf-cache-status`),
 * Huawei (`via` `TCP_*HIT`/`TCP_*MISS` & `nginx-hit: 1`).
 * @param {Headers | Record<string, string> | Array<{ name: string, value: string }> | null | undefined} headers
 * @returns {'hit' | 'miss' | null}
 */
export function cacheVerdict(headers) {
  if (!headers) { return null }
  /** @type {Record<string, string>} */
  const map = {}
  if (typeof headers.forEach === 'function' && !Array.isArray(headers)) {
    headers.forEach((value, key) => {
      map[String(key).toLowerCase()] = String(value ?? '')
    })
  } else if (Array.isArray(headers)) {
    for (const h of headers) {
      if (h && h.name) {
        map[String(h.name).toLowerCase()] = String(h.value ?? '')
      }
    }
  } else if (typeof headers === 'object') {
    for (const key of Object.keys(headers)) {
      map[key.toLowerCase()] = String(headers[key] ?? '')
    }
  }

  const status = map['eo-cache-status'] || map['x-cache'] || map['x-cache-status'] || map['cf-cache-status']
  if (status) {
    const token = status.trim().split(/[\s,;]+/)[0].toUpperCase()
    if (/MISS|EXPIRED|BYPASS|DYNAMIC/.test(token)) {
      return 'miss'
    }
    if (/HIT|STALE|REVALIDATED|UPDATING/.test(token)) {
      return 'hit'
    }
  }

  const via = (map.via || '').toUpperCase()
  if (/TCP_[A-Z_]*HIT/.test(via)) {
    return 'hit'
  }
  if (/TCP_[A-Z_]*MISS/.test(via)) {
    return 'miss'
  }
  if (map['nginx-hit'] === '1') {
    return 'hit'
  }
  return null
}

/**
 * Judge whether an in-flight video fragment is stuck against the remaining buffer.
 * @param {{ total: number, loaded: number, startedAt: number, firstByteAt?: number | null, rateBps?: number, cache?: 'hit' | 'miss' | null }} req
 * @param {number} now
 * @param {number} requiredBps
 * @param {number} bufferAheadS
 * @returns {{ reason: 'no-first-byte' | 'slow-fragment', waitedMs?: number, rateBps?: number, remainingMs?: number } | null}
 */
export function stuckVerdict(req, now, requiredBps, bufferAheadS) {
  if (!req || !(req.total >= STUCK_MIN_FRAGMENT_BYTES) || !(requiredBps > 0)) {
    return null
  }
  const miss = req.cache === 'miss'
  const bufferMs = Math.max(0, bufferAheadS || 0) * 1000
  if (!req.firstByteAt) {
    const waited = now - req.startedAt
    if (
      waited >= (miss ? MISS_NO_FIRST_BYTE_MS : STUCK_NO_FIRST_BYTE_MS) &&
      bufferAheadS < STUCK_URGENT_BUFFER_S
    ) {
      return { reason: 'no-first-byte', waitedMs: waited }
    }
    return null
  }
  const transferMs = now - req.firstByteAt
  if (
    transferMs < (miss ? MISS_MIN_TRANSFER_MS : STUCK_MIN_TRANSFER_MS) &&
    req.loaded < (miss ? MISS_MIN_FRAGMENT_BYTES : STUCK_MIN_FRAGMENT_BYTES)
  ) {
    return null
  }
  const rate = req.rateBps > 0
    ? req.rateBps
    : (transferMs > 0 ? (8000 * req.loaded) / transferMs : 0)
  const remainingMs = rate > 0 ? ((req.total - req.loaded) * 8000) / rate : Infinity
  if (
    rate < STUCK_RATE_FACTOR * requiredBps &&
    remainingMs > STUCK_MIN_REMAINING_MS &&
    remainingMs > bufferMs - STUCK_MARGIN_MS
  ) {
    return { reason: 'slow-fragment', rateBps: rate, remainingMs }
  }
  return null
}

/**
 * Evaluate whether evidence warrants launching a challenger race right now.
 * @param {{
 *   now?: number,
 *   requiredBps?: number,
 *   bufferAheadS?: number,
 *   inflight?: Array<any>,
 *   estimateBps?: number | null,
 *   measuredBytes?: number,
 *   measuredMs?: number,
 *   recentErrors?: number,
 * }} input
 * @returns {{ trigger: 'errors' | 'stuck' | 'shortfall', req?: any } | null}
 */
export function evaluate(input) {
  const i = input || {}
  if (i.recentErrors >= ERROR_LIMIT) {
    return { trigger: 'errors' }
  }
  if (!(i.requiredBps > 0)) {
    return null
  }
  const inflight = i.inflight || []
  for (const req of inflight) {
    if (stuckVerdict(req, i.now || Date.now(), i.requiredBps, i.bufferAheadS ?? 0)) {
      return { trigger: 'stuck', req }
    }
  }
  const enough = (i.measuredBytes || 0) >= SHORTFALL_MIN_BYTES || (i.measuredMs || 0) >= SHORTFALL_MIN_MS
  if (
    enough &&
    i.estimateBps != null &&
    i.estimateBps < SHORTFALL_RATE_FACTOR * i.requiredBps &&
    (i.bufferAheadS ?? 0) < SHORTFALL_BUFFER_S
  ) {
    return { trigger: 'shortfall' }
  }
  return null
}

// ---- Beijing time-band & timezone-scoped history ----

/**
 * Map a wall-clock epoch (ms) to a Beijing time band (`night` 00-08, `day` 08-18, `peak` 18-24).
 * @param {number} epochMs
 * @returns {'night' | 'day' | 'peak' | null}
 */
export function beijingBand(epochMs) {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs)) {
    return null
  }
  const hour = ((Math.floor(epochMs / 3600000) + BEIJING_UTC_OFFSET_H) % 24 + 24) % 24
  if (hour >= 18) { return 'peak' }
  if (hour >= 8) { return 'day' }
  return 'night'
}

/**
 * @returns {string}
 */
export function getTimezoneKey() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/**
 * Compute blended historical score (Mbps) for a host in a Beijing time band.
 * @param {{ hosts?: Record<string, any> } | null | undefined} history
 * @param {string} host
 * @param {'night' | 'day' | 'peak' | null} [band]
 * @returns {number | null}
 */
export function historyScore(history, host, band = null) {
  const rec = history?.hosts?.[host]
  const all = rec && rec.n > 0 ? rec.mbps : null
  const b = band && rec?.bands?.[band]
  if (!b || !(b.n > 0)) {
    return all
  }
  if (all == null) {
    return b.mbps
  }
  return (b.mbps * b.n + all * BAND_PRIOR) / (b.n + BAND_PRIOR)
}

/**
 * Whether `host` recorded a failure within the 1-hour penalty window.
 * @param {{ hosts?: Record<string, any> } | null | undefined} history
 * @param {string} host
 * @param {number} now
 * @returns {boolean}
 */
export function recentlyFailed(history, host, now) {
  const rec = history?.hosts?.[host]
  return Boolean(rec && rec.lastFailAt && now - rec.lastFailAt < RECENT_FAILURE_MS)
}

function decayedAverage(rec, mbps, now, halfLifeMs) {
  const age = Math.max(0, now - (rec.at || now))
  const nEff = rec.n * Math.pow(0.5, age / halfLifeMs)
  rec.mbps = (rec.mbps * nEff + mbps) / (nEff + 1)
  rec.n = nEff + 1
  rec.at = now
  return rec
}

/**
 * Record a measured throughput sample (Mbps) into the decaying all-hours + Beijing-band history.
 * @param {object} history
 * @param {string} host
 * @param {number} mbps
 * @param {number} [now]
 * @returns {{ hosts: Record<string, any> }}
 */
export function recordSample(history, host, mbps, now = Date.now()) {
  const h = history && typeof history === 'object' ? history : {}
  h.hosts = h.hosts && typeof h.hosts === 'object' ? h.hosts : {}
  if (!host || !(mbps > 0) || !Number.isFinite(mbps)) { return h }

  const rec = decayedAverage(
    h.hosts[host] || { mbps: 0, n: 0, at: now },
    mbps,
    now,
    HISTORY_HALF_LIFE_MS
  )
  const band = beijingBand(now)
  if (band) {
    rec.bands = rec.bands && typeof rec.bands === 'object' ? rec.bands : {}
    rec.bands[band] = decayedAverage(
      rec.bands[band] || { mbps: 0, n: 0, at: now },
      mbps,
      now,
      BAND_HALF_LIFE_MS
    )
  }
  h.hosts[host] = rec
  return h
}

/**
 * Record a host failure timestamp (applies 1-hour challenger penalty).
 * @param {object} history
 * @param {string} host
 * @param {number} [now]
 * @returns {{ hosts: Record<string, any> }}
 */
export function recordFailure(history, host, now = Date.now()) {
  const h = history && typeof history === 'object' ? history : {}
  h.hosts = h.hosts && typeof h.hosts === 'object' ? h.hosts : {}
  if (!host) { return h }
  const rec = h.hosts[host] || { mbps: 0, n: 0, at: now }
  rec.lastFailAt = now
  h.hosts[host] = rec
  return h
}

function readAllTimezoneHistory() {
  try {
    if (typeof globalThis.localStorage === 'undefined') { return {} }
    const raw = globalThis.localStorage.getItem(HISTORY_STORAGE_KEY)
    if (!raw) { return {} }
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Load learned host history for the current (or given) timezone from `localStorage`.
 * @param {string} [tzKey]
 * @returns {{ hosts: Record<string, any> }}
 */
export function loadHostHistory(tzKey = getTimezoneKey()) {
  const all = readAllTimezoneHistory()
  const entry = all[tzKey]
  if (entry && typeof entry === 'object' && entry.hosts && typeof entry.hosts === 'object') {
    return entry
  }
  return { hosts: {} }
}

/**
 * Save learned host history for the current (or given) timezone to `localStorage`.
 * @param {{ hosts: Record<string, any> }} history
 * @param {string} [tzKey]
 */
export function saveHostHistory(history, tzKey = getTimezoneKey()) {
  try {
    if (typeof globalThis.localStorage === 'undefined') { return }
    const all = readAllTimezoneHistory()
    all[tzKey] = {
      hosts: history?.hosts && typeof history.hosts === 'object' ? history.hosts : {},
      updatedAt: Date.now(),
    }
    globalThis.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Ignore storage errors
  }
}

/**
 * Clear all learned host history across timezones.
 */
export function clearLearnedHistory() {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.removeItem(HISTORY_STORAGE_KEY)
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Return the learned host list for the current timezone sorted by current Beijing-band score.
 * @param {number} [now]
 * @param {string} [tzKey]
 * @returns {Array<{
 *   host: string,
 *   mbps: number,
 *   bandMbps: number | null,
 *   band: 'night' | 'day' | 'peak' | null,
 *   samples: number,
 *   updatedAt: number,
 *   recentlyFailed: boolean,
 *   region: 'overseas' | 'mainland' | null,
 *   vendor: string | null,
 *   id: string,
 * }>}
 */
export function getLearnedHosts(now = Date.now(), tzKey = getTimezoneKey()) {
  const history = loadHostHistory(tzKey)
  const band = beijingBand(now)
  const hosts = history.hosts || {}
  const rows = []

  for (const [host, rec] of Object.entries(hosts)) {
    if (!rec || typeof rec !== 'object') { continue }
    const info = describeCdnHost(host)
    const bandRec = band ? rec.bands?.[band] : null
    rows.push({
      host,
      mbps: Number.isFinite(rec.mbps) ? Math.round(rec.mbps * 100) / 100 : 0,
      bandMbps: bandRec && bandRec.n > 0 ? Math.round(bandRec.mbps * 100) / 100 : null,
      band,
      samples: Math.round((Number(rec.n) || 0) * 10) / 10,
      updatedAt: Number(rec.at) || 0,
      recentlyFailed: recentlyFailed(history, host, now),
      region: info.region,
      vendor: info.vendor,
      id: info.id,
    })
  }

  rows.sort((a, b) => {
    if (a.recentlyFailed !== b.recentlyFailed) {
      return a.recentlyFailed ? 1 : -1
    }
    const scoreA = a.bandMbps ?? a.mbps
    const scoreB = b.bandMbps ?? b.mbps
    return scoreB - scoreA
  })

  return rows
}

/**
 * Build a shareable, token-free & IP-free diagnostic snapshot.
 * @param {Record<string, any> | null} [sessionSnapshot]
 * @returns {Record<string, any>}
 */
export function getSanitizedDiagnostics(sessionSnapshot = null) {
  const now = Date.now()
  const tz = getTimezoneKey()
  const catalog = getCdnCatalog()
  const learned = getLearnedHosts(now, tz).map(row => ({
    host: sanitizeUrlForDiagnostics(row.host) || row.host,
    mbps: row.mbps,
    bandMbps: row.bandMbps,
    band: row.band,
    samples: row.samples,
    recentlyFailed: row.recentlyFailed,
    region: row.region,
    vendor: row.vendor,
  }))

  const base = {
    generatedAt: new Date(now).toISOString(),
    timezone: tz,
    beijingBand: beijingBand(now),
    catalogVersion: catalog.version,
    catalogOverride: catalog.isOverride,
    learnedHosts: learned,
  }

  if (!sessionSnapshot || typeof sessionSnapshot !== 'object') {
    return base
  }

  return {
    ...base,
    mode: sessionSnapshot.mode || 'auto',
    activeHost: sanitizeUrlForDiagnostics(sessionSnapshot.activeHost) || null,
    cacheStatus: sessionSnapshot.cacheStatus || null,
    currentMbps: sessionSnapshot.currentMbps ?? 0,
    requiredMbps: sessionSnapshot.requiredBps
      ? Math.round((sessionSnapshot.requiredBps / 1e6) * 100) / 100
      : 0,
    issuedHosts: (sessionSnapshot.issuedHosts || []).map(h => sanitizeUrlForDiagnostics(h)).filter(Boolean),
    candidateHosts: (sessionSnapshot.candidateHosts || []).map(h => sanitizeUrlForDiagnostics(h)).filter(Boolean),
    rangeBugHosts: (sessionSnapshot.rangeBugHosts || []).map(h => sanitizeUrlForDiagnostics(h)).filter(Boolean),
    switches: (sessionSnapshot.switches || []).map(sw => ({
      at: sw.at,
      from: sanitizeUrlForDiagnostics(sw.from) || sw.from,
      to: sanitizeUrlForDiagnostics(sw.to) || sw.to,
      trigger: sw.trigger,
      winnerMbps: sw.winnerMbps,
      currentMbps: sw.currentMbps,
    })),
  }
}

// ---- Challenger selection & race verdicts ----

/**
 * Select up to 2 challenger hosts to race against `current`.
 * Always prioritizes an unmeasured Bilibili-issued backup first, then orders by Beijing-band history.
 * @param {{
 *   candidates?: string[],
 *   current?: string | null,
 *   issued?: string[],
 *   measured?: Record<string, boolean>,
 *   failed?: Record<string, number>,
 *   lost?: Record<string, number>,
 *   rangeBugCooldowns?: Map<string, number> | Record<string, number>,
 *   history?: { hosts?: Record<string, any> },
 *   preferOverseas?: boolean,
 *   now?: number,
 *   random?: () => number,
 * }} input
 * @returns {string[]}
 */
export function pickChallengers(input) {
  const i = input || {}
  const now = i.now ?? Date.now()
  const rand = typeof i.random === 'function' ? i.random : Math.random
  const failed = i.failed || {}
  const lost = i.lost || {}
  const measured = i.measured || {}

  const isRangeCooled = (h) => {
    if (!i.rangeBugCooldowns) { return false }
    const until = i.rangeBugCooldowns instanceof Map
      ? i.rangeBugCooldowns.get(h)
      : i.rangeBugCooldowns[h]
    return Boolean(until && until > now)
  }

  const pool = (i.candidates || []).filter(h => (
    h &&
    h !== i.current &&
    !(failed[h] >= ERROR_LIMIT) &&
    !(lost[h] && now - lost[h] < LOST_RACE_REST_MS) &&
    !isRangeCooled(h)
  ))

  if (pool.length === 0) { return [] }

  const band = beijingBand(now)
  const failedLately = h => (recentlyFailed(i.history, h, now) ? 1 : 0)
  const known = pool
    .filter(h => !failedLately(h))
    .map(h => historyScore(i.history, h, band))
    .filter(s => s != null)
    .sort((a, b) => a - b)

  const typical = known.length > 0
    ? known[Math.floor((known.length - 1) / 2)]
    : UNKNOWN_HOST_MBPS

  const score = (h) => {
    const s = historyScore(i.history, h, band)
    return s == null ? typical : s
  }

  // Tie-breaker when no history exists: respects `preferOverseas` (default upstream: mainland=0, overseas=1)
  const regionTieRank = (h) => {
    const isOverseas = describeCdnHost(h).region === 'overseas'
    if (i.preferOverseas === true) {
      return isOverseas ? 0 : 1
    }
    return isOverseas ? 1 : 0
  }

  const ordered = pool.slice().sort((a, b) => (
    (failedLately(a) - failedLately(b)) ||
    (score(b) - score(a)) ||
    (regionTieRank(a) - regionTieRank(b))
  ))

  const picks = []
  for (const h of (i.issued || [])) {
    if (picks.length < 1 && pool.includes(h) && !measured[h]) {
      picks.push(h)
    }
  }
  for (const h of ordered) {
    if (picks.length < 2 && !picks.includes(h)) {
      picks.push(h)
    }
  }
  if (picks.length === 2 && rand() < EXPLORE_RATE) {
    const rest = pool.filter(h => !picks.includes(h))
    if (rest.length > 0) {
      picks[1] = rest[Math.floor(rand() * rest.length) % rest.length]
    }
  }
  return picks
}

/**
 * Evaluate race results (`[{ host, ok, ms, bytes }]`) against current rate with `1.5x SWITCH_GAIN`.
 * @param {Array<{ host: string, ok: boolean, ms: number, bytes?: number }>} results
 * @param {number} currentRateBps
 * @param {number} [raceBytes]
 * @returns {{ winner: string | null, runnerUp: string | null, switchTo: string | null }}
 */
export function raceVerdict(results, currentRateBps, raceBytes = RACE_BYTES) {
  const done = (results || [])
    .filter(r => r && r.ok && r.ms > 0)
    .sort((a, b) => a.ms - b.ms)
  const bytes = raceBytes || RACE_BYTES
  const currentMs = currentRateBps > 0 ? (bytes * 8000) / currentRateBps : Infinity
  if (done.length === 0) {
    return { winner: null, runnerUp: null, switchTo: null }
  }
  const winner = done[0]
  const better = winner.ms * SWITCH_GAIN <= currentMs
  return {
    winner: winner.host,
    runnerUp: done[1] ? done[1].host : null,
    switchTo: better ? winner.host : null,
  }
}

/**
 * Stuck-fragment race verdict: distinguishes single-fragment detour (`retryOn`) vs full-video switch (`switchTo`).
 * @param {Array<{ host: string, ok: boolean, ms: number, bytes?: number }>} results
 * @param {number} stuckRateBps
 * @param {number} sustainedBps
 * @param {number} recentErrors
 * @param {number} [raceBytes]
 */
export function stuckRaceVerdict(results, stuckRateBps, sustainedBps, recentErrors, raceBytes = RACE_BYTES) {
  const fragment = raceVerdict(results, stuckRateBps, raceBytes)
  const hostRateBps = recentErrors > 0
    ? (stuckRateBps || 0)
    : Math.max(stuckRateBps || 0, sustainedBps || 0)
  const video = raceVerdict(results, hostRateBps, raceBytes)
  return {
    ...video,
    hostRateBps,
    retryOn: !video.switchTo && fragment.switchTo ? fragment.switchTo : null,
  }
}

/**
 * Exponential cooldown duration (ms): `10 -> 20 -> 40 -> 80s` for switches; `15 -> 30 -> 60 -> 120s` for no-switch.
 * @param {'switch' | 'no-switch'} kind
 * @param {number} switches
 * @param {number} [previousMs]
 * @returns {number}
 */
export function nextCooldown(kind, switches, previousMs = 0) {
  if (kind === 'switch') {
    return SWITCH_BACKOFF_MS * Math.pow(2, Math.max(0, switches - 1))
  }
  return Math.min(MAX_COOLDOWN_MS, previousMs ? previousMs * 2 : NO_SWITCH_COOLDOWN_MS)
}

// ---- Active 768 KiB / 4s Range Race WITH STRICT `status === 206` Guard ----

/**
 * Probe a single candidate host with a bounded `Range` request (`768 KiB`, `4s` timeout).
 * STRICT `status === 206` guard: immediately aborts full-file `200 OK` responses (e.g. Akamai Range bug)
 * at header arrival without downloading the body, returning `{ ok: false, rangeBug: true, status: 200 }`.
 *
 * @param {{
 *   host: string,
 *   url: string,
 *   rangeStart?: number,
 *   raceBytes?: number,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} params
 * @returns {Promise<{
 *   host: string,
 *   ok: boolean,
 *   status: number,
 *   rangeBug: boolean,
 *   ms: number,
 *   bytes: number,
 *   mbps: number,
 *   cache: 'hit' | 'miss' | null,
 *   error?: string,
 * }>}
 */
export async function probeHostRange({
  host,
  url,
  rangeStart = 0,
  raceBytes = RACE_BYTES,
  timeoutMs = RACE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  signal,
}) {
  const startMs = Date.now()
  if (!url || typeof fetchImpl !== 'function') {
    return {
      host: host || hostOf(url),
      ok: false,
      status: 0,
      rangeBug: false,
      ms: 0,
      bytes: 0,
      mbps: 0,
      cache: null,
      error: 'No URL or fetch implementation',
    }
  }

  const controller = new AbortController()
  const onExternalAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) {
      return {
        host: host || hostOf(url),
        ok: false,
        status: 0,
        rangeBug: false,
        ms: 0,
        bytes: 0,
        mbps: 0,
        cache: null,
        error: 'Aborted',
      }
    }
    signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  const rangeEnd = Math.max(0, Math.floor(rangeStart)) + Math.max(1, Math.floor(raceBytes)) - 1
  let response = null

  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Range: `bytes=${Math.max(0, Math.floor(rangeStart))}-${rangeEnd}`,
      },
      signal: controller.signal,
    })

    const cache = cacheVerdict(response.headers)

    // CRITICAL Akamai Range bug guard: reject non-206 IMMEDIATELY at header arrival!
    if (response.status !== 206) {
      const rangeBug = response.status === 200
      try {
        await response.body?.cancel?.()
      } catch {
        // Ignore cancellation errors
      }
      controller.abort()
      return {
        host: host || hostOf(url),
        ok: false,
        status: response.status,
        rangeBug,
        ms: Math.max(1, Date.now() - startMs),
        bytes: 0,
        mbps: 0,
        cache,
        error: rangeBug ? 'HTTP 200 full-file response to Range request' : `HTTP ${response.status}`,
      }
    }

    let bytes = 0
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader()
      try {
        while (bytes < raceBytes) {
          const { done, value } = await reader.read()
          if (done) { break }
          if (value) {
            bytes += value.byteLength || value.length || 0
          }
        }
      } finally {
        if (bytes >= raceBytes) {
          try {
            await reader.cancel()
          } catch {
            // Ignore reader cancel errors
          }
        }
      }
    } else if (typeof response.arrayBuffer === 'function') {
      const buf = await response.arrayBuffer()
      bytes = buf.byteLength
    }

    const ms = Math.max(1, Date.now() - startMs)
    const mbps = bytes > 0 ? ((bytes * 8) / 1e6) / (ms / 1000) : 0
    return {
      host: host || hostOf(url),
      ok: bytes > 0,
      status: 206,
      rangeBug: false,
      ms,
      bytes,
      mbps,
      cache,
    }
  } catch (err) {
    try {
      await response?.body?.cancel?.()
    } catch {
      // Ignore cleanup errors
    }
    return {
      host: host || hostOf(url),
      ok: false,
      status: response?.status || 0,
      rangeBug: false,
      ms: Math.max(1, Date.now() - startMs),
      bytes: 0,
      mbps: 0,
      cache: null,
      error: err?.message || String(err),
    }
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', onExternalAbort)
  }
}

/**
 * Race up to 2 challengers concurrently using bounded `768 KiB` / `4s` Range probes with strict `206` enforcement.
 * @param {{
 *   challengers: string[],
 *   urlForHost: (host: string) => string | null,
 *   rangeStart?: number,
 *   raceBytes?: number,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 * }} params
 * @returns {Promise<Array<Awaited<ReturnType<typeof probeHostRange>>>>}
 */
export async function runChallengerRace({
  challengers,
  urlForHost,
  rangeStart = 0,
  raceBytes = RACE_BYTES,
  timeoutMs = RACE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  signal,
}) {
  const active = (challengers || []).slice(0, 2)
  if (active.length === 0) { return [] }

  const promises = active.map((host) => {
    const url = typeof urlForHost === 'function' ? urlForHost(host) : null
    return probeHostRange({
      host,
      url: url || '',
      rangeStart,
      raceBytes,
      timeoutMs,
      fetchImpl,
      signal,
    })
  })

  const settled = await Promise.allSettled(promises)
  return settled.map((entry, idx) => {
    if (entry.status === 'fulfilled') { return entry.value }
    return {
      host: active[idx],
      ok: false,
      status: 0,
      rangeBug: false,
      ms: 0,
      bytes: 0,
      mbps: 0,
      cache: null,
      error: entry.reason?.message || String(entry.reason),
    }
  })
}

/**
 * On-demand manual probe ("Test other servers" UI button).
 * Tests candidate mirrors in concurrency-2 batches (strict `status === 206` guard), updates
 * learned history in `localStorage`, and returns ranked results plus the fastest server.
 *
 * @param {{
 *   candidates: string[],
 *   currentHost?: string | null,
 *   urlForHost: (host: string) => string | null,
 *   rangeStart?: number,
 *   raceBytes?: number,
 *   timeoutMs?: number,
 *   maxProbes?: number,
 *   fetchImpl?: typeof fetch,
 *   signal?: AbortSignal,
 *   now?: number,
 * }} params
 * @returns {Promise<{
 *   testedAt: number,
 *   results: Array<Awaited<ReturnType<typeof probeHostRange>>>,
 *   fastestHost: string | null,
 *   recommendedHost: string | null,
 * }>}
 */
export async function manualTestOtherServers({
  candidates,
  currentHost = null,
  urlForHost,
  rangeStart = 0,
  raceBytes = RACE_BYTES,
  timeoutMs = RACE_TIMEOUT_MS,
  maxProbes = 6,
  fetchImpl = globalThis.fetch,
  signal,
  now = Date.now(),
}) {
  const targets = (candidates || [])
    .filter(h => h && h !== currentHost)
    .slice(0, Math.max(1, maxProbes))

  const results = []
  for (let i = 0; i < targets.length; i += 2) {
    if (signal?.aborted) { break }
    const batch = targets.slice(i, i + 2)
    const batchResults = await runChallengerRace({
      challengers: batch,
      urlForHost,
      rangeStart,
      raceBytes,
      timeoutMs,
      fetchImpl,
      signal,
    })
    results.push(...batchResults)
  }

  const tzKey = getTimezoneKey()
  const history = loadHostHistory(tzKey)
  for (const r of results) {
    if (r.ok && r.mbps > 0) {
      recordSample(history, r.host, r.mbps, now)
    } else if (r.host && r.error !== 'Aborted') {
      recordFailure(history, r.host, now)
    }
  }
  saveHostHistory(history, tzKey)

  results.sort((a, b) => {
    if (a.ok !== b.ok) { return a.ok ? -1 : 1 }
    if (a.ok && b.ok) { return b.mbps - a.mbps }
    return a.ms - b.ms
  })

  const fastest = results.find(r => r.ok && r.mbps > 0) || null
  return {
    testedAt: now,
    results,
    fastestHost: fastest ? fastest.host : null,
    recommendedHost: fastest ? fastest.host : null,
  }
}

export { describeCdnHost as describeHost }
