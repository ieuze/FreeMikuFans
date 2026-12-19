/**
 * FreeMikuFans Framegen WebGPU Helper Barrel
 *
 * Exports the singleton WebGPU engine manager, GPU capability probe,
 * VideoSource external-texture adapter, TinySR 2x upscaler, Presenter,
 * and Picture Modes utilities.
 */

export {
  EngineBackend,
  HELD_FRAMES,
  INPUT_SLOTS,
  LIGHT_MODEL,
  MODEL,
  OUTPUT_SLOTS,
  SCENE_CUT,
  SIZES,
  getFramegenEngine,
  isFramegenModelInstalled,
  isIntegrated,
  kernelStore,
  probeFramegenGpuCapabilities,
  readFramegenModelFile,
  rendererName,
  resetFramegenEngine,
  stageStore,
  subscribeFramegenEngineReset,
  tuneStore,
  webglRenderer,
} from './engineManager.js'

export {
  CostSampler,
  FIREFOX,
  ReadbackNudge,
  VideoSource,
  pacerDefaults,
  warmUp,
} from './videoSource.js'

export {
  Upscaler,
  createSR,
} from './sr.js'

export {
  Presenter,
  normalizeSharpness,
} from './present.js'

export {
  PICTURE_MODES,
  PICTURE_SWATCH_FILTERS,
  isNeutralPictureMode,
  normalizePictureMode,
  pictureGradeWGSL,
  pictureMode,
} from './pictureModes.js'
