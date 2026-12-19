export const ExtensionIpcChannels = {
  SSN_MODEL_STATUS: 'ssn-model-status',
  SSN_MODEL_DOWNLOAD: 'ssn-model-download',
  SSN_MODEL_IMPORT: 'ssn-model-import',
  SSN_MODEL_DELETE: 'ssn-model-delete',
  SSN_MODEL_READ_FILE: 'ssn-model-read-file',
  SSN_MODEL_CHECK_UPDATE: 'ssn-model-check-update',
  SSN_MODEL_PROGRESS: 'ssn-model-progress',

  FRAMEGEN_MODEL_STATUS: 'framegen-model-status',
  FRAMEGEN_MODEL_DOWNLOAD: 'framegen-model-download',
  FRAMEGEN_MODEL_IMPORT: 'framegen-model-import',
  FRAMEGEN_MODEL_DELETE: 'framegen-model-delete',
  FRAMEGEN_MODEL_READ_FILE: 'framegen-model-read-file',
  FRAMEGEN_MODEL_CHECK_UPDATE: 'framegen-model-check-update',
  FRAMEGEN_MODEL_PROGRESS: 'framegen-model-progress',

  CDN_ACCEL_SYNC_CATALOG: 'cdn-accel-sync-catalog',
}

export const ExtensionPlayerShortcuts = {
  FRAMEGEN: 'g',
}

/**
 * Material Symbols Rounded 960x960 SVG path data (`d` attribute) for extension player controls.
 * - FRAMEGEN: `animation` (fill1)
 * - CDN_ACCELERATOR: `bolt` (fill1)
 */
export const ExtensionPlayerIcons = {
  FRAMEGEN: 'M360-80q-58 0-109-22t-89-60q-38-38-60-89T80-360q0-81 42-148t110-102q20-39 49.5-68.5T350-728q33-68 101-110t149-42q58 0 109 22t89 60q38 38 60 89t22 109q0 85-42 150T728-350q-20 39-49.5 68.5T610-232q-35 68-102 110T360-80Zm0-80q33 0 63.5-10t56.5-30q-58 0-109-22t-89-60q-38-38-60-89t-22-109q-20 26-30 56.5T160-360q0 42 16 78t43 63q27 27 63 43t78 16Zm120-120q33 0 64.5-10t57.5-30q-59 0-110-22.5T403-403q-38-38-60.5-89T320-602q-20 26-30 57.5T280-480q0 42 15.5 78t43.5 63q27 28 63 43.5t78 15.5Z',
  CDN_ACCELERATOR: 'M360-360H236q-24 0-35.5-21.5T203-423l299-430q10-14 26-19.5t33 .5q17 6 25 21t6 32l-32 259h155q26 0 36.5 23t-6.5 43L416-100q-11 13-27 17t-31-3q-15-7-23.5-21.5T328-139l32-221Z',
}
