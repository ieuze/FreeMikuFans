/**
 * Bilibili UPOS Mirror Catalog & Local OTA Override Store.
 *
 * Adapted from realzza/bilibili-accelerator (MIT License).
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

export const CDN_CATALOG_STORAGE_KEY = 'fmf_bili_accel_catalog_v1'
export const BUILTIN_CATALOG_VERSION = '0.5.1'

export const MCDN_PROXY_HOST = 'proxy-tf-all-ws.bilivideo.com'
export const DEFAULT_PCDN_HOST = 'upos-sz-mirrorcosov.bilivideo.com'

export const AKAMAI_HOSTS = Object.freeze([
  'upos-hz-mirrorakam.akamaized.net',
  'upos-sz-mirrorakam.akamaized.net',
])

// 8 host-swap-safe UPOS mirrors (Akamai is excluded because it rejects swapped tokens with 403).
export const CANDIDATE_POOL = Object.freeze([
  'upos-sz-mirrorcosov.bilivideo.com',
  'upos-sz-mirroraliov.bilivideo.com',
  'upos-sz-mirrorhwov.bilivideo.com',
  'upos-sz-mirrorali.bilivideo.com',
  'upos-tf-all-hw.bilivideo.com',
  'upos-sz-mirrorhw.bilivideo.com',
  'upos-sz-mirrorcos.bilivideo.com',
  'upos-tf-all-tx.bilivideo.com',
])

// Wider upstream allowlist (8 swap-safe UPOS + 2 issued-only Akamai).
export const CDN_HOSTS = Object.freeze([
  'upos-sz-mirrorcos.bilivideo.com',
  'upos-sz-mirrorali.bilivideo.com',
  'upos-sz-mirrorhw.bilivideo.com',
  'upos-tf-all-hw.bilivideo.com',
  'upos-tf-all-tx.bilivideo.com',
  'upos-hz-mirrorakam.akamaized.net',
  'upos-sz-mirrorakam.akamaized.net',
  'upos-sz-mirroraliov.bilivideo.com',
  'upos-sz-mirrorcosov.bilivideo.com',
  'upos-sz-mirrorhwov.bilivideo.com',
])

// All 11 built-in UPOS/proxy hosts.
export const UPOS_HOSTS = Object.freeze([
  ...CDN_HOSTS,
  MCDN_PROXY_HOST,
])

export const KNOWN_P2P_SUFFIXES = Object.freeze([
  '.szbdyd.com',
  '.mountaintoys.cn',
  '.nexusedgeio.com',
  '.ahdohpiechei.com',
])

export const KNOWN_P2P_HOSTS = Object.freeze([
  'upos-sz-mirror14b.bilivideo.com',
])

const HOSTNAME_RE = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)+$/
const SUFFIX_RE = /^\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)+$/

const VENDORS = Object.freeze({
  cos: 'tencent',
  ali: 'alibaba',
  hw: 'huawei',
  tx: 'tencent',
  akam: 'akamai',
  ws: 'wangsu',
})

const VENDOR_LABELS = Object.freeze({
  tencent: 'Tencent',
  alibaba: 'Alibaba',
  huawei: 'Huawei',
  akamai: 'Akamai',
  wangsu: 'Wangsu',
})

/**
 * Strip scheme, path, query, fragment, and whitespace from a host string.
 * @param {string | null | undefined} host
 * @returns {string}
 */
export function cleanHost(host) {
  const trimmed = String(host || '').trim()
  if (!trimmed) { return '' }
  return trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .toLowerCase()
}

/**
 * Validate a strict DNS hostname (no scheme, path, port, or bare IPv4).
 * @param {string | null | undefined} host
 * @returns {boolean}
 */
export function isValidHostname(host) {
  const cleaned = cleanHost(host)
  if (!cleaned || cleaned.length > 253) { return false }
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(cleaned)) { return false }
  return HOSTNAME_RE.test(cleaned)
}

/**
 * Validate a leading-dot DNS suffix (e.g. `.szbdyd.com`).
 * @param {string | null | undefined} suffix
 * @returns {boolean}
 */
export function isValidHostSuffix(suffix) {
  const trimmed = String(suffix || '').trim().toLowerCase()
  if (!trimmed || trimmed.length > 253) { return false }
  const withDot = trimmed.startsWith('.') ? trimmed : `.${trimmed}`
  return SUFFIX_RE.test(withDot)
}

/**
 * Deduplicate and validate a list of hostnames.
 * @param {unknown} list
 * @param {{ disallowAkamai?: boolean }} [options]
 * @returns {string[]}
 */
function sanitizeHostList(list, { disallowAkamai = false } = {}) {
  if (!Array.isArray(list)) { return [] }
  const out = []
  const seen = new Set()
  for (const item of list) {
    const cleaned = cleanHost(item)
    if (!isValidHostname(cleaned)) { continue }
    if (disallowAkamai && cleaned.endsWith('.akamaized.net')) { continue }
    if (!seen.has(cleaned)) {
      seen.add(cleaned)
      out.push(cleaned)
    }
  }
  return out
}

/**
 * Deduplicate and validate a list of leading-dot suffixes.
 * @param {unknown} list
 * @returns {string[]}
 */
function sanitizeSuffixList(list) {
  if (!Array.isArray(list)) { return [] }
  const out = []
  const seen = new Set()
  for (const item of list) {
    const trimmed = String(item || '').trim().toLowerCase()
    if (!trimmed) { continue }
    const withDot = trimmed.startsWith('.') ? trimmed : `.${trimmed}`
    if (!isValidHostSuffix(withDot)) { continue }
    if (!seen.has(withDot)) {
      seen.add(withDot)
      out.push(withDot)
    }
  }
  return out
}

/**
 * Describe a CDN host's region, cloud vendor, short ID, and display label.
 * @param {string | null | undefined} host
 * @returns {{ region: 'overseas' | 'mainland' | null, vendor: string | null, id: string, label: string }}
 */
export function describeCdnHost(host) {
  const h = cleanHost(host).split(':')[0]
  if (!h) {
    return { region: null, vendor: null, id: '', label: '' }
  }
  if (h.endsWith('.akamaized.net')) {
    return { region: 'overseas', vendor: 'akamai', id: 'akamai', label: `${h} (Akamai · Overseas)` }
  }
  let m = /^upos-[a-z]+-mirror([a-z\d]+?)(ov)?\.bilivideo\.com$/.exec(h)
  if (m) {
    const vendor = VENDORS[m[1]] || null
    const region = m[2] ? 'overseas' : 'mainland'
    const id = m[1] + (m[2] || '')
    const vendorText = vendor ? (VENDOR_LABELS[vendor] || vendor) : m[1].toUpperCase()
    const regionText = region === 'overseas' ? 'Overseas' : 'Mainland'
    return { region, vendor, id, label: `${h} (${vendorText} · ${regionText})` }
  }
  m = /^upos-tf-all-([a-z]+)\.bilivideo\.com$/.exec(h)
  if (m) {
    const vendor = VENDORS[m[1]] || null
    const vendorText = vendor ? (VENDOR_LABELS[vendor] || vendor) : m[1].toUpperCase()
    return { region: 'mainland', vendor, id: `tf-${m[1]}`, label: `${h} (${vendorText} · Mainland)` }
  }
  if (h === MCDN_PROXY_HOST || h.startsWith('proxy-')) {
    return { region: 'mainland', vendor: 'wangsu', id: 'mcdn-proxy', label: `${h} (MCDN Proxy)` }
  }
  return { region: null, vendor: null, id: h.split('.')[0] || h, label: h }
}

function buildBuiltinCatalog() {
  return {
    version: BUILTIN_CATALOG_VERSION,
    syncedAt: null,
    isOverride: false,
    cdnHosts: [...CDN_HOSTS],
    candidatePool: [...CANDIDATE_POOL],
    akamaiHosts: [...AKAMAI_HOSTS],
    proxyHost: MCDN_PROXY_HOST,
    defaultPcdnHost: DEFAULT_PCDN_HOST,
    p2pSuffixes: [...KNOWN_P2P_SUFFIXES],
    p2pHosts: [...KNOWN_P2P_HOSTS],
  }
}

function normalizeOverridePayload(raw) {
  if (!raw || typeof raw !== 'object') { return null }
  const payload = raw.catalog && typeof raw.catalog === 'object' ? raw.catalog : raw

  const candidatePool = sanitizeHostList(payload.candidatePool, { disallowAkamai: true })
  const cdnHosts = sanitizeHostList(payload.cdnHosts)
  const akamaiHosts = sanitizeHostList(
    payload.akamaiHosts || cdnHosts.filter(h => h.endsWith('.akamaized.net'))
  )
  const p2pSuffixes = sanitizeSuffixList(payload.p2pSuffixes || payload.pcdnHostSuffixes)
  const p2pHosts = sanitizeHostList(payload.p2pHosts || payload.pcdnHosts)

  const rawProxy = cleanHost(payload.proxyHost || payload.mcdnProxyHost)
  const proxyHost = isValidHostname(rawProxy) ? rawProxy : MCDN_PROXY_HOST

  const rawDefault = cleanHost(payload.defaultPcdnHost || payload.pcdnHost)
  const defaultPcdnHost = (isValidHostname(rawDefault) && !rawDefault.endsWith('.akamaized.net'))
    ? rawDefault
    : (candidatePool[0] || DEFAULT_PCDN_HOST)

  const effectivePool = candidatePool.length > 0 ? candidatePool : [...CANDIDATE_POOL]
  const effectiveCdnHosts = cdnHosts.length > 0 ? cdnHosts : [...CDN_HOSTS]
  const effectiveAkamai = akamaiHosts.length > 0 ? akamaiHosts : [...AKAMAI_HOSTS]
  const effectiveSuffixes = p2pSuffixes.length > 0 ? p2pSuffixes : [...KNOWN_P2P_SUFFIXES]
  const effectiveP2pHosts = p2pHosts.length > 0 ? p2pHosts : [...KNOWN_P2P_HOSTS]

  // Must actually carry at least one valid host override array to save
  if (
    candidatePool.length === 0 &&
    cdnHosts.length === 0 &&
    p2pSuffixes.length === 0 &&
    p2pHosts.length === 0 &&
    !isValidHostname(rawProxy)
  ) {
    return null
  }

  const version = typeof raw.version === 'string' && raw.version.trim()
    ? raw.version.trim()
    : (typeof payload.version === 'string' && payload.version.trim()
        ? payload.version.trim()
        : BUILTIN_CATALOG_VERSION)

  let syncedAt = Date.now()
  const rawSynced = raw.syncedAt ?? payload.syncedAt
  if (typeof rawSynced === 'number' && Number.isFinite(rawSynced) && rawSynced > 0) {
    syncedAt = rawSynced
  } else if (typeof rawSynced === 'string' && rawSynced.trim()) {
    const parsed = Date.parse(rawSynced)
    if (Number.isFinite(parsed) && parsed > 0) {
      syncedAt = parsed
    }
  }

  return {
    version,
    syncedAt,
    isOverride: true,
    cdnHosts: effectiveCdnHosts,
    candidatePool: effectivePool,
    akamaiHosts: effectiveAkamai,
    proxyHost,
    defaultPcdnHost,
    p2pSuffixes: effectiveSuffixes,
    p2pHosts: effectiveP2pHosts,
  }
}

function readStoredCatalog() {
  try {
    if (typeof globalThis.localStorage === 'undefined') { return null }
    const raw = globalThis.localStorage.getItem(CDN_CATALOG_STORAGE_KEY)
    if (!raw) { return null }
    const parsed = JSON.parse(raw)
    return normalizeOverridePayload(parsed)
  } catch {
    return null
  }
}

let cachedCatalog = null
let pendingSync = null
const CATALOG_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const catalogEvents = new EventTarget()

/** Share concurrent startup and manual refreshes without delaying settings load. */
export async function syncCdnCatalog({ force = false } = {}) {
  if (pendingSync) { return pendingSync }
  const catalog = getCdnCatalog()
  const age = Date.now() - catalog.syncedAt
  if (!force && catalog.isOverride && catalog.syncedAt && age >= 0 && age < CATALOG_TTL_MS) {
    return catalog
  }
  const previous = cachedCatalog
  pendingSync = window.ftElectron.cdnAccelSyncCatalog().then(result => {
    // A user reset while the download was in flight takes precedence.
    if (previous !== cachedCatalog) { return getCdnCatalog() }
    const updated = result?.ok && result.catalog && saveCdnCatalogOverride(result)
    if (!updated) { throw new Error(result?.error || 'Invalid CDN catalog') }
    catalogEvents.dispatchEvent(new Event('change'))
    return updated
  }).finally(() => {
    pendingSync = null
  })
  return pendingSync
}

/**
 * Return the active CDN catalog (persisted OTA override if valid, otherwise built-in).
 * @returns {{
 *   version: string,
 *   syncedAt: number | null,
 *   isOverride: boolean,
 *   cdnHosts: string[],
 *   candidatePool: string[],
 *   akamaiHosts: string[],
 *   proxyHost: string,
 *   defaultPcdnHost: string,
 *   p2pSuffixes: string[],
 *   p2pHosts: string[],
 * }}
 */
export function getCdnCatalog() {
  if (!cachedCatalog) {
    cachedCatalog = readStoredCatalog() || buildBuiltinCatalog()
  }
  return {
    ...cachedCatalog,
    cdnHosts: [...cachedCatalog.cdnHosts],
    candidatePool: [...cachedCatalog.candidatePool],
    akamaiHosts: [...cachedCatalog.akamaiHosts],
    p2pSuffixes: [...cachedCatalog.p2pSuffixes],
    p2pHosts: [...cachedCatalog.p2pHosts],
  }
}

/**
 * Validate and persist an upstream OTA CDN catalog override to `localStorage`.
 * Accepts either the direct `cdnAccelSyncCatalog()` response (`{ version, syncedAt, catalog }`)
 * or a flat catalog object.
 * @param {object} data
 * @returns {ReturnType<typeof getCdnCatalog> | null}
 */
export function saveCdnCatalogOverride(data) {
  const normalized = normalizeOverridePayload(data)
  if (!normalized) { return null }

  cachedCatalog = normalized
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(CDN_CATALOG_STORAGE_KEY, JSON.stringify(normalized))
    }
  } catch {
    // Ignore quota or non-browser storage errors
  }
  return getCdnCatalog()
}

/**
 * Clear any stored OTA catalog override and revert to the built-in UPOS catalog.
 * @returns {ReturnType<typeof getCdnCatalog>}
 */
export function resetCdnCatalogOverride() {
  cachedCatalog = buildBuiltinCatalog()
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.removeItem(CDN_CATALOG_STORAGE_KEY)
    }
  } catch {
    // Ignore storage errors
  }
  return getCdnCatalog()
}

/**
 * Return the host-swap-safe fixed node choices (excludes issued-only Akamai hosts).
 * @returns {Array<{ host: string, region: 'overseas' | 'mainland' | null, vendor: string | null, id: string, label: string }>}
 */
export function getFixedNodeChoices() {
  const { candidatePool } = getCdnCatalog()
  return candidatePool.map((host) => {
    const info = describeCdnHost(host)
    return {
      host,
      region: info.region,
      vendor: info.vendor,
      id: info.id,
      label: info.label,
    }
  })
}
