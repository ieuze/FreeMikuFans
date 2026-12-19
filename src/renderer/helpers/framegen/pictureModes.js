/**
 * MIT License
 *
 * Copyright (c) MONZikWasTaken (2026 Monzik Allen)
 * Ported from MONZikWasTaken/Framegen v2.6.3 (`extension/src/picture-modes.js`)
 * for FreeMikuFans native WebGPU video presenter.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/**
 * Canonical 7 Framegen v2.6.3 picture modes plus compatible settings aliases
 * (`standard`, `anime`, `soft`, `crisp`, `warm`) so both upstream preset IDs
 * and FreeMikuFans Settings keys resolve deterministically.
 */
export const PICTURE_MODES = Object.freeze({
  original: Object.freeze({ contrast: 0, saturation: 1, lift: 0, warmth: 0, detail: 0 }),
  cinema: Object.freeze({ contrast: 0.38, saturation: 0.84, lift: 0, warmth: 0.065, detail: 0 }),
  'cinema-home': Object.freeze({ contrast: 0.16, saturation: 1.06, lift: 0.28, warmth: 0.045, detail: 0 }),
  noir: Object.freeze({ contrast: 0.12, saturation: 0, lift: 0.16, warmth: 0, detail: 0 }),
  vivid: Object.freeze({ contrast: 0.40, saturation: 1.40, lift: 0.06, warmth: 0, detail: 0 }),
  sports: Object.freeze({ contrast: 0.22, saturation: 1.22, lift: 0.18, warmth: 0, detail: 0.7 }),
  detail: Object.freeze({ contrast: 0, saturation: 1, lift: 0, warmth: 0, detail: 1.2 }),
  // Compatible FreeMikuFans preset aliases
  standard: Object.freeze({ contrast: 0, saturation: 1, lift: 0, warmth: 0, detail: 0 }),
  anime: Object.freeze({ contrast: 0.20, saturation: 1.24, lift: 0.08, warmth: 0.02, detail: 0.35 }),
  soft: Object.freeze({ contrast: 0.16, saturation: 1.06, lift: 0.28, warmth: 0.045, detail: 0 }),
  crisp: Object.freeze({ contrast: 0, saturation: 1, lift: 0, warmth: 0, detail: 1.2 }),
  warm: Object.freeze({ contrast: 0.14, saturation: 1.04, lift: 0.08, warmth: 0.08, detail: 0 }),
})

/**
 * CSS filter approximations for UI swatch previews.
 */
export const PICTURE_SWATCH_FILTERS = Object.freeze({
  original: 'none',
  standard: 'none',
  cinema: 'saturate(.8) contrast(1.2) sepia(.22)',
  'cinema-home': 'brightness(1.14) saturate(1.05) sepia(.14)',
  soft: 'brightness(1.14) saturate(1.05) sepia(.14)',
  noir: 'grayscale(1) brightness(1.1)',
  vivid: 'saturate(1.5) contrast(1.18)',
  sports: 'saturate(1.25) brightness(1.1) contrast(1.08)',
  anime: 'saturate(1.28) contrast(1.08)',
  detail: 'contrast(1.12)',
  crisp: 'contrast(1.12)',
  warm: 'sepia(.18) saturate(1.06)',
})

/**
 * Normalizes a picture mode key, falling back to `'original'`.
 *
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function normalizePictureMode(value) {
  if (typeof value === 'string' && Object.hasOwn(PICTURE_MODES, value)) {
    return value === 'standard' ? 'original' : value
  }
  return 'original'
}

/**
 * Returns true when the requested picture mode applies no color grading or detail boost.
 *
 * @param {string | null | undefined} value
 * @returns {boolean}
 */
export function isNeutralPictureMode(value) {
  return normalizePictureMode(value) === 'original'
}

/**
 * Returns the grading parameters for a picture mode.
 *
 * @param {string | null | undefined} value
 * @returns {{ contrast: number, saturation: number, lift: number, warmth: number, detail: number }}
 */
export function pictureMode(value) {
  const key = normalizePictureMode(value)
  return Object.hasOwn(PICTURE_MODES, key) ? PICTURE_MODES[key] : PICTURE_MODES.original
}

/**
 * Generates the WGSL `grade(c: vec3<f32>) -> vec3<f32>` function for the active picture mode.
 *
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function pictureGradeWGSL(value) {
  const key = normalizePictureMode(value)
  const p = pictureMode(key)
  if (
    p.contrast === 0 &&
    p.saturation === 1 &&
    p.lift === 0 &&
    p.warmth === 0
  ) {
    return 'fn grade(c: vec3<f32>) -> vec3<f32> { return c; }'
  }

  const fmt = (n) => n.toFixed(4)
  return /* wgsl */`
fn grade(c: vec3<f32>) -> vec3<f32> {
  let y = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let tone = clamp(y + ${fmt(p.contrast)} * y * (1.0 - y) * (2.0 * y - 1.0)
    + ${fmt(p.lift)} * y * (1.0 - y), 0.0, 1.0);
  let neutral = vec3<f32>(tone);
  let tint = vec3<f32>(${fmt(p.warmth)}, 0.0, ${fmt(-p.warmth)}) * (4.0 * y * (1.0 - y));
  let chroma = (c - vec3<f32>(y)) * ${fmt(p.saturation)} + tint;
  var limit = 1.0;
  for (var i = 0u; i < 3u; i++) {
    if (chroma[i] > 0.00001) { limit = min(limit, (1.0 - tone) / chroma[i]); }
    if (chroma[i] < -0.00001) { limit = min(limit, -tone / chroma[i]); }
  }
  return clamp(neutral + chroma * limit, vec3<f32>(0.0), vec3<f32>(1.0));
}`
}
