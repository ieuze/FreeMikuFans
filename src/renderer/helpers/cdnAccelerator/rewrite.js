/**
 * Bilibili CDN Host Classification, PCDN/MCDN Detection & Safe URL Rewriting.
 *
 * Faithful MIT port of `realzza/bilibili-accelerator` v0.5.1+ (`src/core/rewrite.js`)
 * adapted for FreeMikuFans's native Shaka Player 5 pipeline (zero `fetch`/`XHR` monkey-patching).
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

import {
  cleanHost,
  describeCdnHost,
  getCdnCatalog,
  isValidHostname,
} from './catalog.js'

const MEDIA_PATH_RE = /\.(?:m4s|mp4|flv|m3u8)(?:$|[?#])/i
const IP_V4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/
const XY_MCDN_RE = /^xy(?:\d+x){3}\d+xy\.mcdn\.bilivideo\.(?:cn|com|net)$/i
const XY_LEGACY_PCDN_RE = /^xy[^.]*\.bilivideo\./i
const MCDN_HOST_RE = /\.mcdn\.bilivideo\.(?:cn|com|net)$/i
const UPOS_HOST_RE = /^upos-[a-z\d-]+\.bilivideo\.com$/i
const MCDN_QUERY_RE = /(?:^|[?&])os=mcdn(?:&|$)/i
// Matches any URI scheme (`data:`, `blob:`, `app:`, `file:`, etc.) while allowing `host:port`.
const NON_HTTP_SCHEME_RE = /^[a-z][a-z\d+.-]*:(?!\d+(?:[/?#]|$))/i

/**
 * Parse a URL string safely (accepting protocol-relative `//host/path`).
 * @param {string | URL | null | undefined} value
 * @returns {URL | null}
 */
function toUrl(value) {
  if (!value) { return null }
  if (value instanceof URL) {
    return (value.protocol === 'http:' || value.protocol === 'https:') ? value : null
  }
  if (typeof value !== 'string') { return null }
  const trimmed = value.trim()
  if (!trimmed) { return null }
  try {
    const url = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null
    }
    return url
  } catch {
    return null
  }
}

/**
 * Extract lowercase hostname (without port) from either a URL string, URL object, or bare host.
 * Rejects non-HTTP(S) URI schemes such as `data:`, `blob:`, `app:`, etc.
 * @param {string | URL | null | undefined} hostOrUrl
 * @returns {string}
 */
function extractHostname(hostOrUrl) {
  if (!hostOrUrl) { return '' }
  if (hostOrUrl instanceof URL) {
    return (hostOrUrl.protocol === 'http:' || hostOrUrl.protocol === 'https:')
      ? hostOrUrl.hostname.toLowerCase()
      : ''
  }
  const str = String(hostOrUrl).trim()
  if (!str) { return '' }
  if (str.includes('://') || str.startsWith('//')) {
    const parsed = toUrl(str)
    return parsed ? parsed.hostname.toLowerCase() : ''
  }
  if (NON_HTTP_SCHEME_RE.test(str)) { return '' }
  const candidate = str.split('/')[0].split(':')[0].toLowerCase()
  return (isValidHostname(candidate) || IP_V4_RE.test(candidate)) ? candidate : ''
}

/**
 * Return bare `host[:port]` from an HTTP(S) URL or valid bare hostname/IPv4 (stripping query tokens/paths),
 * or `''` on failure / non-HTTP(S) URI schemes (`data:`, `blob:`, etc.).
 * @param {string | URL | null | undefined} value
 * @returns {string}
 */
export function hostOf(value) {
  const url = toUrl(value)
  if (url) { return url.host.toLowerCase() }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || NON_HTTP_SCHEME_RE.test(trimmed)) { return '' }
    const cleaned = cleanHost(trimmed)
    if (!cleaned) { return '' }
    const bare = cleaned.split(':')[0]
    if (!isValidHostname(bare) && !isBareIpv4(bare)) { return '' }
    return cleaned
  }
  return ''
}

/**
 * Detect whether a host or URL targets a bare IPv4 literal (e.g. `114.230.12.34`).
 * @param {string | URL | null | undefined} hostOrUrl
 * @returns {boolean}
 */
export function isBareIpv4(hostOrUrl) {
  const host = extractHostname(hostOrUrl)
  if (!IP_V4_RE.test(host)) { return false }
  const parts = host.split('.')
  return parts.every(part => Number(part) >= 0 && Number(part) <= 255)
}

/**
 * Detect whether a URL uses a non-default HTTP/HTTPS port (not `""`, `"80"`, or `"443"`),
 * a strong behavioral tell for residential PCDN nodes.
 * @param {string | URL | null | undefined} urlOrStr
 * @returns {boolean}
 */
export function isNonDefaultPort(urlOrStr) {
  const url = toUrl(urlOrStr)
  if (url) {
    return url.port !== '' && url.port !== '80' && url.port !== '443'
  }
  if (typeof urlOrStr === 'string') {
    const trimmed = urlOrStr.trim().split('/')[0]
    const match = /:(\d+)$/.exec(trimmed)
    if (match) {
      return match[1] !== '80' && match[1] !== '443'
    }
  }
  return false
}

/**
 * Detect whether a host or URL is a `*.mcdn.bilivideo.{cn,com,net}` MCDN host.
 * @param {string | URL | null | undefined} hostOrUrl
 * @returns {boolean}
 */
export function isMcdnHost(hostOrUrl) {
  const host = extractHostname(hostOrUrl)
  if (MCDN_HOST_RE.test(host)) { return true }
  const url = toUrl(hostOrUrl)
  if (url && (url.searchParams.get('os') === 'mcdn' || MCDN_QUERY_RE.test(url.search))) {
    return true
  }
  return false
}

/**
 * Detect Bilibili 302 P2P redirector hosts (`upos-sz-302ppio`, `upos-sz-302kodo`, etc.).
 * @param {string | URL | null | undefined} hostOrUrl
 * @returns {boolean}
 */
export function isRedirector302(hostOrUrl) {
  const host = extractHostname(hostOrUrl)
  if (!host.startsWith('upos-')) { return false }
  const firstLabel = host.split('.')[0]
  return firstLabel.includes('302')
}

/**
 * Detect whether a host or URL belongs to a known or behavioral P2P/PCDN family:
 * - Bare IPv4 literals
 * - Non-default ports (when `portHeuristic` is enabled)
 * - `.szbdyd.com`, `.mountaintoys.cn`, `.nexusedgeio.com`, `.ahdohpiechei.com`
 * - `upos-sz-mirror14b.bilivideo.com`
 * - `upos-*302*` redirectors
 * - `xy*x*x*x*xy.mcdn.bilivideo.*`, `xy*.bilivideo.*`, `*pcdn*`, or `?os=mcdn`
 * @param {string | URL | null | undefined} hostOrUrl
 * @param {{ portHeuristic?: boolean }} [options]
 * @returns {boolean}
 */
export function isPcdnHost(hostOrUrl, { portHeuristic = true } = {}) {
  const host = extractHostname(hostOrUrl)
  if (!host) { return false }

  if (isBareIpv4(host)) { return true }
  if (XY_MCDN_RE.test(host) || XY_LEGACY_PCDN_RE.test(host)) { return true }
  if (host.includes('pcdn')) { return true }
  if (isRedirector302(host)) { return true }

  const catalog = getCdnCatalog()
  if (catalog.p2pHosts.includes(host)) { return true }
  for (const suffix of catalog.p2pSuffixes) {
    if (host.endsWith(suffix) || host === suffix.slice(1)) {
      return true
    }
  }

  const url = toUrl(hostOrUrl)
  if (url) {
    if (portHeuristic && isNonDefaultPort(url)) { return true }
    if (url.searchParams.get('os') === 'mcdn' || MCDN_QUERY_RE.test(url.search)) { return true }
  } else if (portHeuristic && isNonDefaultPort(hostOrUrl)) {
    return true
  }

  return false
}

/**
 * Detect Bilibili live-stream URLs (`/live-bvc/`) which must NEVER be rewritten onto VOD UPOS mirrors.
 * @param {string | URL | null | undefined} urlOrStr
 * @returns {boolean}
 */
export function isLiveStreamUrl(urlOrStr) {
  const url = toUrl(urlOrStr)
  if (url) {
    return url.pathname.includes('/live-bvc/')
  }
  return typeof urlOrStr === 'string' && urlOrStr.includes('/live-bvc/')
}

/**
 * Whether a host belongs to Bilibili's standard CDN domains.
 * @param {string | URL | null | undefined} hostOrUrl
 * @returns {boolean}
 */
export function isBiliCdnHost(hostOrUrl) {
  const host = extractHostname(hostOrUrl)
  return (
    host.endsWith('.bilivideo.com') ||
    host.endsWith('.bilivideo.cn') ||
    host.endsWith('.bilivideo.net') ||
    host.endsWith('.akamaized.net')
  )
}

/**
 * Whether a host is an issued-only Akamai CDN mirror.
 * @param {string | URL | null | undefined} hostOrUrl
 * @returns {boolean}
 */
export function isAkamaiHost(hostOrUrl) {
  return extractHostname(hostOrUrl).endsWith('.akamaized.net')
}

/**
 * Whether a host is a clean, host-swap-safe UPOS mirror (`upos-*.bilivideo.com`, excluding PCDN/302/mirror14b).
 * @param {string | URL | null | undefined} hostOrUrl
 * @returns {boolean}
 */
export function isUposHost(hostOrUrl) {
  const host = extractHostname(hostOrUrl)
  return UPOS_HOST_RE.test(host) && !isPcdnHost(host, { portHeuristic: false })
}

/**
 * Replace the host (and force `https:`, clearing non-default ports unless explicit) on a URL.
 * @param {string | URL} urlOrStr
 * @param {string} targetHost
 * @returns {string}
 */
export function replaceHost(urlOrStr, targetHost) {
  const url = toUrl(urlOrStr)
  const cleaned = cleanHost(targetHost)
  if (!url || !cleaned) { return String(urlOrStr || '') }
  const next = new URL(url.toString())
  next.protocol = 'https:'
  next.host = cleaned
  if (!cleaned.includes(':')) {
    next.port = ''
  }
  return next.toString()
}

/**
 * Unwrap a `*.szbdyd.com` scheduler URL using its `xy_usource` query parameter.
 * Returns the unwrapped HTTPS URL string if valid, or `null` if not a `szbdyd` URL with a valid upstream source.
 * @param {string | URL | null | undefined} urlOrStr
 * @returns {string | null}
 */
export function unwrapSzbdydUrl(urlOrStr) {
  const url = toUrl(urlOrStr)
  if (!url) { return null }
  const host = url.hostname.toLowerCase()
  if (host !== 'szbdyd.com' && !host.endsWith('.szbdyd.com')) {
    return null
  }
  const rawSource = cleanHost(url.searchParams.get('xy_usource') || '')
  if (!rawSource || !isValidHostname(rawSource)) {
    return null
  }
  if (rawSource === 'szbdyd.com' || rawSource.endsWith('.szbdyd.com')) {
    return null
  }
  return replaceHost(url, rawSource)
}

/**
 * Wrap an MCDN URL through Bilibili's MCDN HTTPS proxy (`https://proxy-tf-all-ws.bilivideo.com/?url=...`).
 * @param {string | URL} urlOrStr
 * @param {string} [proxyHost]
 * @returns {string}
 */
export function buildMcdnProxyUrl(urlOrStr, proxyHost) {
  const catalog = getCdnCatalog()
  const host = cleanHost(proxyHost) || catalog.proxyHost
  const next = new URL(`https://${host}/`)
  next.searchParams.set('url', String(urlOrStr))
  return next.toString()
}

/**
 * Classify a CDN host or full stream URL into structured signals.
 * @param {string | URL | null | undefined} urlOrHost
 * @param {{ portHeuristic?: boolean, rewriteAkamai?: boolean }} [options]
 * @returns {{
 *   host: string,
 *   port: string,
 *   kind: 'live' | 'scheduler' | 'mcdn' | 'pcdn' | 'akamai' | 'upos' | 'proxy' | 'unknown',
 *   isPcdn: boolean,
 *   isMcdn: boolean,
 *   isAkamai: boolean,
 *   isUpos: boolean,
 *   isRedirector302: boolean,
 *   isBareIpv4: boolean,
 *   isNonDefaultPort: boolean,
 *   isLive: boolean,
 *   isSlow: boolean,
 *   schedulerSource: string | null,
 *   region: 'overseas' | 'mainland' | null,
 *   vendor: string | null,
 *   id: string,
 * }}
 */
export function classifyCdnHost(urlOrHost, { portHeuristic = true, rewriteAkamai = false } = {}) {
  const url = toUrl(urlOrHost)
  const hostname = extractHostname(url || urlOrHost)
  const catalog = getCdnCatalog()
  const live = isLiveStreamUrl(url || urlOrHost)

  let schedulerSource = null
  if (url && (hostname === 'szbdyd.com' || hostname.endsWith('.szbdyd.com'))) {
    const rawSource = cleanHost(url.searchParams.get('xy_usource') || '')
    if (isValidHostname(rawSource) && !rawSource.endsWith('.szbdyd.com')) {
      schedulerSource = rawSource
    }
  }

  const ipv4 = isBareIpv4(hostname)
  const nonDefaultPort = isNonDefaultPort(url || urlOrHost)
  const redirector302 = isRedirector302(hostname)
  const mcdn = MCDN_HOST_RE.test(hostname)
  const akamai = hostname.endsWith('.akamaized.net')
  const pcdn = isPcdnHost(url || urlOrHost, { portHeuristic })
  const upos = isUposHost(hostname)
  const isProxy = hostname === catalog.proxyHost

  let kind = 'unknown'
  if (live) {
    kind = 'live'
  } else if (isProxy) {
    kind = 'proxy'
  } else if (schedulerSource !== null || hostname === 'szbdyd.com' || hostname.endsWith('.szbdyd.com')) {
    kind = 'scheduler'
  } else if (mcdn) {
    kind = 'mcdn'
  } else if (pcdn) {
    kind = 'pcdn'
  } else if (akamai) {
    kind = 'akamai'
  } else if (upos || hostname.endsWith('.bilivideo.com')) {
    kind = 'upos'
  }

  const isSlow = !live && (pcdn || mcdn || (rewriteAkamai && akamai))
  const desc = describeCdnHost(hostname)

  return {
    host: hostname,
    port: url?.port || '',
    kind,
    isPcdn: pcdn,
    isMcdn: mcdn,
    isAkamai: akamai,
    isUpos: upos,
    isRedirector302: redirector302,
    isBareIpv4: ipv4,
    isNonDefaultPort: nonDefaultPort,
    isLive: live,
    isSlow,
    schedulerSource,
    region: desc.region,
    vendor: desc.vendor,
    id: desc.id,
  }
}

function isMediaPathUrl(url) {
  return (
    MEDIA_PATH_RE.test(url.pathname + url.search) ||
    url.pathname.startsWith('/upgcxcode/') ||
    url.pathname.startsWith('/v1/resource/')
  )
}

/**
 * Rewrite a single Bilibili media stream URL according to mode and MCDN proxy strategy.
 * - Live `/live-bvc/` URLs are NEVER rewritten (`reason: 'live-skip'`).
 * - `*.szbdyd.com` URLs with `xy_usource` are unwrapped first (`reason: 'szbdyd-source'`).
 * - MCDN URLs follow `mcdnMode` (`'proxy-all' | 'proxy-v1' | 'replace'`).
 * - In `'auto'` (or `'bad-only'`) mode, clean UPOS & Akamai hosts are left untouched (start-native).
 * - In `'fixed'` mode, UPOS/PCDN/MCDN URLs rewrite onto `customHost || fixedHost`; issued-only Akamai is preserved unless `rewriteAkamai` is true.
 *
 * @param {string} value
 * @param {{
 *   enabled?: boolean,
 *   mode?: 'auto' | 'fixed' | 'off' | 'bad-only' | 'force',
 *   fixedHost?: string,
 *   customHost?: string,
 *   pcdnHost?: string,
 *   mcdnMode?: 'proxy-all' | 'proxy-v1' | 'replace',
 *   mcdnStrategy?: 'proxy-all' | 'proxy-v1' | 'replace',
 *   proxyHost?: string,
 *   portHeuristic?: boolean,
 *   rewriteAkamai?: boolean,
 *   requireMediaPath?: boolean,
 * }} [config]
 * @returns {{ changed: boolean, original: string, url: string, reason: string, targetHost?: string }}
 */
export function rewriteStreamUrl(value, config = {}) {
  const original = String(value || '')
  const enabled = config.enabled !== false
  const mode = config.mode || 'auto'

  if (!enabled || mode === 'off') {
    return { changed: false, original, url: original, reason: 'off' }
  }

  const url = toUrl(original)
  const catalog = getCdnCatalog()
  const proxyHost = cleanHost(config.proxyHost) || catalog.proxyHost

  if (!url || url.hostname.toLowerCase() === proxyHost) {
    return { changed: false, original, url: original, reason: 'ignored' }
  }

  if (config.requireMediaPath && !isMediaPathUrl(url)) {
    return { changed: false, original, url: original, reason: 'ignored' }
  }

  if (isLiveStreamUrl(url)) {
    return { changed: false, original, url: original, reason: 'live-skip' }
  }

  const portHeuristic = config.portHeuristic !== false
  const rewriteAkamai = config.rewriteAkamai === true
  const mcdnMode = config.mcdnMode || config.mcdnStrategy || 'proxy-all'
  const target = cleanHost(config.customHost) ||
    cleanHost(config.fixedHost) ||
    cleanHost(config.pcdnHost) ||
    catalog.defaultPcdnHost

  const verdict = classifyCdnHost(url, { portHeuristic, rewriteAkamai })

  // 1. Unwrap szbdyd scheduler URL via xy_usource
  if (verdict.schedulerSource) {
    const unwrapped = unwrapSzbdydUrl(url)
    if (unwrapped) {
      if ((mode === 'fixed' || mode === 'force') && target && isValidHostname(target) && !target.endsWith('.akamaized.net')) {
        const pinned = replaceHost(unwrapped, target)
        return {
          changed: pinned !== original,
          original,
          url: pinned,
          reason: 'fixed-host',
          targetHost: target,
        }
      }
      return {
        changed: unwrapped !== original,
        original,
        url: unwrapped,
        reason: 'szbdyd-source',
        targetHost: verdict.schedulerSource,
      }
    }
  }

  // 2. MCDN handling (proxy-all | proxy-v1 | replace)
  if (verdict.isMcdn) {
    const shouldProxy = mcdnMode === 'proxy-all' ||
      (mcdnMode === 'proxy-v1' && url.pathname.startsWith('/v1/resource/'))
    if (shouldProxy) {
      const proxied = buildMcdnProxyUrl(url, proxyHost)
      return {
        changed: proxied !== original,
        original,
        url: proxied,
        reason: 'mcdn-proxy',
        targetHost: proxyHost,
      }
    }
    if (target) {
      const replaced = replaceHost(url, target)
      return {
        changed: replaced !== original,
        original,
        url: replaced,
        reason: 'mcdn-host',
        targetHost: target,
      }
    }
  }

  // 3. Fixed / Force mode
  if (mode === 'fixed' || mode === 'force') {
    const canSwap = target && isValidHostname(target) && (
      verdict.isPcdn ||
      verdict.isUpos ||
      (mode === 'force' && isBiliCdnHost(url.hostname)) ||
      (rewriteAkamai && verdict.isAkamai) ||
      (!verdict.isAkamai && isBiliCdnHost(url.hostname))
    )
    if (canSwap) {
      const rewritten = replaceHost(url, target)
      return {
        changed: rewritten !== original,
        original,
        url: rewritten,
        reason: verdict.isPcdn ? 'pcdn-host' : 'fixed-host',
        targetHost: target,
      }
    }
  }

  // 4. Auto / bad-only mode: rewrite ONLY genuinely slow/PCDN hosts
  if (verdict.isSlow && target) {
    const rewritten = replaceHost(url, target)
    return {
      changed: rewritten !== original,
      original,
      url: rewritten,
      reason: verdict.isPcdn ? 'pcdn-host' : 'cdn-host',
      targetHost: target,
    }
  }

  return { changed: false, original, url: original, reason: 'ok' }
}

/**
 * Convert transferred bytes and duration (ms) to megabits per second (Mbps).
 * @param {number} bytes
 * @param {number} durationMs
 * @returns {number}
 */
export function throughputMbps(bytes, durationMs) {
  if (!(bytes > 0) || !(durationMs > 0)) { return 0 }
  return ((bytes * 8) / 1e6) / (durationMs / 1000)
}

/**
 * Merge overlapping `[start, end]` intervals and return total union duration in ms.
 * @param {Array<[number, number]>} intervals
 * @returns {number}
 */
export function unionDurationMs(intervals) {
  if (!Array.isArray(intervals) || intervals.length === 0) { return 0 }
  const sorted = intervals.slice().sort((a, b) => a[0] - b[0])
  let total = 0
  let curStart = sorted[0][0]
  let curEnd = sorted[0][1]
  for (let i = 1; i < sorted.length; i += 1) {
    const [s, e] = sorted[i]
    if (s > curEnd) {
      total += curEnd - curStart
      curStart = s
      curEnd = e
    } else if (e > curEnd) {
      curEnd = e
    }
  }
  total += curEnd - curStart
  return total
}

/**
 * Aggregate active throughput (Mbps) over a trailing window, merging parallel transfer intervals.
 * @param {Array<{ start: number, end: number, bytes: number }>} transfers
 * @param {number} now
 * @param {number} windowMs
 * @returns {number}
 */
export function aggregateThroughput(transfers, now, windowMs) {
  if (!Array.isArray(transfers) || transfers.length === 0 || !(windowMs > 0)) {
    return 0
  }
  const windowStart = now - windowMs
  let bytes = 0
  const intervals = []
  for (const tr of transfers) {
    if (!tr || !(tr.bytes > 0) || !(tr.end > tr.start)) { continue }
    const s = Math.max(tr.start, windowStart)
    const e = Math.min(tr.end, now)
    if (e <= s) { continue }
    bytes += tr.bytes * ((e - s) / (tr.end - tr.start))
    intervals.push([s, e])
  }
  return throughputMbps(bytes, unionDurationMs(intervals))
}

/**
 * Strip query tokens, credentials, and raw IPv4 addresses from a host or URL for shareable diagnostics.
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function sanitizeUrlForDiagnostics(value) {
  if (!value || typeof value !== 'string') { return '' }
  const h = hostOf(value)
  if (!h) { return '' }
  const hostname = h.split(':')[0]
  if (isBareIpv4(hostname)) { return '[redacted-ip]' }
  return hostname
}
