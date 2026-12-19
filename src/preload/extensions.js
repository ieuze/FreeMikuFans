import { ipcRenderer } from 'electron/renderer'
import { IpcChannels } from '../constants.js'

/**
 * Helper to create a progress listener subscription that returns an unsubscribe function.
 * @param {string} channel
 * @param {(progress: import('../main/extensions/githubModelManager').ModelProgress) => void} callback
 * @returns {() => void}
 */
function subscribeProgress(channel, callback) {
  if (typeof callback !== 'function') {
    return () => {}
  }

  const listener = (_, progress) => {
    callback(progress)
  }

  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.off(channel, listener)
  }
}

export const extensionPreloadApi = {
  /**
   * Returns current SponsorSkipperNet local model installation status.
   * @returns {Promise<import('../main/sponsorSkipperModel').SsnModelStatus>}
   */
  ssnModelStatus: () => {
    return ipcRenderer.invoke(IpcChannels.SSN_MODEL_STATUS)
  },

  /**
   * Downloads, verifies, and extracts SponsorSkipperNet model files into userData.
   * @param {{ url?: string, sha256?: string, version?: string, assetName?: string }} [options]
   * @returns {Promise<{ ok: boolean, status?: import('../main/sponsorSkipperModel').SsnModelStatus, error?: string }>}
   */
  ssnModelDownload: (options) => {
    return ipcRenderer.invoke(IpcChannels.SSN_MODEL_DOWNLOAD, options)
  },

  /**
   * Opens a file/folder picker to import local SponsorSkipperNet model files or a `.zip` archive.
   * @param {{ mode?: 'auto' | 'zip' | 'folder' }} [options]
   * @returns {Promise<{ ok: boolean, canceled?: boolean, status?: import('../main/sponsorSkipperModel').SsnModelStatus, error?: string }>}
   */
  ssnModelImport: (options) => {
    return ipcRenderer.invoke(IpcChannels.SSN_MODEL_IMPORT, options)
  },

  /**
   * Removes SponsorSkipperNet model files from userData.
   * @returns {Promise<{ ok: boolean, status?: import('../main/sponsorSkipperModel').SsnModelStatus, error?: string }>}
   */
  ssnModelDelete: () => {
    return ipcRenderer.invoke(IpcChannels.SSN_MODEL_DELETE)
  },

  /**
   * Reads a whitelisted SponsorSkipperNet model file as a `Uint8Array`, or `null` if unavailable.
   * @param {import('../main/sponsorSkipperModel').SsnModelFilename} filename
   * @returns {Promise<Uint8Array | null>}
   */
  ssnModelReadFile: (filename) => {
    return ipcRenderer.invoke(IpcChannels.SSN_MODEL_READ_FILE, filename)
  },

  /**
   * Checks GitHub Releases for a newer SponsorSkipperNet model release.
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<import('../main/extensions/githubModelManager').ModelUpdateCheckResult>}
   */
  ssnModelCheckUpdate: (options) => {
    return ipcRenderer.invoke(IpcChannels.SSN_MODEL_CHECK_UPDATE, options)
  },

  /**
   * Subscribes to SponsorSkipperNet model download/import progress updates.
   * Returns an unsubscribe function.
   * @param {(progress: import('../main/sponsorSkipperModel').SsnModelProgress) => void} callback
   * @returns {() => void}
   */
  onSsnModelProgress: (callback) => {
    return subscribeProgress(IpcChannels.SSN_MODEL_PROGRESS, callback)
  },

  /**
   * Returns current Framegen engine/weights installation status.
   * @returns {Promise<import('../main/extensions/githubModelManager').ModelStatus>}
   */
  framegenModelStatus: () => {
    return ipcRenderer.invoke(IpcChannels.FRAMEGEN_MODEL_STATUS)
  },

  /**
   * Downloads, verifies, and extracts Framegen engine + neural weights into userData.
   * @param {{ url?: string, sha256?: string, version?: string, assetName?: string }} [options]
   * @returns {Promise<{ ok: boolean, status?: import('../main/extensions/githubModelManager').ModelStatus, error?: string }>}
   */
  framegenModelDownload: (options) => {
    return ipcRenderer.invoke(IpcChannels.FRAMEGEN_MODEL_DOWNLOAD, options)
  },

  /**
   * Opens a file/folder picker to import local Framegen `.zip` archive or extracted engine files.
   * @param {{ mode?: 'auto' | 'zip' | 'folder' }} [options]
   * @returns {Promise<{ ok: boolean, canceled?: boolean, status?: import('../main/extensions/githubModelManager').ModelStatus, error?: string }>}
   */
  framegenModelImport: (options) => {
    return ipcRenderer.invoke(IpcChannels.FRAMEGEN_MODEL_IMPORT, options)
  },

  /**
   * Removes Framegen engine/weights files from userData.
   * @returns {Promise<{ ok: boolean, status?: import('../main/extensions/githubModelManager').ModelStatus, error?: string }>}
   */
  framegenModelDelete: () => {
    return ipcRenderer.invoke(IpcChannels.FRAMEGEN_MODEL_DELETE)
  },

  /**
   * Reads a whitelisted Framegen engine/graph/weight/license file as a `Uint8Array`, or `null` if unavailable.
   * @param {string} filename
   * @returns {Promise<Uint8Array | null>}
   */
  framegenModelReadFile: (filename) => {
    return ipcRenderer.invoke(IpcChannels.FRAMEGEN_MODEL_READ_FILE, filename)
  },

  /**
   * Checks GitHub Releases for a newer Framegen engine/weights release.
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<import('../main/extensions/githubModelManager').ModelUpdateCheckResult>}
   */
  framegenModelCheckUpdate: (options) => {
    return ipcRenderer.invoke(IpcChannels.FRAMEGEN_MODEL_CHECK_UPDATE, options)
  },

  /**
   * Subscribes to Framegen download/import progress updates.
   * Returns an unsubscribe function.
   * @param {(progress: import('../main/extensions/githubModelManager').ModelProgress) => void} callback
   * @returns {() => void}
   */
  onFramegenModelProgress: (callback) => {
    return subscribeProgress(IpcChannels.FRAMEGEN_MODEL_PROGRESS, callback)
  },

  /**
   * Fetches and statically parses the latest upstream `realzza/bilibili-accelerator` CDN/UPOS catalog.
   * @returns {Promise<import('../main/extensions/cdnCatalogSync').CdnCatalogSyncResult>}
   */
  cdnAccelSyncCatalog: () => {
    return ipcRenderer.invoke(IpcChannels.CDN_ACCEL_SYNC_CATALOG)
  },
}

export default extensionPreloadApi
