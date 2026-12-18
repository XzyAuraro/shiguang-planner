'use strict';

// Browser-local PP-OCRv4 Web Worker powered by ONNX Runtime Web (WASM).
// All OCR computation runs strictly inside the user's browser; images never leave the device.

const MODEL_CACHE = 'shiguang-ocr-models-v1';
const ASSETS = {
  ortJs: '/vendor/ort/ort.wasm.min.js',
  wasmPaths: '/vendor/ort/',
  detModel: '/ocr-models/ch_PP-OCRv4_det_infer.onnx',
  recModel: '/ocr-models/ch_PP-OCRv4_rec_infer.onnx',
  keys: '/ocr-models/ppocr_keys_v1.txt',
};

let detSession = null;
let recSession = null;
let charDict = null;
let initPromise = null;

function notify(jobId, stage, progress, detail) {
  self.postMessage({ type: 'progress', jobId, stage, progress, detail });
}

async function fetchWithProgress(url, label, onBytes) {
  let cache = null;
  try {
    if (typeof caches !== 'undefined') cache = await caches.open(MODEL_CACHE);
  } catch {
    cache = null;
  }

  if (cache) {
    try {
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        const buf = await cached.arrayBuffer();
        if (onBytes) onBytes(buf.byteLength, buf.byteLength, true);
        return buf;
      }
    } catch {
      // Ignore cache read error and fall back to network.
    }
  }

  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('无法下载识别资源（' + label + '，HTTP ' + res.status + '）');

  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || !res.body.getReader) {
    const buf = await res.arrayBuffer();
    if (onBytes) onBytes(buf.byteLength, total || buf.byteLength, false);
    if (cache) {
      try {
        await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
      } catch {}
    }
    return buf;
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    if (onBytes) onBytes(loaded, total || loaded, false);
  }

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const buf = merged.buffer;
  if (cache) {
    try {
      await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch {}
  }
  return buf;
}

async function ensureEngine(jobId) {
  if (detSession && recSession && charDict) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      notify(jobId, 'loading', 5, '正在初始化本地识别引擎…');
      if (typeof self.ort === 'undefined') {
        importScripts(ASSETS.ortJs);
      }
      const ort = self.ort;
      ort.env.wasm.wasmPaths = ASSETS.wasmPaths;
      // Single-threaded SIMD WASM works across all desktop/mobile browsers without SharedArrayBuffer/COOP.
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.simd = true;
      ort.env.wasm.proxy = false;

      const bytesState = { det: 0, rec: 0, detTotal: 4745517, recTotal: 10857958 };
      const reportDownload = () => {
        const done = bytesState.det + bytesState.rec;
        const total = bytesState.detTotal + bytesState.recTotal;
        const pct = Math.min(38, 8 + Math.round((done / Math.max(1, total)) * 30));
        const mbDone = (done / 1048576).toFixed(1);
        const mbTotal = (total / 1048576).toFixed(1);
        notify(jobId, 'loading', pct, '正在加载本地中文 OCR 模型（' + mbDone + ' / ' + mbTotal + ' MB，加载后自动缓存）…');
      };

      const [detBuf, recBuf, keysBuf] = await Promise.all([
        fetchWithProgress(ASSETS.detModel, '文字检测模型', (loaded, total) => {
          bytesState.det = loaded;
          if (total) bytesState.detTotal = total;
          reportDownload();
        }),
        fetchWithProgress(ASSETS.recModel, '文字识别模型', (loaded, total) => {
          bytesState.rec = loaded;
          if (total) bytesState.recTotal = total;
          reportDownload();
        }),
        fetchWithProgress(ASSETS.keys, '中文词典'),
      ]);

      notify(jobId, 'loading', 40, '正在编译 WebAssembly 推理引擎…');
      const keysText = new TextDecoder('utf-8').decode(keysBuf);
      const rawLines = keysText.replace(/\r/g, '').split('\n');
      if (rawLines.length && rawLines[rawLines.length - 1] === '') rawLines.pop();
      // Exact PaddleOCR / RapidOCR CTC dictionary layout: index 0 = blank, 1..N = keys, N+1 = space.
      charDict = ['blank', ...rawLines, ' '];

      const opts = {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      };
      detSession = await ort.InferenceSession.create(new Uint8Array(detBuf), opts);
      notify(jobId, 'loading', 46, '正在加载中文识别网络…');
      recSession = await ort.InferenceSession.create(new Uint8Array(recBuf), opts);
      notify(jobId, 'loading', 50, '本地识别引擎已就绪');
    } catch (err) {
      initPromise = null;
      detSession = null;
      recSession = null;
      charDict = null;
      throw err;
    }
  })();

  return initPromise;
}

// Bilinear resize from source RGBA to BGR CHW Float32 tensor for DBNet detection.
function preprocessDet(rgba, srcW, srcH) {
  const maxSide = 1440;
  let ratio = 1;
  const longest = Math.max(srcW, srcH);
  if (longest > maxSide) {
    ratio = maxSide / longest;
  } else if (longest < 640 && longest > 0) {
    // Gently upscale small/low-res screenshots so small Chinese glyphs remain crisp.
    ratio = Math.min(2, 736 / longest);
  }

  let detW = Math.max(32, Math.round((srcW * ratio) / 32) * 32);
  let detH = Math.max(32, Math.round((srcH * ratio) / 32) * 32);

  // Guard mobile peak memory if aspect ratio is extreme.
  const maxPixels = 1440 * 1440;
  if (detW * detH > maxPixels) {
    const shrink = Math.sqrt(maxPixels / (detW * detH));
    detW = Math.max(32, Math.floor((detW * shrink) / 32) * 32);
    detH = Math.max(32, Math.floor((detH * shrink) / 32) * 32);
  }

  const area = detW * detH;
  const data = new Float32Array(3 * area);
  const scaleX = srcW / detW;
  const scaleY = srcH / detH;

  // PaddleOCR det mean/std applied to BGR channels (OpenCV convention).
  const m0 = 0.485, s0 = 1 / (255 * 0.229);
  const m1 = 0.456, s1 = 1 / (255 * 0.224);
  const m2 = 0.406, s2 = 1 / (255 * 0.225);
  const invS0 = 1 / 0.229, invS1 = 1 / 0.224, invS2 = 1 / 0.225;

  for (let y = 0; y < detH; y++) {
    const fy = (y + 0.5) * scaleY - 0.5;
    const y0 = fy < 0 ? 0 : fy >= srcH - 1 ? srcH - 1 : Math.floor(fy);
    const y1 = y0 + 1 < srcH ? y0 + 1 : y0;
    const wy = fy < 0 ? 0 : fy > srcH - 1 ? 0 : fy - y0;
    const wy0 = 1 - wy;
    const row0 = y0 * srcW * 4;
    const row1 = y1 * srcW * 4;
    const dstRow = y * detW;

    for (let x = 0; x < detW; x++) {
      const fx = (x + 0.5) * scaleX - 0.5;
      const x0 = fx < 0 ? 0 : fx >= srcW - 1 ? srcW - 1 : Math.floor(fx);
      const x1 = x0 + 1 < srcW ? x0 + 1 : x0;
      const wx = fx < 0 ? 0 : fx > srcW - 1 ? 0 : fx - x0;
      const wx0 = 1 - wx;

      const i00 = row0 + x0 * 4;
      const i01 = row0 + x1 * 4;
      const i10 = row1 + x0 * 4;
      const i11 = row1 + x1 * 4;

      const w00 = wy0 * wx0, w01 = wy0 * wx, w10 = wy * wx0, w11 = wy * wx;
      const r = rgba[i00] * w00 + rgba[i01] * w01 + rgba[i10] * w10 + rgba[i11] * w11;
      const g = rgba[i00 + 1] * w00 + rgba[i01 + 1] * w01 + rgba[i10 + 1] * w10 + rgba[i11 + 1] * w11;
      const b = rgba[i00 + 2] * w00 + rgba[i01 + 2] * w01 + rgba[i10 + 2] * w10 + rgba[i11 + 2] * w11;

      const p = dstRow + x;
      data[p] = b * s0 - m0 * invS0;
      data[area + p] = g * s1 - m1 * invS1;
      data[2 * area + p] = r * s2 - m2 * invS2;
    }
  }

  return { tensor: new self.ort.Tensor('float32', data, [1, 3, detH, detW]), detW, detH };
}

// Pure-JS DBNet post-processing: threshold -> 2x2 dilation -> 8-connected components -> unclip.
function postProcessDB(pred, detW, detH, srcW, srcH) {
  const thresh = 0.3;
  const boxThresh = 0.45;
  const unclipRatio = 1.55;
  const len = detW * detH;

  const bin = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    if (pred[i] > thresh) bin[i] = 1;
  }

  // 2x2 dilation matching RapidOCR kernel [[1,1],[1,1]] without merging adjacent table rows.
  const mask = new Uint8Array(len);
  for (let y = 0; y < detH; y++) {
    const row = y * detW;
    const nextRow = y + 1 < detH ? (y + 1) * detW : row;
    for (let x = 0; x < detW; x++) {
      const nx = x + 1 < detW ? x + 1 : x;
      if (bin[row + x] || bin[row + nx] || bin[nextRow + x] || bin[nextRow + nx]) {
        mask[row + x] = 1;
      }
    }
  }

  const visited = new Uint8Array(len);
  const queue = new Int32Array(len);
  const boxes = [];
  const scaleX = srcW / detW;
  const scaleY = srcH / detH;

  for (let i = 0; i < len; i++) {
    if (!mask[i] || visited[i]) continue;
    visited[i] = 1;
    let qHead = 0, qTail = 0;
    queue[qTail++] = i;

    let minX = i % detW, maxX = minX;
    let minY = (i / detW) | 0, maxY = minY;
    let count = 0;

    while (qHead < qTail) {
      const cur = queue[qHead++];
      count++;
      const cx = cur % detW;
      const cy = (cur / detW) | 0;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      // 8-connected neighbors
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= detH) continue;
        const nrow = ny * detW;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= detW) continue;
          const ni = nrow + nx;
          if (mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            queue[qTail++] = ni;
          }
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 3 || bh < 3 || count < 6) continue;

    // Fast box score (mean probability inside bounding box).
    let probSum = 0;
    for (let y = minY; y <= maxY; y++) {
      const row = y * detW;
      for (let x = minX; x <= maxX; x++) {
        probSum += pred[row + x];
      }
    }
    const score = probSum / (bw * bh);
    if (score < boxThresh) continue;

    // DBNet unclip expansion: distance = area * unclip_ratio / perimeter.
    const dist = (bw * bh * unclipRatio) / (2 * (bw + bh));
    // Keep vertical expansion slightly tighter than horizontal so dense table rows stay separated.
    const distX = dist * 1.05;
    const distY = dist * 0.85;

    const x0 = Math.max(0, Math.floor((minX - distX) * scaleX));
    const y0 = Math.max(0, Math.floor((minY - distY) * scaleY));
    const x1 = Math.min(srcW, Math.ceil((maxX + 1 + distX) * scaleX));
    const y1 = Math.min(srcH, Math.ceil((maxY + 1 + distY) * scaleY));
    const ow = x1 - x0;
    const oh = y1 - y0;
    if (ow < 6 || oh < 6) continue;

    boxes.push({ x0, y0, x1, y1, w: ow, h: oh, detScore: score });
    if (boxes.length >= 600) break;
  }

  // Sort top-to-bottom, left-to-right.
  boxes.sort((a, b) => {
    const dy = a.y0 - b.y0;
    const hRef = Math.min(a.h, b.h) * 0.5;
    if (Math.abs(dy) > hRef) return dy;
    return a.x0 - b.x0;
  });

  return boxes;
}

// Crop box from full-res RGBA, bilinearly resize to height=48, BGR [-1, 1] CHW into batch buffer.
function fillRecBatchItem(rgba, srcW, srcH, box, outData, batchIdx, batchW) {
  const recH = 48;
  const vertical = box.h > box.w * 1.6 && box.h >= 36;
  const effW = vertical ? box.h : box.w;
  const effH = vertical ? box.w : box.h;
  const resizedW = Math.min(batchW, Math.max(8, Math.ceil((recH * effW) / Math.max(1, effH))));

  const plane = recH * batchW;
  const base = batchIdx * 3 * plane;
  const scaleX = effW / resizedW;
  const scaleY = effH / recH;

  for (let y = 0; y < recH; y++) {
    const fy = (y + 0.5) * scaleY - 0.5;
    const dstRow = y * batchW;
    for (let x = 0; x < resizedW; x++) {
      const fx = (x + 0.5) * scaleX - 0.5;
      // Map back to original image coordinates (rotate 90 deg CCW if vertical text).
      let sx, sy;
      if (vertical) {
        sx = box.x0 + fy;
        sy = box.y1 - 1 - fx;
      } else {
        sx = box.x0 + fx;
        sy = box.y0 + fy;
      }
      const x0 = sx < 0 ? 0 : sx >= srcW - 1 ? srcW - 1 : Math.floor(sx);
      const y0 = sy < 0 ? 0 : sy >= srcH - 1 ? srcH - 1 : Math.floor(sy);
      const x1 = x0 + 1 < srcW ? x0 + 1 : x0;
      const y1 = y0 + 1 < srcH ? y0 + 1 : y0;
      const wx = sx < 0 ? 0 : sx > srcW - 1 ? 0 : sx - x0;
      const wy = sy < 0 ? 0 : sy > srcH - 1 ? 0 : sy - y0;
      const wx0 = 1 - wx, wy0 = 1 - wy;

      const i00 = (y0 * srcW + x0) * 4;
      const i01 = (y0 * srcW + x1) * 4;
      const i10 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const w00 = wy0 * wx0, w01 = wy0 * wx, w10 = wy * wx0, w11 = wy * wx;

      const r = rgba[i00] * w00 + rgba[i01] * w01 + rgba[i10] * w10 + rgba[i11] * w11;
      const g = rgba[i00 + 1] * w00 + rgba[i01 + 1] * w01 + rgba[i10 + 1] * w10 + rgba[i11 + 1] * w11;
      const b = rgba[i00 + 2] * w00 + rgba[i01 + 2] * w01 + rgba[i10 + 2] * w10 + rgba[i11 + 2] * w11;

      const p = dstRow + x;
      // BGR normalized to [-1, 1] (exact match to PaddleOCR / RapidOCR).
      outData[base + p] = b / 127.5 - 1.0;
      outData[base + plane + p] = g / 127.5 - 1.0;
      outData[base + 2 * plane + p] = r / 127.5 - 1.0;
    }
  }
}

function decodeCTC(logits, batchSize, seqLen, numClasses) {
  const results = [];
  for (let b = 0; b < batchSize; b++) {
    let text = '';
    let probSum = 0;
    let charCount = 0;
    let prevIdx = -1;
    const bOff = b * seqLen * numClasses;

    for (let t = 0; t < seqLen; t++) {
      const tOff = bOff + t * numClasses;
      let maxIdx = 0;
      let maxProb = logits[tOff];
      for (let c = 1; c < numClasses; c++) {
        const v = logits[tOff + c];
        if (v > maxProb) {
          maxProb = v;
          maxIdx = c;
        }
      }
      if (maxIdx !== 0 && !(t > 0 && maxIdx === prevIdx)) {
        const ch = charDict[maxIdx];
        if (ch !== undefined && ch !== 'blank') {
          text += ch;
          probSum += maxProb;
          charCount++;
        }
      }
      prevIdx = maxIdx;
    }

    const score = charCount > 0 ? probSum / charCount : 0;
    results.push({ text: text.trim(), score });
  }
  return results;
}

async function recognizeImage(jobId, rgbaBuffer, width, height) {
  const t0 = performance.now();
  await ensureEngine(jobId);

  const rgba = new Uint8ClampedArray(rgbaBuffer);
  notify(jobId, 'detecting', 54, '正在检测表格与文字区域…');

  const { tensor: detTensor, detW, detH } = preprocessDet(rgba, width, height);
  const detInputName = detSession.inputNames[0];
  const detOutputName = detSession.outputNames[0];
  const detOut = await detSession.run({ [detInputName]: detTensor });
  const predData = detOut[detOutputName].data;

  const boxes = postProcessDB(predData, detW, detH, width, height);
  if (!boxes.length) {
    return { blocks: [], elapsedMs: Math.round(performance.now() - t0) };
  }

  // Sort by aspect ratio for minimal right-padding waste during batched CRNN inference.
  const indexed = boxes.map((box, idx) => {
    const vertical = box.h > box.w * 1.6 && box.h >= 36;
    const effW = vertical ? box.h : box.w;
    const effH = vertical ? box.w : box.h;
    const targetW = Math.min(1280, Math.max(16, Math.ceil((48 * effW) / Math.max(1, effH))));
    return { idx, box, targetW };
  });
  indexed.sort((a, b) => a.targetW - b.targetW);

  const recInputName = recSession.inputNames[0];
  const recOutputName = recSession.outputNames[0];
  const batchSize = 4;
  const recognized = new Array(boxes.length);

  for (let start = 0; start < indexed.length; start += batchSize) {
    const slice = indexed.slice(start, start + batchSize);
    const curB = slice.length;
    const maxW = Math.max(32, Math.ceil(slice[curB - 1].targetW / 4) * 4);
    const batchData = new Float32Array(curB * 3 * 48 * maxW);

    for (let i = 0; i < curB; i++) {
      fillRecBatchItem(rgba, width, height, slice[i].box, batchData, i, maxW);
    }

    const recTensor = new self.ort.Tensor('float32', batchData, [curB, 3, 48, maxW]);
    const recOut = await recSession.run({ [recInputName]: recTensor });
    const outTensor = recOut[recOutputName];
    const [, seqLen, numClasses] = outTensor.dims;
    const decoded = decodeCTC(outTensor.data, curB, seqLen, numClasses);

    for (let i = 0; i < curB; i++) {
      recognized[slice[i].idx] = decoded[i];
    }

    const doneCount = Math.min(indexed.length, start + curB);
    const pct = 60 + Math.round((doneCount / indexed.length) * 38);
    notify(jobId, 'recognizing', pct, '正在识别文字内容（' + doneCount + ' / ' + indexed.length + '）…');
  }

  const blocks = [];
  for (let i = 0; i < boxes.length; i++) {
    const rec = recognized[i];
    if (!rec || !rec.text || rec.score < 0.45) continue;
    const b = boxes[i];
    blocks.push({
      text: rec.text,
      score: Math.round(rec.score * 1000) / 1000,
      box: [b.x0, b.y0, b.x1, b.y1],
      cx: (b.x0 + b.x1) / 2,
      cy: (b.y0 + b.y1) / 2,
      w: b.w,
      h: b.h,
    });
  }

  notify(jobId, 'done', 100, '识别完成');
  return { blocks, elapsedMs: Math.round(performance.now() - t0) };
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  if (msg.type === 'warmup') {
    try {
      await ensureEngine(msg.jobId || 'warmup');
      self.postMessage({ type: 'warmed', jobId: msg.jobId || 'warmup' });
    } catch (err) {
      self.postMessage({ type: 'error', jobId: msg.jobId || 'warmup', error: err.message || String(err) });
    }
    return;
  }

  if (msg.type === 'recognize') {
    try {
      const result = await recognizeImage(msg.jobId, msg.rgba, msg.width, msg.height);
      self.postMessage({ type: 'result', jobId: msg.jobId, ...result });
    } catch (err) {
      self.postMessage({ type: 'error', jobId: msg.jobId, error: err.message || '图片识别失败' });
    }
  }
};
