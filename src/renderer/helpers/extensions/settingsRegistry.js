/**
 * Centralized Extension Settings Store & Settings Page Section Registry.
 *
 * Isolates all built-in extension settings keys (`bilibili-accelerator`, `Framegen`, etc.)
 * from upstream FreeTube's `src/renderer/store/modules/settings.js` and `Settings.vue`
 * so future `upstream/development` merges stay clean and conflict-free.
 */

import { syncCdnCatalog } from '../cdnAccelerator/catalog.js'

export const extensionSettingsState = {
  // CDN Accelerator (realzza/bilibili-accelerator v0.5.1+) — 8 keys
  cdnAccelEnabled: true,
  /** @type {'auto' | 'fixed' | 'off'} */
  cdnAccelMode: 'auto',
  cdnAccelFixedHost: '',
  cdnAccelCustomHost: '',
  /** @type {'proxy-all' | 'proxy-v1' | 'replace'} */
  cdnAccelMcdnMode: 'proxy-all',
  cdnAccelShowPlayerButton: true,
  cdnAccelPreferOverseas: true,
  cdnAccelAutoSyncCatalog: false,

  // Framegen (MONZikWasTaken/Framegen v2.6.3 WebGPU) — 13 keys
  framegenEnabled: false,
  framegenAutoStart: false,
  /** @type {'auto' | '2x' | '60' | '120'} */
  framegenTargetRate: 'auto',
  /** @type {'auto' | 'fg2' | 'fg2s'} */
  framegenQuality: 'auto',
  framegenAnimeMode: false,
  framegenSubtitleProtection: true,
  framegenUpscale: false,
  /** @type {'standard' | 'vivid' | 'cinema' | 'anime' | 'soft' | 'crisp' | 'warm'} */
  framegenPictureMode: 'standard',
  framegenSharpness: 0,
  framegenHdr: false,
  framegenCompareSplit: false,
  framegenShowHud: false,
  framegenModelMirrorUrl: '',
}

export const extensionSettingsSideEffects = {
  async cdnAccelAutoSyncCatalog(_, enabled) {
    if (!process.env.IS_ELECTRON || enabled !== true) { return }
    try {
      await syncCdnCatalog()
    } catch (err) {
      console.warn('CDN catalog auto-sync failed:', err)
    }
  }
}

/** @type {string[]} */
export const extensionNonTransferableSettings = []

/**
 * Return Settings.vue section descriptors for built-in extensions.
 * Callers pass the concrete Vue components (`{ CdnAcceleratorSettings, FramegenSettings }`)
 * so `Settings.vue` only requires a single spread line.
 *
 * @param {(key: string) => string} t
 * @param {{
 *   CdnAcceleratorSettings?: object | null,
 *   FramegenSettings?: object | null,
 * }} [components]
 * @returns {Array<{ type: string, title: string, icon: [string, string], component: object | null }>}
 */
export function getExtensionSettingsSections(t, components = {}) {
  return [
    {
      type: 'cdn-accelerator',
      title: t('Settings.CdnAccelerator.Section Title'),
      icon: ['fas', 'bolt'],
      component: components.CdnAcceleratorSettings ?? null,
    },
    {
      type: 'framegen',
      title: t('Settings.Framegen.Section Title'),
      icon: ['fas', 'film'],
      component: components.FramegenSettings ?? null,
    },
  ]
}
