/* 우리 모임 앱이 쓴 코드 (libheif 가 아님). 라이브러리는 옆의 libheif.js · libheif.wasm 두 파일이고 고치지 않은 원본 (README.txt)
 * HEIC(고효율) 사진 한 장을 이 기기 안에서 풀어 작은 그림(ImageBitmap)으로 돌려줌. 화면을 멈추지 않게 워커에서.
 *   받음 { buf: 파일 내용(ArrayBuffer), side: 긴 변 px, max: 받을 수 있는 화소 수 }
 *   보냄 { stage: 'ready' } 라이브러리를 다 불러옴 → { bmp, W, H, heap } 또는 { err: 'load' | 'big' | 'bad' }
 * 주소의 ?v= 를 라이브러리 두 파일에도 그대로 붙임 (index.html 의 HEIF_V 하나로 셋이 같이 바뀜). 이 파일만 고쳐도 HEIF_V 를 바꿀 것 (1년 보관) */
'use strict';
const V = self.location.search;
let lib = null;

async function load() {
  if (lib) return lib;
  if (typeof self.libheif !== 'function') importScripts(`libheif.js${V}`);
  const res = await fetch(`libheif.wasm${V}`);
  if (!res.ok) throw new Error(`wasm ${res.status}`);
  const quiet = () => { };
  lib = self.libheif({ wasmBinary: await res.arrayBuffer(), print: quiet, printErr: quiet });
  return lib;
}
/** Display P3 로 찍은 사진인지 (아이폰 · 삼성). libheif 는 색 공간을 바꾸지 않아서, 알려 주지 않으면 색이 옅어짐. 파일 앞쪽의 색 정보(nclx 의 primaries 12 또는 ICC 이름)만 봄 */
function isP3(buf) {
  const s = new TextDecoder('latin1').decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 131072)));
  return /colrnclx\0\x0c/.test(s) || /D\0?i\0?s\0?p\0?l\0?a\0?y\0? \0?P\0?3|D\0?C\0?I\0?-\0?P\0?3\0? \0?D\0?6\0?5/.test(s);
}
/** 라이브러리 메모리의 큰 그림(RGBA)을 k×k 칸 평균으로 바로 줄임: 원본 크기의 사본을 하나 더 만들지 않게 */
function shrink(src, stride, w, h, k, p3) {
  const W = Math.max(1, Math.floor(w / k)), H = Math.max(1, Math.floor(h / k));
  const out = p3 ? new ImageData(W, H, { colorSpace: 'display-p3' }) : new ImageData(W, H), d = out.data;
  if (k === 1) {
    for (let y = 0; y < H; y++) d.set(src.subarray(y * stride, y * stride + W * 4), y * W * 4);
    return out;
  }
  const n = k * k, sum = new Uint32Array(W * 4);
  for (let y = 0; y < H; y++) {
    sum.fill(0);
    for (let j = 0; j < k; j++) {
      let p = (y * k + j) * stride;
      for (let x = 0; x < W * 4; x += 4) {
        for (let i = 0; i < k; i++, p += 4) { sum[x] += src[p]; sum[x + 1] += src[p + 1]; sum[x + 2] += src[p + 2]; sum[x + 3] += src[p + 3]; }
      }
    }
    for (let x = 0, o = y * W * 4; x < W * 4; x++, o++) d[o] = sum[x] / n;
  }
  return out;
}
async function decode(L, { buf, side, max }) {
  const bad = (why, kind = 'bad') => Object.assign(new Error(why), { kind });
  const ctx = L.heif_context_alloc();
  let hd = null, r = null;
  try {
    if (L.heif_context_read_from_memory(ctx, buf).code !== L.heif_error_code.heif_error_Ok) throw bad('read');
    hd = L.heif_js_context_get_primary_image_handle(ctx); // 여러 장이 든 파일은 대표 사진
    if (!hd || hd.code) { hd = null; throw bad('primary'); }
    const w = L.heif_image_handle_get_width(hd), h = L.heif_image_handle_get_height(hd);
    if (!(w > 0 && h > 0)) throw bad('size');
    if (w * h > max) throw bad(`${w}x${h}`, 'big'); // 풀기 전에 크기만 보고
    r = L.heif_js_decode_image2(hd, L.heif_colorspace.heif_colorspace_RGB, L.heif_chroma.heif_chroma_interleaved_RGBA); // 돌리기 · 뒤집기는 여기서 이미 반영됨
    const ch = r && !r.code && r.channels && r.channels.find(c => c.id === L.heif_channel.heif_channel_interleaved);
    if (!ch) {
      const oom = r && r.code === L.heif_error_code.heif_error_Memory_allocation_error;
      r = r && r.image ? r : null;
      throw bad('decode', oom ? 'big' : 'bad');
    }
    const img = shrink(ch.data, ch.stride, ch.width, ch.height, Math.max(1, Math.floor(Math.max(ch.width, ch.height) / side)), isP3(buf));
    const s = Math.min(1, side / Math.max(img.width, img.height));
    return s < 1
      ? await createImageBitmap(img, { resizeWidth: Math.max(1, Math.round(img.width * s)), resizeHeight: Math.max(1, Math.round(img.height * s)), resizeQuality: 'high' })
      : await createImageBitmap(img);
  } finally { // 다음 사진을 위해 돌려줌 (라이브러리가 멈췄으면 페이지가 워커를 통째로 끝냄)
    try { if (r) L.heif_image_release(r.image); if (hd) L.heif_image_handle_release(hd); L.heif_context_free(ctx); } catch (e) { /* 끝낼 워커 */ }
  }
}
self.onmessage = async e => {
  let L;
  try { L = await load(); } catch (x) { self.postMessage({ err: 'load', why: String(x && x.message || x) }); return; }
  self.postMessage({ stage: 'ready' });
  try {
    const bmp = await decode(L, e.data);
    self.postMessage({ bmp, W: bmp.width, H: bmp.height, heap: L.HEAPU8.length }, [bmp]);
  } catch (x) {
    const why = String(x && x.message || x);
    self.postMessage({ err: (x && x.kind) || (/memory|alloc|OOM/i.test(why) ? 'big' : 'bad'), why }); // 이 기기의 메모리가 모자람 = 이 기기에는 너무 큰 사진
  }
};
