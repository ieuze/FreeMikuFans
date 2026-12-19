import path from 'path'
import { IpcChannels } from '../../constants.js'
import { createSponsorSkipperModelManager } from '../sponsorSkipperModel.js'
import { syncBiliAcceleratorCatalog } from './cdnCatalogSync.js'
import { FRAMEGEN_MODEL_SPEC, createGithubModelManager } from './githubModelManager.js'

/**
 * Registers all main-process IPC handlers for built-in extensions (SponsorSkipperNet,
 * Framegen, and bilibili-accelerator catalog sync) behind a single entrypoint so
 * `src/main/index.js` stays minimal and conflict-free against upstream FreeTube merges.
 *
 * @param {{
 *   app: import('electron').App,
 *   dialog: import('electron').Dialog,
 *   net: import('electron').Net,
 *   session: typeof import('electron').session,
 *   ipcMain: import('electron').IpcMain,
 *   BrowserWindow: typeof import('electron').BrowserWindow,
 *   isFreeTubeUrl: (url: string | URL) => boolean,
 *   staticDir: string
 * }} deps
 */
export function registerExtensionMainHandlers({
  app,
  dialog,
  net,
  session,
  ipcMain,
  BrowserWindow,
  isFreeTubeUrl,
  staticDir,
}) {
  /**
   * @param {string} channel
   * @param {any} payload
   */
  const broadcastToAppWindows = (channel, payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && isFreeTubeUrl(window.webContents.getURL())) {
        window.webContents.send(channel, payload)
      }
    }
  }

  /**
   * @param {ReturnType<typeof createGithubModelManager>} manager
   * @param {{
   *   status: string,
   *   download: string,
   *   importLocal: string,
   *   deleteModel: string,
   *   readFile: string,
   *   checkUpdate: string
   * }} channels
   */
  const registerModelIpc = (manager, channels) => {
    ipcMain.handle(channels.status, async (event) => {
      if (!isFreeTubeUrl(event.senderFrame.url)) {
        return null
      }
      return await manager.getStatus()
    })

    ipcMain.handle(channels.download, async (event, options) => {
      if (!isFreeTubeUrl(event.senderFrame.url)) {
        return { ok: false, error: 'Unauthorized caller' }
      }
      return await manager.download(options)
    })

    ipcMain.handle(channels.importLocal, async (event, options) => {
      if (!isFreeTubeUrl(event.senderFrame.url)) {
        return { ok: false, error: 'Unauthorized caller' }
      }
      return await manager.importLocal(BrowserWindow.fromWebContents(event.sender), options)
    })

    ipcMain.handle(channels.deleteModel, async (event) => {
      if (!isFreeTubeUrl(event.senderFrame.url)) {
        return { ok: false, error: 'Unauthorized caller' }
      }
      return await manager.deleteModel()
    })

    ipcMain.handle(channels.readFile, async (event, filename) => {
      if (!isFreeTubeUrl(event.senderFrame.url)) {
        return null
      }
      return await manager.readFile(filename)
    })

    ipcMain.handle(channels.checkUpdate, async (event, options) => {
      if (!isFreeTubeUrl(event.senderFrame.url)) {
        return { ok: false, error: 'Unauthorized caller' }
      }
      return await manager.checkForUpdate(options)
    })
  }

  const ssnModelManager = createSponsorSkipperModelManager({
    app,
    dialog,
    net,
    session,
    getBundledDir: () => path.join(staticDir, 'sponsorskippernet'),
    broadcastProgress: (progress) => {
      broadcastToAppWindows(IpcChannels.SSN_MODEL_PROGRESS, progress)
    },
  })

  registerModelIpc(ssnModelManager, {
    status: IpcChannels.SSN_MODEL_STATUS,
    download: IpcChannels.SSN_MODEL_DOWNLOAD,
    importLocal: IpcChannels.SSN_MODEL_IMPORT,
    deleteModel: IpcChannels.SSN_MODEL_DELETE,
    readFile: IpcChannels.SSN_MODEL_READ_FILE,
    checkUpdate: IpcChannels.SSN_MODEL_CHECK_UPDATE,
  })

  const framegenModelManager = createGithubModelManager(FRAMEGEN_MODEL_SPEC, {
    app,
    dialog,
    net,
    session,
    getBundledDir: () => path.join(staticDir, 'framegen'),
    broadcastProgress: (progress) => {
      broadcastToAppWindows(IpcChannels.FRAMEGEN_MODEL_PROGRESS, progress)
    },
  })

  registerModelIpc(framegenModelManager, {
    status: IpcChannels.FRAMEGEN_MODEL_STATUS,
    download: IpcChannels.FRAMEGEN_MODEL_DOWNLOAD,
    importLocal: IpcChannels.FRAMEGEN_MODEL_IMPORT,
    deleteModel: IpcChannels.FRAMEGEN_MODEL_DELETE,
    readFile: IpcChannels.FRAMEGEN_MODEL_READ_FILE,
    checkUpdate: IpcChannels.FRAMEGEN_MODEL_CHECK_UPDATE,
  })

  ipcMain.handle(IpcChannels.CDN_ACCEL_SYNC_CATALOG, async (event) => {
    if (!isFreeTubeUrl(event.senderFrame.url)) {
      return { ok: false, version: null, syncedAt: new Date().toISOString(), error: 'Unauthorized caller' }
    }
    return await syncBiliAcceleratorCatalog({ app, net, session })
  })

  return {
    ssnModelManager,
    framegenModelManager,
  }
}
