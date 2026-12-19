import path from 'path'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)

export const ORT_RUNTIME_FILES = [
  'ort.jspi.bundle.min.mjs',
  'ort.webgpu.bundle.min.mjs',
  'ort-wasm-simd-threaded.jspi.mjs',
  'ort-wasm-simd-threaded.jspi.wasm',
]

export function resolveOrtDistDir() {
  const entryDir = path.dirname(require.resolve('onnxruntime-web'))
  return path.basename(entryDir) === 'dist' ? entryDir : path.join(entryDir, 'dist')
}

export function getOrtCopyPatterns() {
  const ortDistDir = resolveOrtDistDir()
  return [
    {
      context: ortDistDir,
      from: ORT_RUNTIME_FILES,
      to: 'static/ort',
      info: { minimized: true }
    }
  ]
}

export function getExtensionCopyPatterns() {
  return [
    ...getOrtCopyPatterns(),
  ]
}
