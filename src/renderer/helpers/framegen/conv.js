/**
 * MIT License
 *
 * Copyright (c) MONZikWasTaken (2026 Monzik Allen)
 * Ported from MONZikWasTaken/Framegen v2.6.3 (`extension/rt/conv.js`)
 * for FreeMikuFans native WebGPU TinySR 2x neural upscaler.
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
 * Generates the portable register-blocked 3x3 convolution WGSL shader used by TinySR.
 *
 * @param {number} ci
 * @param {number} co
 * @param {number} iw
 * @param {number} ih
 * @param {number} ow
 * @param {number} oh
 * @param {boolean} [residual]
 * @param {{ coc?: number, slab?: number, wgx?: number, wgy?: number, w4?: boolean, v2?: boolean }} [tune]
 * @param {boolean} [film]
 * @returns {string}
 */
export function wgslConvRB(ci, co, iw, ih, ow, oh, residual, tune, film) {
  const coc = (tune && tune.coc) || 4
  const slab = (tune && tune.slab) || 20
  const wgx = (tune && tune.wgx) || 8
  const wgy = (tune && tune.wgy) || 8
  const w4 = Boolean(tune && tune.w4)
  const v2 = Boolean(w4 && tune.v2)
  const wt = w4 ? 'f32' : 'f16'
  const otw = wgx * 2
  const oth = wgy * 2
  const tw2 = otw + 2
  const ts = tw2 * (oth + 2)
  const nt = wgx * wgy
  const slabW = coc * slab * 9
  const slabT = slab * ts

  const filmStmt = (v) => (film
    ? `        ${v} = f16(f32(${v}) * (1.0 + prm[s + ci]) + prm[${ci} + s + ci]);`
    : '')

  const win = [0, 1, 2, 3].map((r) => (v2
    ? `      let p${r}a = tile[tb2 + ${r * (tw2 / 2)}]; let p${r}b = tile[tb2 + ${r * (tw2 / 2) + 1}];
      let t${r}0 = f32(p${r}a.x); let t${r}1 = f32(p${r}a.y); let t${r}2 = f32(p${r}b.x); let t${r}3 = f32(p${r}b.y);`
    : `      let t${r}0 = f32(tile[tb + ${r * tw2}]); let t${r}1 = f32(tile[tb + ${r * tw2 + 1}]); let t${r}2 = f32(tile[tb + ${r * tw2 + 2}]); let t${r}3 = f32(tile[tb + ${r * tw2 + 3}]);`)).join('\n')

  const taps = [0, 1, 2].map((ky) => [0, 1, 2].map((kx) => `      {
        let wb = ci * 9 + ${ky * 3 + kx};
${Array.from({ length: coc }, (_, c) => `        {
          let wv = wsh[${c} * (sl * 9) + wb];
          a${c}0 += t${ky}${kx} * wv; a${c}1 += t${ky}${kx + 1} * wv; a${c}2 += t${ky + 1}${kx} * wv; a${c}3 += t${ky + 1}${kx + 1} * wv;
        }`).join('\n')}
      }`).join('\n')).join('\n')

  const tileLoad = v2
    ? `    var ti = i32(li);
    let tn = sl * ${ts / 2};
    while (ti < tn) {
      let e = ti * 2;
      let ci = e / ${ts};
      let r = e % ${ts};
      let ty = oy0 + r / ${tw2} - 1;
      let tx = ox0 + r % ${tw2} - 1;
      var va = f16(0.0); var vb = f16(0.0);
      if (ty >= 0 && ty < ${ih}) {
        if (tx >= 0 && tx < ${iw}) {
          va = src[(s + ci) * ${ih * iw} + ty * ${iw} + tx];
${filmStmt('va')}
        }
        if (tx + 1 >= 0 && tx + 1 < ${iw}) {
          vb = src[(s + ci) * ${ih * iw} + ty * ${iw} + tx + 1];
${filmStmt('vb')}
        }
      }
      tile[ti] = vec2<f16>(va, vb);
      ti += ${nt};
    }`
    : `    var ti = i32(li);
    let tn = sl * ${ts};
    while (ti < tn) {
      let ci = ti / ${ts};
      let r = ti % ${ts};
      let ty = oy0 + r / ${tw2} - 1;
      let tx = ox0 + r % ${tw2} - 1;
      var v = f16(0.0);
      if (ty >= 0 && ty < ${ih} && tx >= 0 && tx < ${iw}) {
        v = src[(s + ci) * ${ih * iw} + ty * ${iw} + tx];
${filmStmt('v')}
      }
      tile[ti] = v;
      ti += ${nt};
    }`

  const innerLoop = w4
    ? `${v2 ? `      let tb2 = ci * ${ts / 2} + ly * ${tw2} + lx;` : `      let tb = ci * ${ts} + (ly * 2) * ${tw2} + lx * 2;`}
${win}
${taps}`
    : `      let tb = ci * ${ts} + (ly * 2) * ${tw2} + lx * 2;
      for (var ky = 0; ky < 3; ky++) {
        let rb = tb + ky * ${tw2};
        for (var kx = 0; kx < 3; kx++) {
          let t00 = f32(tile[rb + kx]);
          let t01 = f32(tile[rb + kx + 1]);
          let t10 = f32(tile[rb + kx + ${tw2}]);
          let t11 = f32(tile[rb + kx + ${tw2 + 1}]);
          let wb = ci * 9 + ky * 3 + kx;
${Array.from({ length: coc }, (_, c) => `          {
            let wv = f32(wsh[${c} * (sl * 9) + wb]);
            a${c}0 += t00 * wv; a${c}1 += t01 * wv; a${c}2 += t10 * wv; a${c}3 += t11 * wv;
          }`).join('\n')}
        }
      }`

  const resBinding = residual ? '@group(0) @binding(5) var<storage, read> res: array<f16>;' : ''
  const filmBinding = film ? '@group(0) @binding(5) var<storage, read> prm: array<f32>;' : ''
  const tileDecl = v2
    ? `var<workgroup> tile: array<vec2<f16>, ${slabT / 2}>;`
    : `var<workgroup> tile: array<f16, ${slabT}>;`

  return /* wgsl */`
enable f16;
@group(0) @binding(0) var<storage, read> src: array<f16>;
@group(0) @binding(1) var<storage, read> wgt: array<${wt}>;
@group(0) @binding(2) var<storage, read> bias: array<f32>;
@group(0) @binding(3) var<storage, read> alpha: array<f32>;
@group(0) @binding(4) var<storage, read_write> dst: array<f16>;
${resBinding}
${filmBinding}

var<workgroup> wsh: array<${wt}, ${slabW}>;
${tileDecl}

@compute @workgroup_size(${wgx}, ${wgy}, 1)
fn main(@builtin(local_invocation_id) lid: vec3<u32>,
        @builtin(workgroup_id) wid: vec3<u32>,
        @builtin(local_invocation_index) li: u32) {
  let lx = i32(lid.x); let ly = i32(lid.y);
  let ox0 = i32(wid.x) * ${otw}; let oy0 = i32(wid.y) * ${oth};
  let x0 = ox0 + lx * 2; let y0 = oy0 + ly * 2;
  let cb = i32(wid.z) * ${coc};
${Array.from({ length: coc }, (_, c) => `  var a${c}0 = bias[cb + ${c}]; var a${c}1 = a${c}0; var a${c}2 = a${c}0; var a${c}3 = a${c}0;`).join('\n')}

  for (var s = 0; s < ${ci}; s += ${slab}) {
    let sl = min(${slab}, ${ci} - s);
    workgroupBarrier();
    var idx = i32(li);
    let wn = ${coc} * sl * 9;
    while (idx < wn) {
      let c = idx / (sl * 9);
      let r = idx % (sl * 9);
      wsh[idx] = wgt[(cb + c) * ${ci * 9} + (s + r / 9) * 9 + r % 9];
      idx += ${nt};
    }
${tileLoad}
    workgroupBarrier();
    for (var ci = 0; ci < sl; ci++) {
${innerLoop}
    }
  }
${Array.from({ length: coc }, (_, c) => `  {
    let co = cb + ${c};
    let al = alpha[co];
${[0, 1, 2, 3].map((p) => `    {
      let x = x0 + ${p & 1};
      let y = y0 + ${p >> 1};
      if (x < ${ow} && y < ${oh}) {
        let a = a${c}${p};
        let v = select(al * a, a, a >= 0.0);
        let o = co * ${oh * ow} + y * ${ow} + x;
        dst[o] = f16(${residual ? 'v + f32(res[o])' : 'v'});
      }
    }`).join('\n')}
  }`).join('\n')}
}`
}

/**
 * Generates the subgroup-broadcast variant of the TinySR 3x3 convolution WGSL shader.
 *
 * @param {number} ci
 * @param {number} co
 * @param {number} iw
 * @param {number} ih
 * @param {number} ow
 * @param {number} oh
 * @param {boolean} [residual]
 * @param {{ coc?: number, slab?: number, wgx?: number, wgy?: number, w4?: boolean, v2?: boolean }} [tune]
 * @param {boolean} [film]
 * @returns {string}
 */
export function wgslConvRBSg(ci, co, iw, ih, ow, oh, residual, tune, film) {
  const coc = (tune && tune.coc) || 4
  const slab = (tune && tune.slab) || 20
  const wgx = (tune && tune.wgx) || 8
  const wgy = (tune && tune.wgy) || 8
  const w4 = Boolean(tune && tune.w4)
  const v2 = Boolean(w4 && tune.v2)
  const wt = w4 ? 'f32' : 'f16'
  const otw = wgx * 2
  const oth = wgy * 2
  const tw2 = otw + 2
  const ts = tw2 * (oth + 2)
  const nt = wgx * wgy
  const slabT = slab * ts

  const filmStmt = (v) => (film
    ? `        ${v} = f16(f32(${v}) * (1.0 + prm[s + ci]) + prm[${ci} + s + ci]);`
    : '')

  const win = [0, 1, 2, 3].map((r) => (v2
    ? `      let p${r}a = tile[tb2 + ${r * (tw2 / 2)}]; let p${r}b = tile[tb2 + ${r * (tw2 / 2) + 1}];
      let t${r}0 = f32(p${r}a.x); let t${r}1 = f32(p${r}a.y); let t${r}2 = f32(p${r}b.x); let t${r}3 = f32(p${r}b.y);`
    : `      let t${r}0 = f32(tile[tb + ${r * tw2}]); let t${r}1 = f32(tile[tb + ${r * tw2 + 1}]); let t${r}2 = f32(tile[tb + ${r * tw2 + 2}]); let t${r}3 = f32(tile[tb + ${r * tw2 + 3}]);`)).join('\n')

  const taps = [0, 1, 2].map((ky) => [0, 1, 2].map((kx) => `      {
${Array.from({ length: coc }, (_, c) => `        {
          let wv = subgroupBroadcastFirst(wgt[(cb + ${c}) * ${ci * 9} + wrow + ${ky * 3 + kx}]);
          a${c}0 += t${ky}${kx} * wv; a${c}1 += t${ky}${kx + 1} * wv; a${c}2 += t${ky + 1}${kx} * wv; a${c}3 += t${ky + 1}${kx + 1} * wv;
        }`).join('\n')}
      }`).join('\n')).join('\n')

  const tileLoad = v2
    ? `    var ti = i32(li);
    let tn = sl * ${ts / 2};
    while (ti < tn) {
      let e = ti * 2;
      let ci = e / ${ts};
      let r = e % ${ts};
      let ty = oy0 + r / ${tw2} - 1;
      let tx = ox0 + r % ${tw2} - 1;
      var va = f16(0.0); var vb = f16(0.0);
      if (ty >= 0 && ty < ${ih}) {
        if (tx >= 0 && tx < ${iw}) {
          va = src[(s + ci) * ${ih * iw} + ty * ${iw} + tx];
${filmStmt('va')}
        }
        if (tx + 1 >= 0 && tx + 1 < ${iw}) {
          vb = src[(s + ci) * ${ih * iw} + ty * ${iw} + tx + 1];
${filmStmt('vb')}
        }
      }
      tile[ti] = vec2<f16>(va, vb);
      ti += ${nt};
    }`
    : `    var ti = i32(li);
    let tn = sl * ${ts};
    while (ti < tn) {
      let ci = ti / ${ts};
      let r = ti % ${ts};
      let ty = oy0 + r / ${tw2} - 1;
      let tx = ox0 + r % ${tw2} - 1;
      var v = f16(0.0);
      if (ty >= 0 && ty < ${ih} && tx >= 0 && tx < ${iw}) {
        v = src[(s + ci) * ${ih * iw} + ty * ${iw} + tx];
${filmStmt('v')}
      }
      tile[ti] = v;
      ti += ${nt};
    }`

  const innerLoop = w4
    ? `${v2 ? `      let tb2 = ci * ${ts / 2} + ly * ${tw2} + lx;` : `      let tb = ci * ${ts} + (ly * 2) * ${tw2} + lx * 2;`}
${win}
${taps}`
    : `      let tb = ci * ${ts} + (ly * 2) * ${tw2} + lx * 2;
      for (var ky = 0; ky < 3; ky++) {
        let rb = tb + ky * ${tw2};
        for (var kx = 0; kx < 3; kx++) {
          let t00 = f32(tile[rb + kx]);
          let t01 = f32(tile[rb + kx + 1]);
          let t10 = f32(tile[rb + kx + ${tw2}]);
          let t11 = f32(tile[rb + kx + ${tw2 + 1}]);
          let wk = wrow + ky * 3 + kx;
${Array.from({ length: coc }, (_, c) => `          {
            let wv = subgroupBroadcastFirst(f32(wgt[(cb + ${c}) * ${ci * 9} + wk]));
            a${c}0 += t00 * wv; a${c}1 += t01 * wv; a${c}2 += t10 * wv; a${c}3 += t11 * wv;
          }`).join('\n')}
        }
      }`

  const resBinding = residual ? '@group(0) @binding(5) var<storage, read> res: array<f16>;' : ''
  const filmBinding = film ? '@group(0) @binding(5) var<storage, read> prm: array<f32>;' : ''
  const tileDecl = v2
    ? `var<workgroup> tile: array<vec2<f16>, ${slabT / 2}>;`
    : `var<workgroup> tile: array<f16, ${slabT}>;`

  return /* wgsl */`
enable f16;
enable subgroups;
@group(0) @binding(0) var<storage, read> src: array<f16>;
@group(0) @binding(1) var<storage, read> wgt: array<${wt}>;
@group(0) @binding(2) var<storage, read> bias: array<f32>;
@group(0) @binding(3) var<storage, read> alpha: array<f32>;
@group(0) @binding(4) var<storage, read_write> dst: array<f16>;
${resBinding}
${filmBinding}

${tileDecl}

@compute @workgroup_size(${wgx}, ${wgy}, 1)
fn main(@builtin(local_invocation_id) lid: vec3<u32>,
        @builtin(workgroup_id) wid: vec3<u32>,
        @builtin(local_invocation_index) li: u32) {
  let lx = i32(lid.x); let ly = i32(lid.y);
  let ox0 = i32(wid.x) * ${otw}; let oy0 = i32(wid.y) * ${oth};
  let x0 = ox0 + lx * 2; let y0 = oy0 + ly * 2;
  let cb = i32(wid.z) * ${coc};
${Array.from({ length: coc }, (_, c) => `  var a${c}0 = bias[cb + ${c}]; var a${c}1 = a${c}0; var a${c}2 = a${c}0; var a${c}3 = a${c}0;`).join('\n')}

  for (var s = 0; s < ${ci}; s += ${slab}) {
    let sl = min(${slab}, ${ci} - s);
    workgroupBarrier();
${tileLoad}
    workgroupBarrier();
    for (var ci = 0; ci < sl; ci++) {
      let wrow = (s + ci) * 9;
${innerLoop}
    }
  }
${Array.from({ length: coc }, (_, c) => `  {
    let co = cb + ${c};
    let al = alpha[co];
${[0, 1, 2, 3].map((p) => `    {
      let x = x0 + ${p & 1};
      let y = y0 + ${p >> 1};
      if (x < ${ow} && y < ${oh}) {
        let a = a${c}${p};
        let v = select(al * a, a, a >= 0.0);
        let o = co * ${oh * ow} + y * ${ow} + x;
        dst[o] = f16(${residual ? 'v + f32(res[o])' : 'v'});
      }
    }`).join('\n')}
  }`).join('\n')}
}`
}

/**
 * One-shot f16 -> f32 weight widening shader.
 */
export const WGSL_TO_F32 = /* wgsl */`
enable f16;
@group(0) @binding(0) var<storage, read> src: array<f16>;
@group(0) @binding(1) var<storage, read_write> dst: array<f32>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i < arrayLength(&src)) { dst[i] = f32(src[i]); }
}`

/**
 * One-shot f32 -> f16 weight conversion shader.
 */
export const WGSL_TO_F16 = /* wgsl */`
enable f16;
@group(0) @binding(0) var<storage, read> src: array<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<f16>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i < arrayLength(&src)) { dst[i] = f16(src[i]); }
}`
