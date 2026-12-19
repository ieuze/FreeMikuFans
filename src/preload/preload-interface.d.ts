import api from './interface.js'

export type SsnModelFilename = 'sensevoice_encoder.onnx' | 'sponsor_head.onnx' | 'sensevoice_cmvn.json'

export type FramegenModelFilename =
  | 'flyhigh_web.js'
  | 'flyhigh_web_bg.wasm'
  | 'graph2.json'
  | 'graph2s.json'
  | 'flyhighfg2.json'
  | 'flyhighfg2.bin'
  | 'flyhighfg2s.json'
  | 'flyhighfg2s.bin'
  | 'rt_sr.json'
  | 'rt_sr.bin'
  | 'WEIGHTS_LICENSE.md'

export interface ModelFileInfo {
  exists: boolean
  size: number
}

export interface ModelStatus<TFilename extends string = string> {
  installed: boolean
  source: 'bundled' | 'userData' | null
  version: string
  dir: string
  totalBytes: number
  files: Record<TFilename, ModelFileInfo>
  downloading: boolean
  officialUrl: string
  installedAt: string | null
  sha256: string | null
  license: string | null
}

export interface ModelProgress {
  phase: 'downloading' | 'verifying' | 'extracting' | 'done' | 'error'
  receivedBytes: number
  totalBytes: number
  percent: number
  message: string
}

export interface ModelDownloadOptions {
  url?: string
  sha256?: string
  version?: string
  assetName?: string
}

export interface ModelImportOptions {
  mode?: 'auto' | 'zip' | 'folder'
}

export interface ModelCheckUpdateOptions {
  force?: boolean
}

export interface ModelUpdateCheckResult {
  ok: boolean
  currentVersion: string | null
  latestVersion: string | null
  updateAvailable: boolean
  compatible: boolean
  compatibilityReason: string | null
  releaseUrl: string | null
  downloadUrl: string | null
  sha256: string | null
  assetName: string | null
  assetSize: number
  publishedAt: string | null
  checkedAt: string
  fromCache: boolean
  error?: string
}

export interface ModelActionResult<TFilename extends string = string> {
  ok: boolean
  canceled?: boolean
  status?: ModelStatus<TFilename>
  error?: string
}

export interface CdnAcceleratorCatalog {
  candidatePool: string[]
  cdnHosts: string[]
  pcdnHostSuffixes: string[]
  pcdnHosts: string[]
  mcdnProxyHost: string | null
  defaultPcdnHost: string | null
}

export interface CdnCatalogSyncResult {
  ok: boolean
  version: string | null
  syncedAt: string
  sourceUrl?: string
  catalog?: CdnAcceleratorCatalog
  error?: string
}

export type SsnModelFileInfo = ModelFileInfo
export type SsnModelStatus = ModelStatus<SsnModelFilename>
export type SsnModelProgress = ModelProgress
export type SsnModelDownloadOptions = ModelDownloadOptions
export type SsnModelImportOptions = ModelImportOptions
export type SsnModelActionResult = ModelActionResult<SsnModelFilename>

export type FramegenModelStatus = ModelStatus<FramegenModelFilename>
export type FramegenModelActionResult = ModelActionResult<FramegenModelFilename>

declare global {
  interface Window {
    ftElectron: typeof api
  }
}
