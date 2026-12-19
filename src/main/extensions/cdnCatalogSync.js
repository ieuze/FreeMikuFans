import { performValidatedNetGet } from './githubModelManager.js'

const REPO = 'realzza/bilibili-accelerator'
const RELEASES_LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`
const REWRITE_PATH = 'src/core/rewrite.js'
const MAX_SOURCE_BYTES = 512 * 1024

const CANDIDATE_HOST_RE = /^upos-[a-z0-9-]+\.bilivideo\.com$/i
const CDN_HOST_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const CDN_ALLOWED_SUFFIXES = ['.bilivideo.com', '.bilivideo.cn', '.bilivideo.net', '.akamaized.net']
const PROXY_HOST_RE = /^[a-z0-9-]+\.bilivideo\.com$/i
const PCDN_SUFFIX_RE = /^\.[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const PCDN_HOST_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const SAFE_GIT_REF_RE = /^[a-z0-9._/-]{1,80}$/i

/**
 * @typedef {{
 *   candidatePool: string[],
 *   cdnHosts: string[],
 *   pcdnHostSuffixes: string[],
 *   pcdnHosts: string[],
 *   mcdnProxyHost: string | null,
 *   defaultPcdnHost: string | null
 * }} CdnAcceleratorCatalog
 */

/**
 * @typedef {{
 *   ok: boolean,
 *   version: string | null,
 *   syncedAt: string,
 *   sourceUrl?: string,
 *   catalog?: CdnAcceleratorCatalog,
 *   error?: string
 * }} CdnCatalogSyncResult
 */

/**
 * Strips single-line and block comments inside a JS array slice without executing code.
 * @param {string} slice
 * @returns {string}
 */
function stripJsComments(slice) {
  return slice
    .replaceAll(/\/\*[\s\S]*?\*\//g, '')
    .replaceAll(/\/\/[^\r\n]*/g, '')
}

/**
 * Extracts literal string items from a named `const NAME = Object.freeze([...])` or `const NAME = [...]` declaration.
 * @param {string} source
 * @param {string[]} names
 * @returns {string[]}
 */
function extractStringArray(source, names) {
  for (const name of names) {
    const declRe = new RegExp(`(?:const|let|var)\\s+${name}\\s*=\\s*(?:Object\\.freeze\\s*\\(\\s*)?\\[([\\s\\S]*?)\\]`, 'm')
    const match = source.match(declRe)
    if (!match) {
      continue
    }

    const cleaned = stripJsComments(match[1])
    const values = []
    const literalRe = /['"]([^'"\r\n]+)['"]/g
    let litMatch = literalRe.exec(cleaned)
    while (litMatch !== null) {
      values.push(litMatch[1].trim().toLowerCase())
      litMatch = literalRe.exec(cleaned)
    }
    return values
  }

  return []
}

/**
 * Extracts a single string property or constant literal (e.g. `proxyHost: "..."` or `const MCDN_PROXY_HOST = "..."`).
 * @param {string} source
 * @param {string[]} keys
 * @returns {string | null}
 */
function extractStringValue(source, keys) {
  for (const key of keys) {
    const propRe = new RegExp(`(?:\\b${key}\\s*[:=]\\s*)['"]([^'"\\r\\n]+)['"]`, 'm')
    const match = source.match(propRe)
    if (match) {
      return match[1].trim().toLowerCase()
    }
  }
  return null
}

/**
 * Deduplicates and filters a string list with a validator and size cap.
 * @param {string[]} items
 * @param {(item: string) => boolean} predicate
 * @param {number} limit
 * @returns {string[]}
 */
function filterUnique(items, predicate, limit) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    if (out.length >= limit) {
      break
    }
    if (!seen.has(item) && predicate(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

/**
 * Statically regex-parses validated CDN/UPOS/PCDN host lists from `realzza/bilibili-accelerator` `src/core/rewrite.js`.
 * Never executes or evaluates remote source code.
 * @param {string} sourceText
 * @returns {CdnAcceleratorCatalog}
 */
export function parseCdnCatalogFromRewriteSource(sourceText) {
  if (typeof sourceText !== 'string' || sourceText.length === 0 || sourceText.length > MAX_SOURCE_BYTES) {
    throw new Error('Invalid rewrite.js source payload')
  }

  const rawCandidatePool = extractStringArray(sourceText, ['CANDIDATE_POOL'])
  const rawCdnHosts = extractStringArray(sourceText, ['CDN_HOSTS'])
  const rawPcdnSuffixes = extractStringArray(sourceText, ['KNOWN_P2P_SUFFIXES', 'PCDN_HOST_SUFFIXES'])
  const rawPcdnHosts = extractStringArray(sourceText, ['KNOWN_P2P_HOSTS', 'PCDN_HOSTS'])
  const rawProxyHost = extractStringValue(sourceText, ['MCDN_PROXY_HOST', 'proxyHost'])
  const rawDefaultPcdnHost = extractStringValue(sourceText, ['DEFAULT_PCDN_HOST', 'pcdnHost'])

  const candidatePool = filterUnique(rawCandidatePool, host => CANDIDATE_HOST_RE.test(host), 32)
  const cdnHosts = filterUnique(
    rawCdnHosts,
    host => CDN_HOST_RE.test(host) && CDN_ALLOWED_SUFFIXES.some(suffix => host.endsWith(suffix)),
    64
  )
  const pcdnHostSuffixes = filterUnique(rawPcdnSuffixes, suffix => PCDN_SUFFIX_RE.test(suffix), 64)
  const pcdnHosts = filterUnique(rawPcdnHosts, host => PCDN_HOST_RE.test(host), 64)
  const mcdnProxyHost = rawProxyHost && PROXY_HOST_RE.test(rawProxyHost) ? rawProxyHost : null
  const defaultPcdnHost = rawDefaultPcdnHost && CANDIDATE_HOST_RE.test(rawDefaultPcdnHost)
    ? rawDefaultPcdnHost
    : (candidatePool[0] || null)

  if (candidatePool.length === 0) {
    throw new Error('Parsed catalog contains no valid CANDIDATE_POOL UPOS hosts')
  }

  if (cdnHosts.length === 0) {
    throw new Error('Parsed catalog contains no valid CDN_HOSTS entries')
  }

  return {
    candidatePool,
    cdnHosts,
    pcdnHostSuffixes,
    pcdnHosts,
    mcdnProxyHost,
    defaultPcdnHost,
  }
}

/**
 * Fetches latest `realzza/bilibili-accelerator` release tag (or `main` fallback) `src/core/rewrite.js`
 * via Electron `net.request` and statically parses validated CDN host lists.
 * @param {{
 *   app: import('electron').App,
 *   net: import('electron').Net,
 *   session: typeof import('electron').session
 * }} deps
 * @returns {Promise<CdnCatalogSyncResult>}
 */
export async function syncBiliAcceleratorCatalog({ app, net, session }) {
  const syncedAt = new Date().toISOString()
  const appVersion = typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.0'
  const userAgent = `FreeMikuFans/${appVersion}`

  let ref = 'main'
  try {
    const releaseRes = await performValidatedNetGet({
      net,
      session,
      url: RELEASES_LATEST_URL,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': userAgent,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      maxBytes: 256 * 1024,
    })

    if (releaseRes.status >= 200 && releaseRes.status < 300) {
      const release = JSON.parse(releaseRes.body.toString('utf8'))
      const tag = typeof release?.tag_name === 'string' ? release.tag_name.trim() : ''
      if (tag.length > 0 && SAFE_GIT_REF_RE.test(tag) && !tag.includes('..')) {
        ref = tag
      }
    }
  } catch {
    // Fall back to `main` branch if GitHub API is unreachable or rate-limited
  }

  const encodedRef = ref.split('/').map(segment => encodeURIComponent(segment)).join('/')
  const sourceUrl = `https://raw.githubusercontent.com/${REPO}/${encodedRef}/${REWRITE_PATH}`

  try {
    const sourceRes = await performValidatedNetGet({
      net,
      session,
      url: sourceUrl,
      headers: {
        Accept: 'text/plain',
        'User-Agent': userAgent,
      },
      maxBytes: MAX_SOURCE_BYTES,
    })

    if (sourceRes.status < 200 || sourceRes.status >= 300) {
      return {
        ok: false,
        version: null,
        syncedAt,
        sourceUrl,
        error: `Failed to fetch upstream rewrite.js (HTTP ${sourceRes.status})`,
      }
    }

    const sourceText = sourceRes.body.toString('utf8')
    const catalog = parseCdnCatalogFromRewriteSource(sourceText)

    return {
      ok: true,
      version: ref,
      syncedAt,
      sourceUrl,
      catalog,
    }
  } catch (err) {
    return {
      ok: false,
      version: null,
      syncedAt,
      sourceUrl,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}
