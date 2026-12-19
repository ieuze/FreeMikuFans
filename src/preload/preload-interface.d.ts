import api from './interface.js'

export type SsnModelFilename = 'sensevoice_encoder.onnx' | 'sponsor_head.onnx' | 'sensevoice_cmvn.json'

export interface SsnModelFileInfo {
  exists: boolean
  size: number
}

export interface SsnModelStatus {
  installed: boolean
  source: 'bundled' | 'userData' | null
  version: string
  dir: string
  totalBytes: number
  files: Record<SsnModelFilename, SsnModelFileInfo>
  downloading: boolean
  officialUrl: string
}

export interface SsnModelProgress {
  phase: 'downloading' | 'verifying' | 'extracting' | 'done' | 'error'
  receivedBytes: number
  totalBytes: number
  percent: number
  message: string
}

export interface SsnModelDownloadOptions {
  url?: string
  sha256?: string
}

export interface SsnModelImportOptions {
  mode?: 'auto' | 'zip' | 'folder'
}

export interface SsnModelActionResult {
  ok: boolean
  canceled?: boolean
  status?: SsnModelStatus
  error?: string
}

declare global {
  interface Window {
    ftElectron: typeof api
  }
}
