import crypto from 'crypto'
import { createWriteStream } from 'fs'
import asyncFs from 'fs/promises'
import path from 'path'
import { crc32, inflateRawSync } from 'zlib'

export const SSN_MODEL_VERSION = 'v1.6.0'
export const SSN_OFFICIAL_MODEL_URL = 'https://github.com/std-microblock/SponsorSkipperNet/releases/download/v1.6.0/sponsorskippernet-models-1.6.0.zip'
export const SSN_OFFICIAL_MODEL_SHA256 = '084f03483654e12e7b09f612a277b9f48e2a016897cda948474d0c21eac75ba6'

export const SSN_REQUIRED_MODEL_FILES = Object.freeze([
  'sensevoice_encoder.onnx',
  'sponsor_head.onnx',
  'sensevoice_cmvn.json',
])

const ALLOWED_MODEL_FILE_SET = new Set(SSN_REQUIRED_MODEL_FILES)

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024
const MAX_MODEL_FILE_BYTES = 128 * 1024 * 1024
const MAX_REDIRECT_HOPS = 8
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
const PROGRESS_THROTTLE_MS = 100

const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP_CD_SIGNATURE = 0x02014b50
const ZIP_LOCAL_SIGNATURE = 0x04034b50
const ZIP_MIN_EOCD_SIZE = 22
const ZIP_MAX_COMMENT_SIZE = 65535

/**
 * @typedef {'sensevoice_encoder.onnx' | 'sponsor_head.onnx' | 'sensevoice_cmvn.json'} SsnModelFilename
 */

/**
 * @typedef {{
 *   phase: 'downloading' | 'verifying' | 'extracting' | 'done' | 'error',
 *   receivedBytes: number,
 *   totalBytes: number,
 *   percent: number,
 *   message: string
 * }} SsnModelProgress
 */

/**
 * @typedef {{
 *   installed: boolean,
 *   source: 'bundled' | 'userData' | null,
 *   version: string,
 *   dir: string,
 *   totalBytes: number,
 *   files: Record<string, { exists: boolean, size: number }>,
 *   downloading: boolean,
 *   officialUrl: string
 * }} SsnModelStatus
 */

/**
 * Strictly checks whether a filename is one of the 3 allowed SponsorSkipperNet model files.
 * @param {unknown} filename
 * @returns {boolean}
 */
export function isAllowedModelFilename(filename) {
  return typeof filename === 'string' && ALLOWED_MODEL_FILE_SET.has(filename)
}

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
 * Validates a ZIP entry path against path traversal, NUL bytes, absolute paths, and Windows drive prefixes.
 * Returns normalized path segments for safe entries, or throws an Error on unsafe paths.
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
 * Validates the JSON structure of `sensevoice_cmvn.json`.
 * @param {Buffer} cmvnBuf
 */
function validateCmvnBuffer(cmvnBuf) {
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
 * Pure-Node zero-dependency ZIP central-directory parser that strictly validates all entry paths
 * against path traversal and extracts ONLY the 3 required SponsorSkipperNet model files.
 * @param {Buffer | Uint8Array} input
 * @returns {Map<string, Buffer>}
 */
export function extractModelFilesFromZipBuffer(input) {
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

    if (!ALLOWED_MODEL_FILE_SET.has(baseName) || extractedFiles.has(baseName)) {
      continue
    }

    if ((generalPurposeFlag & 0x01) !== 0) {
      throw new Error(`Encrypted ZIP entry is not supported: ${baseName}`)
    }

    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) for ${baseName}`)
    }

    if (uncompressedSize === 0 || uncompressedSize > MAX_MODEL_FILE_BYTES) {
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
      : inflateRawSync(compressedSlice, { maxOutputLength: MAX_MODEL_FILE_BYTES })

    if (extracted.length !== uncompressedSize) {
      throw new Error(`Uncompressed size mismatch for ${baseName}`)
    }

    if ((crc32(extracted) >>> 0) !== expectedCrc32) {
      throw new Error(`CRC-32 checksum mismatch for ${baseName}`)
    }

    extractedFiles.set(baseName, extracted)
  }

  const missingFiles = SSN_REQUIRED_MODEL_FILES.filter(name => !extractedFiles.has(name))
  if (missingFiles.length > 0) {
    throw new Error(`ZIP archive is missing required model files: ${missingFiles.join(', ')}`)
  }

  validateCmvnBuffer(extractedFiles.get('sensevoice_cmvn.json'))

  return extractedFiles
}

/**
 * Atomically writes all 3 required model files into `targetDir` via a sibling staging directory.
 * @param {string} targetDir
 * @param {Map<string, Buffer>} fileMap
 */
export async function installModelFilesAtomically(targetDir, fileMap) {
  for (const filename of SSN_REQUIRED_MODEL_FILES) {
    const data = fileMap.get(filename)
    if (!Buffer.isBuffer(data) || data.length === 0) {
      throw new Error(`Missing or empty model file: ${filename}`)
    }
  }

  validateCmvnBuffer(fileMap.get('sensevoice_cmvn.json'))

  await asyncFs.mkdir(targetDir, { recursive: true })
  const stagingDir = path.join(targetDir, `.staging-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  await asyncFs.mkdir(stagingDir, { recursive: true })

  try {
    for (const filename of SSN_REQUIRED_MODEL_FILES) {
      await asyncFs.writeFile(path.join(stagingDir, filename), fileMap.get(filename))
    }

    for (const filename of SSN_REQUIRED_MODEL_FILES) {
      await asyncFs.rename(path.join(stagingDir, filename), path.join(targetDir, filename))
    }
  } finally {
    await asyncFs.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Inspects a directory for the 3 required SponsorSkipperNet model files.
 * @param {string} dirPath
 * @returns {Promise<{ allPresent: boolean, totalBytes: number, files: Record<string, { exists: boolean, size: number }> }>}
 */
async function inspectModelDirectory(dirPath) {
  /** @type {Record<string, { exists: boolean, size: number }>} */
  const files = {}
  let allPresent = true
  let totalBytes = 0

  for (const filename of SSN_REQUIRED_MODEL_FILES) {
    const filePath = path.join(dirPath, filename)
    try {
      const stat = await asyncFs.stat(filePath)
      const exists = stat.isFile() && stat.size > 0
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

  return { allPresent, totalBytes, files }
}

/**
 * Reads all 3 required model files from a local directory.
 * @param {string} sourceDir
 * @returns {Promise<Map<string, Buffer>>}
 */
async function readModelFilesFromDirectory(sourceDir) {
  /** @type {Map<string, Buffer>} */
  const fileMap = new Map()
  const missing = []

  for (const filename of SSN_REQUIRED_MODEL_FILES) {
    const filePath = path.join(sourceDir, filename)
    try {
      const stat = await asyncFs.stat(filePath)
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_MODEL_FILE_BYTES) {
        missing.push(filename)
        continue
      }
      const data = await asyncFs.readFile(filePath)
      fileMap.set(filename, data)
    } catch {
      missing.push(filename)
    }
  }

  if (missing.length > 0) {
    throw new Error(`Folder is missing required model files: ${missing.join(', ')}`)
  }

  validateCmvnBuffer(fileMap.get('sensevoice_cmvn.json'))
  return fileMap
}

/**
 * Creates the main-process SponsorSkipperNet v1.6.0 on-demand model manager.
 * @param {{
 *   app: import('electron').App,
 *   dialog: import('electron').Dialog,
 *   net: import('electron').Net,
 *   session: typeof import('electron').session,
 *   getBundledDir?: () => string | null,
 *   broadcastProgress?: (progress: SsnModelProgress) => void
 * }} deps
 */
export function createSponsorSkipperModelManager({
  app,
  dialog,
  net,
  session,
  getBundledDir,
  broadcastProgress,
}) {
  let isDownloading = false

  function getUserModelDir() {
    return path.join(app.getPath('userData'), 'models', 'sponsorskippernet')
  }

  function resolveBundledDir() {
    if (typeof getBundledDir !== 'function') {
      return null
    }
    const dir = getBundledDir()
    return typeof dir === 'string' && dir.length > 0 ? dir : null
  }

  /**
   * @param {SsnModelProgress} progress
   */
  function emitProgress(progress) {
    if (typeof broadcastProgress === 'function') {
      broadcastProgress(progress)
    }
  }

  /**
   * Returns current installation status (checks bundled dir first, then userData).
   * @returns {Promise<SsnModelStatus>}
   */
  async function getStatus() {
    const bundledDir = resolveBundledDir()
    if (bundledDir) {
      const bundledCheck = await inspectModelDirectory(bundledDir)
      if (bundledCheck.allPresent) {
        return {
          installed: true,
          source: 'bundled',
          version: SSN_MODEL_VERSION,
          dir: bundledDir,
          totalBytes: bundledCheck.totalBytes,
          files: bundledCheck.files,
          downloading: isDownloading,
          officialUrl: SSN_OFFICIAL_MODEL_URL,
        }
      }
    }

    const userDir = getUserModelDir()
    const userCheck = await inspectModelDirectory(userDir)
    return {
      installed: userCheck.allPresent,
      source: userCheck.allPresent ? 'userData' : null,
      version: SSN_MODEL_VERSION,
      dir: userDir,
      totalBytes: userCheck.totalBytes,
      files: userCheck.files,
      downloading: isDownloading,
      officialUrl: SSN_OFFICIAL_MODEL_URL,
    }
  }

  /**
   * Streams an HTTP(S) download via Electron's `net.request` (honoring proxy, following validated HTTPS redirects)
   * into `partPath` while computing its SHA-256 digest.
   * @param {URL} initialUrl
   * @param {string} partPath
   * @returns {Promise<{ sha256: string, receivedBytes: number, totalBytes: number }>}
   */
  function streamDownloadToPartFile(initialUrl, partPath) {
    /**
     * @param {URL} currentUrl
     * @param {number} hop
     * @returns {Promise<{ sha256: string, receivedBytes: number, totalBytes: number }>}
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

        if (totalBytes > MAX_ARCHIVE_BYTES) {
          fail(new Error('Model archive exceeds maximum allowed size'))
          return
        }

        const hash = crypto.createHash('sha256')
        writeStream = createWriteStream(partPath)

        writeStream.on('error', (err) => {
          fail(err)
        })

        emitProgress({
          phase: 'downloading',
          receivedBytes: 0,
          totalBytes,
          percent: 0,
          message: 'Downloading SponsorSkipperNet model archive...',
        })

        response.on('data', (chunk) => {
          if (settled) { return }
          resetIdleTimer()

          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          receivedBytes += buf.length

          if (receivedBytes > MAX_ARCHIVE_BYTES) {
            fail(new Error('Model archive exceeds maximum allowed size'))
            return
          }

          hash.update(buf)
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
              message: 'Downloading SponsorSkipperNet model archive...',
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
              sha256: hash.digest('hex'),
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
   * Downloads, verifies, and atomically extracts SponsorSkipperNet v1.6.0 model files.
   * @param {{ url?: string, sha256?: string }} [options]
   * @returns {Promise<{ ok: boolean, status?: SsnModelStatus, error?: string }>}
   */
  async function downloadModels(options = {}) {
    if (isDownloading) {
      return { ok: false, error: 'Model download already in progress' }
    }

    const customUrlRaw = typeof options?.url === 'string' ? options.url.trim() : ''
    const targetUrl = customUrlRaw.length > 0
      ? parseAllowedModelDownloadUrl(customUrlRaw)
      : URL.parse(SSN_OFFICIAL_MODEL_URL)

    if (targetUrl === null) {
      return { ok: false, error: 'Invalid model download URL (must use https:// or http://localhost)' }
    }

    const isOfficialUrl = targetUrl.href === SSN_OFFICIAL_MODEL_URL
    let expectedSha256 = null
    if (isOfficialUrl) {
      expectedSha256 = SSN_OFFICIAL_MODEL_SHA256
    } else if (typeof options?.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(options.sha256.trim())) {
      expectedSha256 = options.sha256.trim().toLowerCase()
    }

    const modelDir = getUserModelDir()
    const partPath = path.join(modelDir, `.download-${Date.now()}.zip.part`)

    isDownloading = true
    let lastReceivedBytes = 0
    let lastTotalBytes = 0

    try {
      await asyncFs.mkdir(modelDir, { recursive: true })

      const { sha256, receivedBytes, totalBytes } = await streamDownloadToPartFile(targetUrl, partPath)
      lastReceivedBytes = receivedBytes
      lastTotalBytes = totalBytes

      if (expectedSha256 !== null) {
        emitProgress({
          phase: 'verifying',
          receivedBytes,
          totalBytes,
          percent: 100,
          message: 'Verifying SHA-256 checksum...',
        })

        if (sha256 !== expectedSha256) {
          throw new Error(`SHA-256 checksum mismatch (expected ${expectedSha256.slice(0, 12)}..., got ${sha256.slice(0, 12)}...)`)
        }
      }

      emitProgress({
        phase: 'extracting',
        receivedBytes,
        totalBytes,
        percent: 100,
        message: 'Extracting model files...',
      })

      const zipBuf = await asyncFs.readFile(partPath)
      const extractedFiles = extractModelFilesFromZipBuffer(zipBuf)
      await installModelFilesAtomically(modelDir, extractedFiles)

      isDownloading = false
      const status = await getStatus()

      emitProgress({
        phase: 'done',
        receivedBytes,
        totalBytes,
        percent: 100,
        message: 'SponsorSkipperNet models installed',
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
   * Opens a native dialog to import SponsorSkipperNet models from a `.zip` archive or local folder.
   * @param {import('electron').BrowserWindow | null} [parentWindow]
   * @param {{ mode?: 'auto' | 'zip' | 'folder' }} [options]
   * @returns {Promise<{ ok: boolean, canceled?: boolean, status?: SsnModelStatus, error?: string }>}
   */
  async function importModels(parentWindow = null, options = {}) {
    if (isDownloading) {
      return { ok: false, error: 'Cannot import while a download is in progress' }
    }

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
          { name: 'SponsorSkipperNet Model Archive (.zip)', extensions: ['zip'] },
        ],
      }
    } else if (process.platform === 'darwin') {
      dialogOptions = {
        properties: ['openFile', 'openDirectory'],
        filters: [
          { name: 'SponsorSkipperNet Models (.zip, .onnx, .json)', extensions: ['zip', 'onnx', 'json'] },
        ],
      }
    } else {
      dialogOptions = {
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'SponsorSkipperNet Models (.zip or model files)', extensions: ['zip', 'onnx', 'json'] },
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
        message: 'Importing local SponsorSkipperNet models...',
      })

      /** @type {Map<string, Buffer>} */
      let fileMap
      if (firstStat.isDirectory()) {
        fileMap = await readModelFilesFromDirectory(firstPath)
      } else if (selectedPaths.length === 1 && firstPath.toLowerCase().endsWith('.zip')) {
        if (firstStat.size > MAX_ARCHIVE_BYTES) {
          throw new Error('Selected ZIP archive exceeds maximum allowed size')
        }
        const zipBuf = await asyncFs.readFile(firstPath)
        fileMap = extractModelFilesFromZipBuffer(zipBuf)
      } else {
        // User selected one or more model files directly; check selected files and their parent folder
        fileMap = new Map()
        for (const selectedPath of selectedPaths) {
          const baseName = path.basename(selectedPath)
          if (ALLOWED_MODEL_FILE_SET.has(baseName) && !fileMap.has(baseName)) {
            const st = await asyncFs.stat(selectedPath)
            if (st.isFile() && st.size > 0 && st.size <= MAX_MODEL_FILE_BYTES) {
              fileMap.set(baseName, await asyncFs.readFile(selectedPath))
            }
          }
        }

        if (fileMap.size < SSN_REQUIRED_MODEL_FILES.length) {
          const siblingDir = path.dirname(firstPath)
          const dirMap = await readModelFilesFromDirectory(siblingDir)
          for (const [name, buf] of dirMap.entries()) {
            if (!fileMap.has(name)) {
              fileMap.set(name, buf)
            }
          }
        }
      }

      await installModelFilesAtomically(getUserModelDir(), fileMap)
      const status = await getStatus()

      emitProgress({
        phase: 'done',
        receivedBytes: status.totalBytes,
        totalBytes: status.totalBytes,
        percent: 100,
        message: 'SponsorSkipperNet models imported',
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
   * @returns {Promise<{ ok: boolean, status?: SsnModelStatus, error?: string }>}
   */
  async function deleteModels() {
    if (isDownloading) {
      return { ok: false, error: 'Cannot delete models while a download is in progress' }
    }

    try {
      await asyncFs.rm(getUserModelDir(), { recursive: true, force: true })
      const status = await getStatus()
      return { ok: true, status }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, error: message }
    }
  }

  /**
   * Reads a strictly whitelisted SponsorSkipperNet model file as an exact-sized `Uint8Array`,
   * checking optional bundled `static/sponsorskippernet/` first then `userData/models/sponsorskippernet/`.
   * @param {unknown} filename
   * @returns {Promise<Uint8Array | null>}
   */
  async function readFile(filename) {
    if (!isAllowedModelFilename(filename)) {
      return null
    }

    const safeName = /** @type {string} */ (filename)
    const candidateDirs = []
    const bundledDir = resolveBundledDir()
    if (bundledDir) {
      candidateDirs.push(bundledDir)
    }
    candidateDirs.push(getUserModelDir())

    for (const dir of candidateDirs) {
      const filePath = path.join(dir, safeName)
      try {
        const stat = await asyncFs.stat(filePath)
        if (!stat.isFile() || stat.size === 0 || stat.size > MAX_MODEL_FILE_BYTES) {
          continue
        }
        const buf = await asyncFs.readFile(filePath)
        const bytes = new Uint8Array(buf.byteLength)
        bytes.set(buf)
        return bytes
      } catch {
        // Try next candidate directory
      }
    }

    return null
  }

  return {
    getStatus,
    downloadModels,
    importModels,
    deleteModels,
    readFile,
  }
}
