import crypto from 'crypto'
import { createWriteStream } from 'fs'
import asyncFs from 'fs/promises'
import path from 'path'
import { crc32, inflateRawSync } from 'zlib'

const DEFAULT_MAX_ARCHIVE_BYTES = 256 * 1024 * 1024
const DEFAULT_MAX_FILE_BYTES = 128 * 1024 * 1024
const MAX_REDIRECT_HOPS = 8
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
const API_TIMEOUT_MS = 20_000
const MAX_API_RESPONSE_BYTES = 512 * 1024
const MAX_CHECKSUM_FILE_BYTES = 64 * 1024
const PROGRESS_THROTTLE_MS = 100
const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000
const META_FILENAME = 'meta.json'
const UPDATE_CACHE_FILENAME = '.update-check-cache.json'

const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP_CD_SIGNATURE = 0x02014b50
const ZIP_LOCAL_SIGNATURE = 0x04034b50
const ZIP_MIN_EOCD_SIZE = 22
const ZIP_MAX_COMMENT_SIZE = 65535
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

/**
 * @typedef {{
 *   phase: 'downloading' | 'verifying' | 'extracting' | 'done' | 'error',
 *   receivedBytes: number,
 *   totalBytes: number,
 *   percent: number,
 *   message: string
 * }} ModelProgress
 */

/**
 * @typedef {{
 *   installed: boolean,
 *   source: 'userData' | 'bundled' | null,
 *   version: string,
 *   dir: string,
 *   totalBytes: number,
 *   files: Record<string, { exists: boolean, size: number }>,
 *   downloading: boolean,
 *   officialUrl: string,
 *   installedAt: string | null,
 *   sha256: string | null,
 *   license: string | null
 * }} ModelStatus
 */

/**
 * @typedef {{
 *   ok: boolean,
 *   currentVersion: string | null,
 *   latestVersion: string | null,
 *   updateAvailable: boolean,
 *   compatible: boolean,
 *   compatibilityReason: string | null,
 *   releaseUrl: string | null,
 *   downloadUrl: string | null,
 *   sha256: string | null,
 *   assetName: string | null,
 *   assetSize: number,
 *   publishedAt: string | null,
 *   checkedAt: string,
 *   fromCache: boolean,
 *   error?: string
 * }} ModelUpdateCheckResult
 */

/**
 * Validates that a model download URL uses HTTPS or localhost HTTP.
 * @param {unknown} rawUrl
 * @returns {URL | null}
 */
export function parseAllowedModelDownloadUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null
  }

  const trimmed = rawUrl.trim()
  if (trimmed.length === 0) {
    return null
  }

  const parsed = URL.parse(trimmed)
  if (parsed === null) {
    return null
  }

  if (parsed.protocol === 'https:') {
    return parsed
  }

  const host = parsed.hostname.toLowerCase()
  if (
    parsed.protocol === 'http:' &&
    (host === 'localhost' || host === '127.0.0.1' || host === '[::1]')
  ) {
    return parsed
  }

  return null
}

/**
 * Parses a semantic version string (e.g. `v1.6.0`, `2.6.3-beta.1`) into comparable numeric parts.
 * @param {unknown} raw
 * @returns {{ major: number, minor: number, patch: number, prerelease: string | null } | null}
 */
export function parseSemver(raw) {
  if (typeof raw !== 'string') {
    return null
  }
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([\da-z.-]+))?/i)
  if (!match) {
    return null
  }
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] || null,
  }
}

/**
 * Compares two version strings. Returns 1 if a > b, -1 if a < b, 0 if equal/uncomparable.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {-1 | 0 | 1}
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) {
    return 0
  }
  if (pa.major !== pb.major) { return pa.major > pb.major ? 1 : -1 }
  if (pa.minor !== pb.minor) { return pa.minor > pb.minor ? 1 : -1 }
  if (pa.patch !== pb.patch) { return pa.patch > pb.patch ? 1 : -1 }
  if (pa.prerelease === pb.prerelease) { return 0 }
  if (pa.prerelease === null) { return 1 }
  if (pb.prerelease === null) { return -1 }
  return pa.prerelease > pb.prerelease ? 1 : -1
}

/**
 * Validates a ZIP entry path against path traversal, NUL bytes, absolute paths, and Windows drive prefixes.
 * @param {string} rawName
 * @returns {{ isDirectory: boolean, segments: string[] }}
 */
function validateZipEntryPath(rawName) {
  if (
    typeof rawName !== 'string' ||
    rawName.length === 0 ||
    rawName.includes('\0') ||
    rawName.startsWith('/') ||
    rawName.startsWith('\\') ||
    /^[a-z]:/i.test(rawName)
  ) {
    throw new Error(`Unsafe path in ZIP archive: ${String(rawName)}`)
  }

  const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\')
  const segments = rawName.split(/[/\\]/).filter(segment => segment.length > 0)

  for (const segment of segments) {
    if (segment === '..') {
      throw new Error(`Path traversal detected in ZIP archive: ${rawName}`)
    }
  }

  return { isDirectory, segments }
}

/**
 * Pure-Node zero-dependency ZIP central-directory parser that strictly validates all entry paths
 * against path traversal and extracts ONLY the allowlisted files (matching by basename anywhere
 * inside safe subpaths such as `engine/`, `extension/engine/`, `assets/`, or archive root).
 * @param {Buffer | Uint8Array} input
 * @param {{
 *   requiredFiles: readonly string[],
 *   maxFileBytes?: number,
 *   validateFiles?: (fileMap: Map<string, Buffer>) => void
 * }} options
 * @returns {Map<string, Buffer>}
 */
export function extractFilesFromZipBuffer(input, {
  requiredFiles,
  maxFileBytes = DEFAULT_MAX_FILE_BYTES,
  validateFiles,
}) {
  const allowedSet = new Set(requiredFiles)
  const buf = Buffer.isBuffer(input)
    ? input
    : Buffer.from(input.buffer, input.byteOffset, input.byteLength)

  if (buf.length < ZIP_MIN_EOCD_SIZE) {
    throw new Error('Invalid ZIP archive: file too small')
  }

  const minEocdOffset = Math.max(0, buf.length - ZIP_MIN_EOCD_SIZE - ZIP_MAX_COMMENT_SIZE)
  let eocdOffset = -1
  for (let i = buf.length - ZIP_MIN_EOCD_SIZE; i >= minEocdOffset; i--) {
    if (buf.readUInt32LE(i) === ZIP_EOCD_SIGNATURE) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + ZIP_MIN_EOCD_SIZE + commentLen === buf.length) {
        eocdOffset = i
        break
      }
    }
  }

  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: end-of-central-directory record not found')
  }

  const diskNumber = buf.readUInt16LE(eocdOffset + 4)
  const cdStartDisk = buf.readUInt16LE(eocdOffset + 6)
  const cdEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)

  if (diskNumber !== 0 || cdStartDisk !== 0) {
    throw new Error('Unsupported multi-disk ZIP archive')
  }

  if (cdEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Unsupported ZIP64 archive')
  }

  const cdEnd = cdOffset + cdSize
  if (cdEnd > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory exceeds bounds')
  }

  /** @type {Map<string, Buffer>} */
  const extractedFiles = new Map()
  let pos = cdOffset

  for (let entryIndex = 0; entryIndex < cdEntries; entryIndex++) {
    if (pos + 46 > cdEnd || buf.readUInt32LE(pos) !== ZIP_CD_SIGNATURE) {
      throw new Error('Invalid ZIP archive: corrupt central directory entry')
    }

    const generalPurposeFlag = buf.readUInt16LE(pos + 8)
    const compressionMethod = buf.readUInt16LE(pos + 10)
    const expectedCrc32 = buf.readUInt32LE(pos + 16)
    const compressedSize = buf.readUInt32LE(pos + 20)
    const uncompressedSize = buf.readUInt32LE(pos + 24)
    const fileNameLength = buf.readUInt16LE(pos + 28)
    const extraFieldLength = buf.readUInt16LE(pos + 30)
    const fileCommentLength = buf.readUInt16LE(pos + 32)
    const localHeaderOffset = buf.readUInt32LE(pos + 42)

    const nameStart = pos + 46
    const nameEnd = nameStart + fileNameLength
    const nextPos = nameEnd + extraFieldLength + fileCommentLength
    if (nextPos > cdEnd) {
      throw new Error('Invalid ZIP archive: central directory entry truncated')
    }

    const rawName = buf.subarray(nameStart, nameEnd).toString('utf8')
    pos = nextPos

    // Always validate every entry in the archive against traversal before skipping anything
    const { isDirectory, segments } = validateZipEntryPath(rawName)
    if (isDirectory || segments.length === 0) {
      continue
    }

    const baseName = segments.at(-1)
    if (segments[0] === '__MACOSX' || baseName.startsWith('._')) {
      continue
    }

    if (!allowedSet.has(baseName) || extractedFiles.has(baseName)) {
      continue
    }

    if ((generalPurposeFlag & 0x01) !== 0) {
      throw new Error(`Encrypted ZIP entry is not supported: ${baseName}`)
    }

    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) for ${baseName}`)
    }

    if (uncompressedSize === 0 || uncompressedSize > maxFileBytes) {
      throw new Error(`Invalid uncompressed size for ${baseName}: ${uncompressedSize}`)
    }

    if (localHeaderOffset + 30 > cdOffset || buf.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_SIGNATURE) {
      throw new Error(`Corrupt local file header for ${baseName}`)
    }

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize

    if (dataEnd > cdOffset) {
      throw new Error(`Truncated ZIP entry data for ${baseName}`)
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd)
    const extracted = compressionMethod === 0
      ? Buffer.from(compressedSlice)
      : inflateRawSync(compressedSlice, { maxOutputLength: maxFileBytes })

    if (extracted.length !== uncompressedSize) {
      throw new Error(`Uncompressed size mismatch for ${baseName}`)
    }

    if ((crc32(extracted) >>> 0) !== expectedCrc32) {
      throw new Error(`CRC-32 checksum mismatch for ${baseName}`)
    }

    extractedFiles.set(baseName, extracted)
  }

  const missingFiles = requiredFiles.filter(name => !extractedFiles.has(name))
  if (missingFiles.length > 0) {
    throw new Error(`ZIP archive is missing required model files: ${missingFiles.join(', ')}`)
  }

  if (typeof validateFiles === 'function') {
    validateFiles(extractedFiles)
  }

  return extractedFiles
}

// Each model has its own publication lock. Readers and cache writers must not
// observe (or recreate) the target between the two directory renames on Windows.
const directoryLocks = new Map()

async function withModelDirectory(targetDir, operation) {
  const previous = directoryLocks.get(targetDir)
  const { promise, resolve } = Promise.withResolvers()
  directoryLocks.set(targetDir, promise)
  try {
    await previous
    const backupDir = `${targetDir}.fmf-previous`
    // Recover an interrupted publish, including one where rollback itself failed.
    if (await asyncFs.stat(backupDir).catch(err => {
      if (err.code !== 'ENOENT') { throw err }
      return null
    })) {
      try {
        await asyncFs.stat(targetDir)
      } catch (err) {
        if (err.code !== 'ENOENT') { throw err }
        await asyncFs.rename(backupDir, targetDir)
      }
    }
    return await operation(backupDir)
  } finally {
    if (directoryLocks.get(targetDir) === promise) {
      directoryLocks.delete(targetDir)
    }
    resolve()
  }
}

/**
 * Publish all required files and `meta.json` together. Keep the previous
 * installation intact until the entire new directory is in place.
 * @param {string} targetDir
 * @param {Map<string, Buffer>} fileMap
 * @param {{
 *   requiredFiles: readonly string[],
 *   meta?: Record<string, any> | null,
 *   validateFiles?: (fileMap: Map<string, Buffer>) => void
 * }} options
 */
export async function installFilesAtomically(targetDir, fileMap, {
  requiredFiles,
  meta = null,
  validateFiles,
}) {
  for (const filename of requiredFiles) {
    const data = fileMap.get(filename)
    if (!Buffer.isBuffer(data) || data.length === 0) {
      throw new Error(`Missing or empty model file: ${filename}`)
    }
  }

  if (typeof validateFiles === 'function') {
    validateFiles(fileMap)
  }

  await asyncFs.mkdir(path.dirname(targetDir), { recursive: true })
  const stagingDir = await asyncFs.mkdtemp(`${targetDir}.fmf-staging-`)

  try {
    for (const filename of requiredFiles) {
      await asyncFs.writeFile(path.join(stagingDir, filename), fileMap.get(filename))
    }

    if (meta && typeof meta === 'object') {
      await asyncFs.writeFile(
        path.join(stagingDir, META_FILENAME),
        `${JSON.stringify(meta, null, 2)}\n`,
        'utf8'
      )
    }

    await withModelDirectory(targetDir, async (backupDir) => {
      // An old backup alongside an active target means a prior publish completed.
      await asyncFs.rm(backupDir, { recursive: true, force: true })
      await asyncFs.copyFile(path.join(targetDir, UPDATE_CACHE_FILENAME), path.join(stagingDir, UPDATE_CACHE_FILENAME)).catch(() => {})
      let hasBackup = false
      try {
        await asyncFs.rename(targetDir, backupDir)
        hasBackup = true
      } catch (err) {
        if (err.code !== 'ENOENT') { throw err }
      }
      try {
        await asyncFs.rename(stagingDir, targetDir)
      } catch (err) {
        if (hasBackup) { await asyncFs.rename(backupDir, targetDir) }
        throw err
      }
      if (hasBackup) {
        await asyncFs.rm(backupDir, { recursive: true, force: true }).catch(() => {})
      }
    })
  } finally {
    await asyncFs.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Escapes regex metacharacters in a literal string.
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Parses a SHA-256 hex digest for `assetName` from a `SHA256SUMS.txt`-formatted text body.
 * @param {string} text
 * @param {string} assetName
 * @returns {string | null}
 */
export function parseSha256FromChecksumsText(text, assetName) {
  if (typeof text !== 'string' || typeof assetName !== 'string') {
    return null
  }
  const escaped = escapeRegExp(assetName)
  const lineRe = new RegExp(`^([0-9a-f]{64})\\s+\\*?(?:\\./)?${escaped}\\s*$`, 'im')
  const match = text.match(lineRe)
  return match ? match[1].toLowerCase() : null
}

/**
 * Parses a SHA-256 hex digest for `assetName` from a GitHub release Markdown body.
 * @param {string} body
 * @param {string} assetName
 * @returns {string | null}
 */
export function parseSha256FromReleaseBody(body, assetName) {
  if (typeof body !== 'string' || body.length === 0) {
    return null
  }

  const escaped = escapeRegExp(assetName)
  const lines = body.split(/\r?\n/)
  for (const line of lines) {
    if (new RegExp(escaped, 'i').test(line)) {
      const hashMatch = line.match(/\b([0-9a-f]{64})\b/i)
      if (hashMatch) {
        return hashMatch[1].toLowerCase()
      }
    }
  }

  const labeledMatch = body.match(/sha-?256[^0-9a-f\n]{0,16}([0-9a-f]{64})\b/i)
  return labeledMatch ? labeledMatch[1].toLowerCase() : null
}

/**
 * 3-tier fail-closed SHA-256 resolution for an official GitHub release asset:
 * 1. Native GitHub `asset.digest` (`sha256:<64-hex>`)
 * 2. Sibling checksum asset (`SHA256SUMS.txt`)
 * 3. Release body hash or pinned fallback hash (when tag matches `fallbackVersion`)
 * @param {any} release
 * @param {any} asset
 * @param {{
 *   fallbackVersion?: string,
 *   fallbackSha256?: string,
 *   checksumAssetName?: string | null,
 *   fetchText?: (url: string, maxBytes: number) => Promise<string | null>
 * }} options
 * @returns {Promise<{ sha256: string | null, source: string | null }>}
 */
export async function resolveReleaseAssetSha256(release, asset, {
  fallbackVersion,
  fallbackSha256,
  checksumAssetName = 'SHA256SUMS.txt',
  fetchText,
}) {
  // Tier 1: GitHub native asset.digest
  if (typeof asset?.digest === 'string') {
    const digestMatch = asset.digest.trim().match(/^sha256:([0-9a-f]{64})$/i)
    if (digestMatch) {
      return { sha256: digestMatch[1].toLowerCase(), source: 'github-digest' }
    }
  }

  // Tier 2: Sibling SHA256SUMS.txt asset
  if (checksumAssetName && Array.isArray(release?.assets) && typeof fetchText === 'function') {
    const checksumAsset = release.assets.find(
      item => typeof item?.name === 'string' && item.name.toLowerCase() === checksumAssetName.toLowerCase()
    )
    if (checksumAsset && typeof checksumAsset.browser_download_url === 'string') {
      const checksumsText = await fetchText(checksumAsset.browser_download_url, MAX_CHECKSUM_FILE_BYTES)
      if (checksumsText) {
        const parsed = parseSha256FromChecksumsText(checksumsText, asset.name)
        if (parsed) {
          return { sha256: parsed, source: 'checksum-asset' }
        }
      }
    }
  }

  // Tier 3: Release body or pinned fallback (only when tag matches pinned version)
  const fromBody = parseSha256FromReleaseBody(release?.body, asset?.name || '')
  if (fromBody) {
    return { sha256: fromBody, source: 'release-body' }
  }

  if (
    typeof fallbackVersion === 'string' &&
    typeof fallbackSha256 === 'string' &&
    SHA256_HEX_RE.test(fallbackSha256) &&
    typeof release?.tag_name === 'string' &&
    release.tag_name.trim().toLowerCase() === fallbackVersion.trim().toLowerCase()
  ) {
    return { sha256: fallbackSha256.toLowerCase(), source: 'pinned-fallback' }
  }

  return { sha256: null, source: null }
}

/**
 * Performs a bounded HTTP(S) GET request via Electron's `net.request` (honoring proxy, zero session cookies,
 * validated manual redirects).
 * @param {{
 *   net: import('electron').Net,
 *   session: typeof import('electron').session,
 *   url: string,
 *   headers?: Record<string, string>,
 *   maxBytes?: number,
 *   timeoutMs?: number
 * }} params
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: Buffer }>}
 */
export function performValidatedNetGet({
  net,
  session,
  url,
  headers = {},
  maxBytes = MAX_API_RESPONSE_BYTES,
  timeoutMs = API_TIMEOUT_MS,
}) {
  const initialUrl = parseAllowedModelDownloadUrl(url)
  if (initialUrl === null) {
    return Promise.reject(new Error(`Blocked unsafe URL: ${String(url)}`))
  }

  /**
   * @param {URL} currentUrl
   * @param {number} hop
   */
  const attemptHop = (currentUrl, hop) => new Promise((resolve, reject) => {
    const req = net.request({
      method: 'GET',
      url: currentUrl.href,
      session: session.defaultSession,
      useSessionCookies: false,
      redirect: 'manual',
    })

    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string' && value.length > 0) {
        req.setHeader(key, value)
      }
    }

    let settled = false
    let receivedBytes = 0
    /** @type {Buffer[]} */
    const chunks = []
    let timer = null

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }

    const fail = (err) => {
      if (settled) { return }
      settled = true
      cleanup()
      try { req.abort() } catch {}
      reject(err)
    }

    timer = setTimeout(() => {
      fail(new Error('Network request timed out'))
    }, timeoutMs)

    req.on('redirect', (_statusCode, _method, redirectUrl) => {
      if (settled) { return }
      settled = true
      cleanup()
      try { req.abort() } catch {}

      if (hop >= MAX_REDIRECT_HOPS) {
        reject(new Error('Too many redirects'))
        return
      }

      const resolved = redirectUrl ? URL.parse(redirectUrl, currentUrl.href) : null
      const allowedNext = resolved ? parseAllowedModelDownloadUrl(resolved.href) : null
      if (allowedNext === null) {
        reject(new Error('Blocked unsafe redirect URL'))
        return
      }

      attemptHop(allowedNext, hop + 1).then(resolve, reject)
    })

    req.on('response', (response) => {
      if (settled) { return }

      /** @type {Record<string, string>} */
      const normalizedHeaders = {}
      if (response.headers && typeof response.headers === 'object') {
        for (const [k, v] of Object.entries(response.headers)) {
          normalizedHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v ?? '')
        }
      }

      response.on('data', (chunk) => {
        if (settled) { return }
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        receivedBytes += buf.length
        if (receivedBytes > maxBytes) {
          fail(new Error('Response exceeds maximum allowed size'))
          return
        }
        chunks.push(buf)
      })

      response.on('end', () => {
        if (settled) { return }
        settled = true
        cleanup()
        resolve({
          status: response.statusCode,
          headers: normalizedHeaders,
          body: Buffer.concat(chunks),
        })
      })

      response.on('error', (err) => {
        fail(err)
      })
    })

    req.on('error', (err) => {
      fail(err)
    })

    req.end()
  })

  return attemptHop(initialUrl, 0)
}

/**
 * Validates `sensevoice_cmvn.json` structure for SponsorSkipperNet.
 * @param {Map<string, Buffer>} fileMap
 */
export function validateSponsorSkipperFiles(fileMap) {
  const cmvnBuf = fileMap.get('sensevoice_cmvn.json')
  if (!Buffer.isBuffer(cmvnBuf)) {
    throw new Error('Missing sensevoice_cmvn.json')
  }

  let parsed
  try {
    parsed = JSON.parse(cmvnBuf.toString('utf8'))
  } catch {
    throw new Error('Invalid sensevoice_cmvn.json: failed to parse JSON')
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray(parsed.cmvn) ||
    parsed.cmvn.length !== 2 ||
    !Array.isArray(parsed.cmvn[0]) ||
    !Array.isArray(parsed.cmvn[1]) ||
    parsed.cmvn[0].length === 0 ||
    parsed.cmvn[0].length !== parsed.cmvn[1].length
  ) {
    throw new Error('Invalid sensevoice_cmvn.json: unexpected CMVN structure')
  }
}

/**
 * Validates Framegen engine + FlyHigh/TinySR runtime & weight files.
 * @param {Map<string, Buffer>} fileMap
 */
export function validateFramegenFiles(fileMap) {
  const wasmBuf = fileMap.get('flyhigh_web_bg.wasm')
  if (
    !Buffer.isBuffer(wasmBuf) ||
    wasmBuf.length < 8 ||
    wasmBuf[0] !== 0x00 ||
    wasmBuf[1] !== 0x61 ||
    wasmBuf[2] !== 0x73 ||
    wasmBuf[3] !== 0x6d
  ) {
    throw new Error('Invalid flyhigh_web_bg.wasm: missing WebAssembly magic header')
  }

  const jsBuf = fileMap.get('flyhigh_web.js')
  if (!Buffer.isBuffer(jsBuf) || jsBuf.length < 64) {
    throw new Error('Invalid flyhigh_web.js: unexpected JS runtime payload')
  }

  const jsonFiles = ['graph2.json', 'graph2s.json', 'flyhighfg2.json', 'flyhighfg2s.json', 'rt_sr.json']
  for (const name of jsonFiles) {
    const buf = fileMap.get(name)
    if (!Buffer.isBuffer(buf)) {
      throw new Error(`Missing ${name}`)
    }
    let parsed
    try {
      parsed = JSON.parse(buf.toString('utf8'))
    } catch {
      throw new Error(`Invalid ${name}: failed to parse JSON`)
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error(`Invalid ${name}: expected JSON object`)
    }
  }
}

export const SSN_MODEL_VERSION = 'v1.6.0'
export const SSN_OFFICIAL_MODEL_URL = 'https://github.com/std-microblock/SponsorSkipperNet/releases/download/v1.6.0/sponsorskippernet-models-1.6.0.zip'
export const SSN_OFFICIAL_MODEL_SHA256 = '084f03483654e12e7b09f612a277b9f48e2a016897cda948474d0c21eac75ba6'
export const SSN_REQUIRED_MODEL_FILES = Object.freeze([
  'sensevoice_encoder.onnx',
  'sponsor_head.onnx',
  'sensevoice_cmvn.json',
])

export const SSN_MODEL_SPEC = Object.freeze({
  id: 'sponsorskippernet',
  displayName: 'SponsorSkipperNet',
  userDataSubdir: 'sponsorskippernet',
  repo: 'std-microblock/SponsorSkipperNet',
  fallbackVersion: SSN_MODEL_VERSION,
  fallbackUrl: SSN_OFFICIAL_MODEL_URL,
  fallbackSha256: SSN_OFFICIAL_MODEL_SHA256,
  assetPattern: /^sponsorskippernet-models-.*\.zip$/i,
  checksumAssetName: 'SHA256SUMS.txt',
  supportedMajorVersion: 1,
  license: 'MIT',
  requiredFiles: SSN_REQUIRED_MODEL_FILES,
  dialogExtensions: ['zip', 'onnx', 'json'],
  maxArchiveBytes: DEFAULT_MAX_ARCHIVE_BYTES,
  maxFileBytes: DEFAULT_MAX_FILE_BYTES,
  validateFiles: validateSponsorSkipperFiles,
})

export const FRAMEGEN_MODEL_VERSION = 'v2.6.3'
export const FRAMEGEN_OFFICIAL_MODEL_URL = 'https://github.com/MONZikWasTaken/Framegen/releases/download/v2.6.3/framegen-chrome.zip'
export const FRAMEGEN_OFFICIAL_MODEL_SHA256 = '655d326e5430f0c7de474c67ecb14403a8ad6af4a2608ec4cfd03ba8597bee4a'
export const FRAMEGEN_REQUIRED_MODEL_FILES = Object.freeze([
  'flyhigh_web.js',
  'flyhigh_web_bg.wasm',
  'graph2.json',
  'graph2s.json',
  'flyhighfg2.json',
  'flyhighfg2.bin',
  'flyhighfg2s.json',
  'flyhighfg2s.bin',
  'rt_sr.json',
  'rt_sr.bin',
  'WEIGHTS_LICENSE.md',
])

export const FRAMEGEN_MODEL_SPEC = Object.freeze({
  id: 'framegen',
  displayName: 'Framegen',
  userDataSubdir: 'framegen',
  repo: 'MONZikWasTaken/Framegen',
  fallbackVersion: FRAMEGEN_MODEL_VERSION,
  fallbackUrl: FRAMEGEN_OFFICIAL_MODEL_URL,
  fallbackSha256: FRAMEGEN_OFFICIAL_MODEL_SHA256,
  assetPattern: /^framegen-chrome\.zip$/i,
  checksumAssetName: null,
  supportedMajorVersion: 2,
  license: 'Apache-2.0 (engine) / CC BY-NC 4.0 (weights)',
  requiredFiles: FRAMEGEN_REQUIRED_MODEL_FILES,
  dialogExtensions: ['zip', 'wasm', 'js', 'json', 'bin', 'md'],
  maxArchiveBytes: DEFAULT_MAX_ARCHIVE_BYTES,
  maxFileBytes: DEFAULT_MAX_FILE_BYTES,
  validateFiles: validateFramegenFiles,
})

/**
 * Creates a unified main-process GitHub Releases model manager with:
 * - Atomic `meta.json` persistence
 * - `userData`-over-`bundled` precedence (so OTA updates override bundled weights)
 * - `checkForUpdate()` with ETag + 6h cache & 3-tier fail-closed SHA-256 verification
 * - Streaming proxy-aware `download()`, `importLocal()`, `deleteModel()`, `readFile()`, `getStatus()`
 *
 * @param {typeof SSN_MODEL_SPEC | typeof FRAMEGEN_MODEL_SPEC} spec
 * @param {{
 *   app: import('electron').App,
 *   dialog: import('electron').Dialog,
 *   net: import('electron').Net,
 *   session: typeof import('electron').session,
 *   getBundledDir?: () => string | null,
 *   broadcastProgress?: (progress: ModelProgress) => void
 * }} deps
 */
export function createGithubModelManager(spec, {
  app,
  dialog,
  net,
  session,
  getBundledDir,
  broadcastProgress,
}) {
  const allowedFileSet = new Set(spec.requiredFiles)
  const maxArchiveBytes = spec.maxArchiveBytes || DEFAULT_MAX_ARCHIVE_BYTES
  const maxFileBytes = spec.maxFileBytes || DEFAULT_MAX_FILE_BYTES
  const releasesLatestUrl = `https://api.github.com/repos/${spec.repo}/releases/latest`

  let isDownloading = false
  let modificationPending = false

  // Reserve the operation before awaiting release metadata or a native dialog.
  function exclusive(action) {
    return async (...args) => {
      if (modificationPending) {
        return { ok: false, error: 'Another model operation is in progress' }
      }
      modificationPending = true
      try {
        return await action(...args)
      } finally {
        modificationPending = false
      }
    }
  }

  function getUserModelDir() {
    return path.join(app.getPath('userData'), 'models', spec.userDataSubdir)
  }

  function resolveBundledDir() {
    if (typeof getBundledDir !== 'function') {
      return null
    }
    const dir = getBundledDir()
    return typeof dir === 'string' && dir.length > 0 ? dir : null
  }

  function isAllowedFilename(filename) {
    return typeof filename === 'string' && allowedFileSet.has(filename)
  }

  function getUserAgent() {
    const version = typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.0'
    return `FreeMikuFans/${version}`
  }

  /**
   * @param {ModelProgress} progress
   */
  function emitProgress(progress) {
    if (typeof broadcastProgress === 'function') {
      broadcastProgress(progress)
    }
  }

  /**
   * Reads `meta.json` in `dirPath` if present and valid.
   * @param {string} dirPath
   * @returns {Promise<Record<string, any> | null>}
   */
  async function readMetaJson(dirPath) {
    try {
      const raw = await asyncFs.readFile(path.join(dirPath, META_FILENAME), 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        return parsed
      }
    } catch {
      // meta.json missing or unreadable (legacy install)
    }
    return null
  }

  /**
   * Inspects a directory for all required files.
   * @param {string} dirPath
   */
  async function inspectModelDirectory(dirPath) {
    /** @type {Record<string, { exists: boolean, size: number }>} */
    const files = {}
    let allPresent = true
    let totalBytes = 0

    const meta = await readMetaJson(dirPath)
    // Legacy mirror installs recorded a self-computed digest even when there
    // was no trusted value to compare it with. Keep those files on disk, but
    // require a verified reinstall unless the archive matches our built-in pin.
    if (meta?.source === 'custom-mirror' && meta.sha256 !== spec.fallbackSha256 &&
        meta.verification !== 'pinned-sha256' && meta.verification !== 'github-release-sha256') {
      allPresent = false
    }
    for (const filename of spec.requiredFiles) {
      const filePath = path.join(dirPath, filename)
      try {
        const stat = await asyncFs.stat(filePath)
        const expectedSize = meta?.files?.[filename]?.size
        const exists = stat.isFile() && stat.size > 0 && stat.size <= maxFileBytes &&
          (expectedSize == null || expectedSize === stat.size)
        const size = exists ? stat.size : 0
        files[filename] = { exists, size }
        if (exists) {
          totalBytes += size
        } else {
          allPresent = false
        }
      } catch {
        files[filename] = { exists: false, size: 0 }
        allPresent = false
      }
    }

    return { allPresent, totalBytes, files, meta: allPresent ? meta : null }
  }

  /**
   * Resolves the active model source with `userData`-over-`bundled` precedence so OTA updates
   * always take precedence over bundled weights (unless bundled is strictly newer semver).
   */
  async function resolveActiveInstallation() {
    const userDir = getUserModelDir()
    const userCheck = await inspectModelDirectory(userDir)
    // Older local imports of framegen-chrome.zip had no version in the filename.
    const userVersion = userCheck.meta?.sha256 === spec.fallbackSha256
      ? spec.fallbackVersion
      : userCheck.meta?.version || spec.fallbackVersion

    const bundledDir = resolveBundledDir()
    const bundledCheck = bundledDir ? await inspectModelDirectory(bundledDir) : null
    const bundledVersion = typeof bundledCheck?.meta?.version === 'string' && bundledCheck.meta.version.trim().length > 0
      ? bundledCheck.meta.version.trim()
      : spec.fallbackVersion

    if (userCheck.allPresent) {
      const bundledStrictlyNewer = Boolean(
        bundledCheck?.allPresent && compareSemver(bundledVersion, userVersion) > 0
      )
      if (!bundledStrictlyNewer) {
        return {
          installed: true,
          source: /** @type {'userData'} */ ('userData'),
          dir: userDir,
          version: userVersion,
          check: userCheck,
        }
      }
    }

    if (bundledDir && bundledCheck?.allPresent) {
      return {
        installed: true,
        source: /** @type {'bundled'} */ ('bundled'),
        dir: bundledDir,
        version: bundledVersion,
        check: bundledCheck,
      }
    }

    return {
      installed: false,
      source: null,
      dir: userDir,
      version: spec.fallbackVersion,
      check: userCheck,
    }
  }

  /**
   * Returns current installation status (`userData` preferred over `bundled`).
   * @returns {Promise<ModelStatus>}
   */
  async function getStatus() {
    const active = await withModelDirectory(getUserModelDir(), resolveActiveInstallation)
    const meta = active.check.meta
    return {
      installed: active.installed,
      source: active.source,
      version: active.version,
      dir: active.dir,
      totalBytes: active.check.totalBytes,
      files: active.check.files,
      downloading: isDownloading,
      officialUrl: spec.fallbackUrl,
      installedAt: typeof meta?.installedAt === 'string' ? meta.installedAt : null,
      sha256: typeof meta?.sha256 === 'string' ? meta.sha256 : null,
      license: typeof meta?.license === 'string' ? meta.license : spec.license,
    }
  }

  /**
   * Reads persisted update-check ETag cache.
   */
  async function readUpdateCache() {
    try {
      const raw = await asyncFs.readFile(path.join(getUserModelDir(), UPDATE_CACHE_FILENAME), 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        return parsed
      }
    } catch {
      // Cache absent or corrupt
    }
    return null
  }

  /**
   * Writes update-check cache atomically without disturbing model files.
   * @param {Record<string, any>} cacheObj
   */
  async function writeUpdateCache(cacheObj) {
    try {
      const userDir = getUserModelDir()
      await withModelDirectory(userDir, async () => {
        await asyncFs.mkdir(userDir, { recursive: true })
        const cachePath = path.join(userDir, UPDATE_CACHE_FILENAME)
        const tmpPath = `${cachePath}.tmp-${Date.now()}`
        await asyncFs.writeFile(tmpPath, JSON.stringify(cacheObj, null, 2), 'utf8')
        await asyncFs.rename(tmpPath, cachePath)
      })
    } catch {
      // Non-fatal cache write failure
    }
  }

  /**
   * Converts a GitHub release object + resolved SHA-256 into a `ModelUpdateCheckResult`.
   * @param {any} release
   * @param {ModelStatus} status
   * @param {string} checkedAt
   * @param {boolean} fromCache
   * @param {string | null} cachedSha256
   * @returns {Promise<ModelUpdateCheckResult>}
   */
  async function buildUpdateResultFromRelease(release, status, checkedAt, fromCache, cachedSha256 = null) {
    let currentVersion = status.installed ? status.version : null
    const latestVersion = typeof release?.tag_name === 'string' ? release.tag_name.trim() : null
    const releaseUrl = typeof release?.html_url === 'string' ? release.html_url : null
    const publishedAt = typeof release?.published_at === 'string' ? release.published_at : null

    const assets = Array.isArray(release?.assets) ? release.assets : []
    const asset = assets.find(item => typeof item?.name === 'string' && spec.assetPattern.test(item.name)) || null
    const downloadUrl = typeof asset?.browser_download_url === 'string' ? asset.browser_download_url : null
    const assetName = typeof asset?.name === 'string' ? asset.name : null
    const assetSize = typeof asset?.size === 'number' && Number.isFinite(asset.size) ? asset.size : 0

    if (!latestVersion || !asset || !downloadUrl) {
      return {
        ok: false,
        currentVersion,
        latestVersion,
        updateAvailable: false,
        compatible: false,
        compatibilityReason: 'missing_release_asset',
        releaseUrl,
        downloadUrl: null,
        sha256: null,
        assetName: null,
        assetSize: 0,
        publishedAt,
        checkedAt,
        fromCache,
        error: `Latest ${spec.displayName} release does not contain a matching archive asset`,
      }
    }

    let sha256 = cachedSha256 && SHA256_HEX_RE.test(cachedSha256) ? cachedSha256.toLowerCase() : null
    if (!sha256) {
      const resolved = await resolveReleaseAssetSha256(release, asset, {
        fallbackVersion: spec.fallbackVersion,
        fallbackSha256: spec.fallbackSha256,
        checksumAssetName: spec.checksumAssetName,
        fetchText: async (textUrl, maxBytes) => {
          try {
            const res = await performValidatedNetGet({
              net,
              session,
              url: textUrl,
              headers: { 'User-Agent': getUserAgent() },
              maxBytes,
            })
            return res.status >= 200 && res.status < 300 ? res.body.toString('utf8') : null
          } catch {
            return null
          }
        },
      })
      sha256 = resolved.sha256
    }

    if (!sha256) {
      return {
        ok: false,
        currentVersion,
        latestVersion,
        updateAvailable: false,
        compatible: false,
        compatibilityReason: 'missing_sha256_digest',
        releaseUrl,
        downloadUrl,
        sha256: null,
        assetName,
        assetSize,
        publishedAt,
        checkedAt,
        fromCache,
        error: `Upstream ${spec.displayName} release ${latestVersion} is missing a verifiable SHA-256 digest`,
      }
    }

    const latestParsed = parseSemver(latestVersion)
    const compatible = latestParsed?.major === spec.supportedMajorVersion
    const compatibilityReason = compatible ? null : 'major_version_mismatch'
    if (status.installed && status.sha256 === sha256) {
      currentVersion = latestVersion
    }
    const updateAvailable = compatible && (
      !status.installed || !parseSemver(currentVersion) || compareSemver(latestVersion, currentVersion) > 0
    )

    return {
      ok: true,
      currentVersion,
      latestVersion,
      updateAvailable,
      compatible,
      compatibilityReason,
      releaseUrl,
      downloadUrl,
      sha256,
      assetName,
      assetSize,
      publishedAt,
      checkedAt,
      fromCache,
    }
  }

  /**
   * Checks GitHub Releases for the latest model version using ETag + 6h cache.
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<ModelUpdateCheckResult>}
   */
  async function checkForUpdate(options = {}) {
    const force = Boolean(options?.force)
    const status = await getStatus()
    const currentVersion = status.installed ? status.version : null
    const now = Date.now()
    const nowIso = new Date(now).toISOString()

    const cached = await withModelDirectory(getUserModelDir(), readUpdateCache)
    if (
      !force &&
      cached?.release &&
      typeof cached.checkedAtMs === 'number' &&
      now - cached.checkedAtMs < UPDATE_CACHE_TTL_MS
    ) {
      return await buildUpdateResultFromRelease(
        cached.release,
        status,
        typeof cached.checkedAt === 'string' ? cached.checkedAt : nowIso,
        true,
        typeof cached.sha256 === 'string' ? cached.sha256 : null
      )
    }

    /** @type {Record<string, string>} */
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': getUserAgent(),
      'X-GitHub-Api-Version': '2022-11-28',
    }
    if (typeof cached?.etag === 'string' && cached.etag.length > 0) {
      headers['If-None-Match'] = cached.etag
    }

    try {
      const response = await performValidatedNetGet({
        net,
        session,
        url: releasesLatestUrl,
        headers,
        maxBytes: MAX_API_RESPONSE_BYTES,
      })

      if (response.status === 304 && cached?.release) {
        const refreshedResult = await buildUpdateResultFromRelease(
          cached.release,
          status,
          nowIso,
          true,
          typeof cached.sha256 === 'string' ? cached.sha256 : null
        )
        await writeUpdateCache({
          ...cached,
          checkedAt: nowIso,
          checkedAtMs: now,
          sha256: refreshedResult.sha256 || cached.sha256 || null,
        })
        return refreshedResult
      }

      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          compatible: false,
          compatibilityReason: null,
          releaseUrl: null,
          downloadUrl: null,
          sha256: null,
          assetName: null,
          assetSize: 0,
          publishedAt: null,
          checkedAt: nowIso,
          fromCache: false,
          error: `GitHub API returned HTTP ${response.status}`,
        }
      }

      const release = JSON.parse(response.body.toString('utf8'))
      const result = await buildUpdateResultFromRelease(
        release,
        status,
        nowIso,
        false
      )

      if (result.ok) {
        await writeUpdateCache({
          etag: response.headers.etag || null,
          checkedAt: nowIso,
          checkedAtMs: now,
          sha256: result.sha256,
          release: {
            tag_name: release.tag_name,
            html_url: release.html_url,
            published_at: release.published_at,
            body: release.body,
            assets: Array.isArray(release.assets)
              ? release.assets.map(a => ({
                  name: a.name,
                  size: a.size,
                  digest: a.digest,
                  browser_download_url: a.browser_download_url,
                }))
              : [],
          },
        })
      }

      return result
    } catch (err) {
      return {
        ok: false,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        compatible: false,
        compatibilityReason: null,
        releaseUrl: null,
        downloadUrl: null,
        sha256: null,
        assetName: null,
        assetSize: 0,
        publishedAt: null,
        checkedAt: nowIso,
        fromCache: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  /**
   * Streams an HTTP(S) download via Electron's `net.request` (honoring proxy, following validated HTTPS redirects)
   * into `partPath`. The caller verifies the exact bytes passed to the ZIP parser.
   * @param {URL} initialUrl
   * @param {string} partPath
   * @returns {Promise<{ receivedBytes: number, totalBytes: number }>}
   */
  function streamDownloadToPartFile(initialUrl, partPath) {
    /**
     * @param {URL} currentUrl
     * @param {number} hop
     */
    const attemptHop = (currentUrl, hop) => new Promise((resolve, reject) => {
      const req = net.request({
        method: 'GET',
        url: currentUrl.href,
        session: session.defaultSession,
        useSessionCookies: false,
        redirect: 'manual',
        priority: 'highest',
      })

      req.setHeader('User-Agent', getUserAgent())

      let settled = false
      let writeStream = null
      let receivedBytes = 0
      let totalBytes = 0
      let lastProgressAt = 0
      let idleTimer = null

      const cleanupTimer = () => {
        if (idleTimer !== null) {
          clearTimeout(idleTimer)
          idleTimer = null
        }
      }

      const fail = (err) => {
        if (settled) { return }
        settled = true
        cleanupTimer()
        try { req.abort() } catch {}
        if (writeStream) {
          try { writeStream.destroy() } catch {}
        }
        reject(err)
      }

      const resetIdleTimer = () => {
        cleanupTimer()
        idleTimer = setTimeout(() => {
          fail(new Error('Model download timed out waiting for data'))
        }, DOWNLOAD_IDLE_TIMEOUT_MS)
      }

      resetIdleTimer()

      req.on('redirect', (_statusCode, _method, redirectUrl) => {
        if (settled) { return }
        settled = true
        cleanupTimer()
        try { req.abort() } catch {}

        if (hop >= MAX_REDIRECT_HOPS) {
          reject(new Error('Too many redirects while downloading model'))
          return
        }

        const resolved = redirectUrl ? URL.parse(redirectUrl, currentUrl.href) : null
        const allowedNext = resolved ? parseAllowedModelDownloadUrl(resolved.href) : null
        if (allowedNext === null) {
          reject(new Error('Blocked unsafe redirect URL while downloading model'))
          return
        }

        attemptHop(allowedNext, hop + 1).then(resolve, reject)
      })

      req.on('response', (response) => {
        if (settled) { return }

        const status = response.statusCode
        if (status < 200 || status >= 300) {
          fail(new Error(`Model download failed with HTTP ${status}`))
          return
        }

        const rawLength = response.headers?.['content-length']
        const lengthStr = Array.isArray(rawLength) ? rawLength[0] : rawLength
        const parsedLen = Number.parseInt(String(lengthStr || ''), 10)
        totalBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : 0

        if (totalBytes > maxArchiveBytes) {
          fail(new Error('Model archive exceeds maximum allowed size'))
          return
        }

        writeStream = createWriteStream(partPath, { flags: 'wx' })

        writeStream.on('error', (err) => {
          fail(err)
        })

        emitProgress({
          phase: 'downloading',
          receivedBytes: 0,
          totalBytes,
          percent: 0,
          message: `Downloading ${spec.displayName} archive...`,
        })

        response.on('data', (chunk) => {
          if (settled) { return }
          resetIdleTimer()

          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          receivedBytes += buf.length

          if (receivedBytes > maxArchiveBytes) {
            fail(new Error('Model archive exceeds maximum allowed size'))
            return
          }

          writeStream.write(buf)

          const now = Date.now()
          if (now - lastProgressAt >= PROGRESS_THROTTLE_MS || (totalBytes > 0 && receivedBytes >= totalBytes)) {
            lastProgressAt = now
            const percent = totalBytes > 0
              ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100))
              : 0
            emitProgress({
              phase: 'downloading',
              receivedBytes,
              totalBytes,
              percent,
              message: `Downloading ${spec.displayName} archive...`,
            })
          }
        })

        response.on('end', () => {
          if (settled) { return }
          cleanupTimer()

          writeStream.end(() => {
            if (settled) { return }
            settled = true
            resolve({
              receivedBytes,
              totalBytes: totalBytes || receivedBytes,
            })
          })
        })

        response.on('error', (err) => {
          fail(err)
        })
      })

      req.on('error', (err) => {
        fail(err)
      })

      req.end()
    })

    return attemptHop(initialUrl, 0)
  }

  /**
   * Builds per-file metadata entries with individual sizes and SHA-256 digests.
   * @param {Map<string, Buffer>} fileMap
   */
  function buildFileMetadata(fileMap) {
    /** @type {Record<string, { size: number, sha256: string }>} */
    const filesMeta = {}
    for (const filename of spec.requiredFiles) {
      const buf = fileMap.get(filename)
      if (Buffer.isBuffer(buf)) {
        filesMeta[filename] = {
          size: buf.length,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        }
      }
    }
    return filesMeta
  }

  /**
   * Downloads, verifies, and atomically extracts model files + `meta.json` into `userData/models/<id>`.
   * @param {{ url?: string, sha256?: string, version?: string, assetName?: string }} [options]
   * @returns {Promise<{ ok: boolean, status?: ModelStatus, error?: string }>}
   */
  async function download(options = {}) {
    const customUrl = typeof options?.url === 'string' ? options.url.trim() : ''
    const suppliedDigest = typeof options?.sha256 === 'string' ? options.sha256.trim().toLowerCase() : null
    const modelDir = getUserModelDir()
    const partPath = `${modelDir}.${crypto.randomUUID()}.zip.part`
    isDownloading = true
    let lastReceivedBytes = 0
    let lastTotalBytes = 0

    try {
      // Only the built-in pin or metadata obtained by this process from the
      // official release feed can authorize downloaded JS, WASM and weights.
      let release = customUrl ? null : await checkForUpdate()
      const useLatest = release?.ok && release.compatible
      const targetUrl = parseAllowedModelDownloadUrl(customUrl || (useLatest ? release.downloadUrl : spec.fallbackUrl))
      if (!targetUrl) {
        throw new Error('Invalid model download URL (must use https:// or http://localhost)')
      }
      await asyncFs.mkdir(path.dirname(modelDir), { recursive: true })
      const { receivedBytes, totalBytes } = await streamDownloadToPartFile(targetUrl, partPath)
      lastReceivedBytes = receivedBytes
      lastTotalBytes = totalBytes
      emitProgress({
        phase: 'verifying',
        receivedBytes,
        totalBytes,
        percent: 100,
        message: 'Verifying SHA-256 checksum...',
      })

      const zipBuf = await asyncFs.readFile(partPath)
      const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
      const pinned = targetUrl.href === spec.fallbackUrl || (customUrl && sha256 === spec.fallbackSha256)
      if (!pinned && !release) {
        release = await checkForUpdate()
      }
      const expected = pinned ? spec.fallbackSha256 : (release?.ok && release.compatible ? release.sha256 : null)
      if (!expected || sha256 !== expected || (suppliedDigest !== null && suppliedDigest !== expected)) {
        throw new Error('SHA-256 mismatch or missing trusted digest for this model release')
      }
      const resolvedVersion = pinned ? spec.fallbackVersion : release.latestVersion
      const sourceTag = targetUrl.href === spec.fallbackUrl || targetUrl.href === release?.downloadUrl
        ? 'github-release'
        : 'custom-mirror'
      emitProgress({
        phase: 'extracting',
        receivedBytes,
        totalBytes,
        percent: 100,
        message: `Extracting ${spec.displayName} files...`,
      })

      const extractedFiles = extractFilesFromZipBuffer(zipBuf, {
        requiredFiles: spec.requiredFiles,
        maxFileBytes,
        validateFiles: spec.validateFiles,
      })

      const meta = {
        schemaVersion: 1,
        modelId: spec.id,
        version: resolvedVersion,
        installedAt: new Date().toISOString(),
        source: sourceTag,
        sourceUrl: sourceTag === 'custom-mirror' ? null : targetUrl.href,
        verification: pinned ? 'pinned-sha256' : 'github-release-sha256',
        repo: spec.repo,
        assetName: pinned ? path.basename(spec.fallbackUrl) : release.assetName,
        sha256,
        license: spec.license,
        files: buildFileMetadata(extractedFiles),
      }

      await installFilesAtomically(modelDir, extractedFiles, {
        requiredFiles: spec.requiredFiles,
        meta,
        validateFiles: spec.validateFiles,
      })

      isDownloading = false
      const status = await getStatus()

      emitProgress({
        phase: 'done',
        receivedBytes,
        totalBytes,
        percent: 100,
        message: `${spec.displayName} files installed`,
      })

      return { ok: true, status }
    } catch (err) {
      isDownloading = false
      const message = err instanceof Error ? err.message : String(err)
      emitProgress({
        phase: 'error',
        receivedBytes: lastReceivedBytes,
        totalBytes: lastTotalBytes,
        percent: 0,
        message,
      })
      return { ok: false, error: message }
    } finally {
      isDownloading = false
      await asyncFs.rm(partPath, { force: true }).catch(() => {})
    }
  }

  /**
   * Reads all required files from a local directory (also checking nested `engine/`, `assets/`,
   * `extension/engine/`, `extension/assets/` subdirectories for unpacked extension folders).
   * @param {string} sourceDir
   * @returns {Promise<Map<string, Buffer>>}
   */
  async function readModelFilesFromDirectory(sourceDir) {
    /** @type {Map<string, Buffer>} */
    const fileMap = new Map()
    const searchDirs = [
      sourceDir,
      path.join(sourceDir, 'engine'),
      path.join(sourceDir, 'assets'),
      path.join(sourceDir, 'rt'),
      path.join(sourceDir, 'extension', 'engine'),
      path.join(sourceDir, 'extension', 'assets'),
      path.join(sourceDir, 'extension', 'rt'),
    ]

    const missing = []
    for (const filename of spec.requiredFiles) {
      let foundBuf = null
      for (const dir of searchDirs) {
        const filePath = path.join(dir, filename)
        try {
          const stat = await asyncFs.stat(filePath)
          if (stat.isFile() && stat.size > 0 && stat.size <= maxFileBytes) {
            foundBuf = await asyncFs.readFile(filePath)
            break
          }
        } catch {
          // Try next search dir
        }
      }
      if (foundBuf) {
        fileMap.set(filename, foundBuf)
      } else {
        missing.push(filename)
      }
    }

    if (missing.length > 0) {
      throw new Error(`Folder is missing required model files: ${missing.join(', ')}`)
    }

    if (typeof spec.validateFiles === 'function') {
      spec.validateFiles(fileMap)
    }

    return fileMap
  }

  /**
   * Opens a native dialog to import model files from a `.zip` archive or local folder.
   * @param {import('electron').BrowserWindow | null} [parentWindow]
   * @param {{ mode?: 'auto' | 'zip' | 'folder' }} [options]
   * @returns {Promise<{ ok: boolean, canceled?: boolean, status?: ModelStatus, error?: string }>}
   */
  async function importLocal(parentWindow = null, options = {}) {
    const mode = options?.mode === 'folder' || options?.mode === 'zip' ? options.mode : 'auto'

    /** @type {import('electron').OpenDialogOptions} */
    let dialogOptions
    if (mode === 'folder') {
      dialogOptions = {
        properties: ['openDirectory'],
      }
    } else if (mode === 'zip') {
      dialogOptions = {
        properties: ['openFile'],
        filters: [
          { name: `${spec.displayName} Archive (.zip)`, extensions: ['zip'] },
        ],
      }
    } else if (process.platform === 'darwin') {
      dialogOptions = {
        properties: ['openFile', 'openDirectory'],
        filters: [
          { name: `${spec.displayName} Files`, extensions: spec.dialogExtensions },
        ],
      }
    } else {
      dialogOptions = {
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: `${spec.displayName} Files`, extensions: spec.dialogExtensions },
        ],
      }
    }

    const dialogResult = parentWindow
      ? await dialog.showOpenDialog(parentWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)

    if (dialogResult.canceled || !Array.isArray(dialogResult.filePaths) || dialogResult.filePaths.length === 0) {
      return { ok: false, canceled: true }
    }

    try {
      const selectedPaths = dialogResult.filePaths
      const firstPath = selectedPaths[0]
      const firstStat = await asyncFs.stat(firstPath)

      emitProgress({
        phase: 'extracting',
        receivedBytes: 0,
        totalBytes: 0,
        percent: 50,
        message: `Importing local ${spec.displayName} files...`,
      })

      /** @type {Map<string, Buffer>} */
      let fileMap
      let archiveSha256 = null
      if (firstStat.isDirectory()) {
        fileMap = await readModelFilesFromDirectory(firstPath)
      } else if (selectedPaths.length === 1 && firstPath.toLowerCase().endsWith('.zip')) {
        if (firstStat.size > maxArchiveBytes) {
          throw new Error('Selected ZIP archive exceeds maximum allowed size')
        }
        const zipBuf = await asyncFs.readFile(firstPath)
        archiveSha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
        fileMap = extractFilesFromZipBuffer(zipBuf, {
          requiredFiles: spec.requiredFiles,
          maxFileBytes,
          validateFiles: spec.validateFiles,
        })
      } else {
        fileMap = new Map()
        for (const selectedPath of selectedPaths) {
          const baseName = path.basename(selectedPath)
          if (allowedFileSet.has(baseName) && !fileMap.has(baseName)) {
            const st = await asyncFs.stat(selectedPath)
            if (st.isFile() && st.size > 0 && st.size <= maxFileBytes) {
              fileMap.set(baseName, await asyncFs.readFile(selectedPath))
            }
          }
        }

        if (fileMap.size < spec.requiredFiles.length) {
          const siblingDir = path.dirname(firstPath)
          const dirMap = await readModelFilesFromDirectory(siblingDir)
          for (const [name, buf] of dirMap.entries()) {
            if (!fileMap.has(name)) {
              fileMap.set(name, buf)
            }
          }
        }
      }

      const combinedHash = crypto.createHash('sha256')
      for (const filename of spec.requiredFiles) {
        const buf = fileMap.get(filename)
        if (buf) {
          combinedHash.update(filename)
          combinedHash.update(buf)
        }
      }
      const combinedDigest = combinedHash.digest('hex')

      const versionMatch = path.basename(firstPath).match(/v?(\d+\.\d+\.\d+)/i)
      const cached = archiveSha256 ? await withModelDirectory(getUserModelDir(), readUpdateCache) : null
      let inferredVersion = versionMatch ? `v${versionMatch[1]}` : `local-${combinedDigest.slice(0, 8)}`
      if (archiveSha256 === spec.fallbackSha256) {
        inferredVersion = spec.fallbackVersion
      } else if (archiveSha256 && archiveSha256 === cached?.sha256 && parseSemver(cached.release?.tag_name)) {
        inferredVersion = cached.release.tag_name
      }

      const meta = {
        schemaVersion: 1,
        modelId: spec.id,
        version: inferredVersion,
        installedAt: new Date().toISOString(),
        source: 'local-import',
        sourceUrl: null,
        repo: spec.repo,
        assetName: path.basename(firstPath),
        sha256: archiveSha256 || combinedDigest,
        license: spec.license,
        files: buildFileMetadata(fileMap),
      }

      await installFilesAtomically(getUserModelDir(), fileMap, {
        requiredFiles: spec.requiredFiles,
        meta,
        validateFiles: spec.validateFiles,
      })

      const status = await getStatus()

      emitProgress({
        phase: 'done',
        receivedBytes: status.totalBytes,
        totalBytes: status.totalBytes,
        percent: 100,
        message: `${spec.displayName} files imported`,
      })

      return { ok: true, status }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      emitProgress({
        phase: 'error',
        receivedBytes: 0,
        totalBytes: 0,
        percent: 0,
        message,
      })
      return { ok: false, error: message }
    }
  }

  /**
   * Removes userData model directory cleanly.
   * @returns {Promise<{ ok: boolean, status?: ModelStatus, error?: string }>}
   */
  async function deleteModel() {
    try {
      const modelDir = getUserModelDir()
      await withModelDirectory(modelDir, async (backupDir) => {
        await asyncFs.rm(backupDir, { recursive: true, force: true })
        await asyncFs.rm(modelDir, { recursive: true, force: true })
      })
      const status = await getStatus()
      return { ok: true, status }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, error: message }
    }
  }

  /**
   * Reads a strictly whitelisted model file as an exact-sized `Uint8Array`,
   * honoring `userData`-over-`bundled` precedence.
   * @param {unknown} filename
   * @returns {Promise<Uint8Array | null>}
   */
  async function readFile(filename) {
    if (!isAllowedFilename(filename)) {
      return null
    }

    return await withModelDirectory(getUserModelDir(), async () => {
      const active = await resolveActiveInstallation()
      if (!active.installed) { return null }
      try {
        const buf = await asyncFs.readFile(path.join(active.dir, filename))
        const expected = active.check.meta?.files?.[filename]?.sha256
        if (expected && crypto.createHash('sha256').update(buf).digest('hex') !== expected) {
          return null
        }
        return new Uint8Array(buf)
      } catch {
        return null
      }
    })
  }

  const downloadModels = exclusive(download)
  const importModels = exclusive(importLocal)
  const deleteModels = exclusive(deleteModel)
  return {
    spec,
    isAllowedFilename,
    getStatus,
    checkForUpdate,
    download: downloadModels,
    downloadModels,
    importLocal: importModels,
    importModels,
    deleteModel: deleteModels,
    deleteModels,
    readFile,
  }
}
