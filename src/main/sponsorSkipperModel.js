import {
  SSN_MODEL_SPEC,
  SSN_MODEL_VERSION,
  SSN_OFFICIAL_MODEL_SHA256,
  SSN_OFFICIAL_MODEL_URL,
  SSN_REQUIRED_MODEL_FILES,
  createGithubModelManager,
  extractFilesFromZipBuffer,
  installFilesAtomically,
  parseAllowedModelDownloadUrl,
  validateSponsorSkipperFiles,
} from './extensions/githubModelManager.js'

const ALLOWED_MODEL_FILE_SET = new Set(SSN_REQUIRED_MODEL_FILES)

/**
 * @typedef {'sensevoice_encoder.onnx' | 'sponsor_head.onnx' | 'sensevoice_cmvn.json'} SsnModelFilename
 */

/**
 * @typedef {import('./extensions/githubModelManager').ModelProgress} SsnModelProgress
 */

/**
 * @typedef {import('./extensions/githubModelManager').ModelStatus} SsnModelStatus
 */

/**
 * @typedef {import('./extensions/githubModelManager').ModelUpdateCheckResult} SsnModelUpdateCheckResult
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
 * Pure-Node zero-dependency ZIP central-directory parser that strictly validates all entry paths
 * against path traversal and extracts ONLY the 3 required SponsorSkipperNet model files.
 * @param {Buffer | Uint8Array} input
 * @returns {Map<string, Buffer>}
 */
export function extractModelFilesFromZipBuffer(input) {
  return extractFilesFromZipBuffer(input, {
    requiredFiles: SSN_REQUIRED_MODEL_FILES,
    validateFiles: validateSponsorSkipperFiles,
  })
}

/**
 * Atomically writes all 3 required SponsorSkipperNet model files into `targetDir`.
 * @param {string} targetDir
 * @param {Map<string, Buffer>} fileMap
 * @param {Record<string, any> | null} [meta]
 */
export async function installModelFilesAtomically(targetDir, fileMap, meta = null) {
  await installFilesAtomically(targetDir, fileMap, {
    requiredFiles: SSN_REQUIRED_MODEL_FILES,
    meta,
    validateFiles: validateSponsorSkipperFiles,
  })
}

/**
 * Creates the main-process SponsorSkipperNet on-demand model manager powered by `createGithubModelManager`.
 * @param {{
 *   app: import('electron').App,
 *   dialog: import('electron').Dialog,
 *   net: import('electron').Net,
 *   session: typeof import('electron').session,
 *   getBundledDir?: () => string | null,
 *   broadcastProgress?: (progress: SsnModelProgress) => void
 * }} deps
 */
export function createSponsorSkipperModelManager(deps) {
  return createGithubModelManager(SSN_MODEL_SPEC, deps)
}

export {
  SSN_MODEL_SPEC,
  SSN_MODEL_VERSION,
  SSN_OFFICIAL_MODEL_URL,
  SSN_OFFICIAL_MODEL_SHA256,
  SSN_REQUIRED_MODEL_FILES,
  parseAllowedModelDownloadUrl,
}
