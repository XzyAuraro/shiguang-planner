'use strict';

// Screenshot OCR Studio UI controller (lazy-loaded on demand from planner.js).
(function (root) {
  const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif']);
  const ALLOWED_EXT = /\.(png|jpe?g|webp|bmp|gif)$/i;
  const MODES = ['', '闭卷', '开卷', '半开卷', '机考', '口试'];

  let worker = null;
  let jobSeq = 0;
  let activeJob = null;
  let aiStatusCache = null;

  async function checkAiAvailable() {
    if (aiStatusCache !== null) return aiStatusCache;
    try {
      const r = await fetch('/api/ai/status', { cache: 'no-store', credentials: 'same-origin' });
      if (!r.ok) return false;
      const data = await r.json();
      aiStatusCache = !!data.deepseek;
      return aiStatusCache;
    } catch {
      return false;
    }
  }

  async function refineWithDeepSeek(rawText, baseDate) {
    const r = await fetch('/api/ai/parse-ocr', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Study': '1' },
      body: JSON.stringify({ rawText, baseDate }),
      signal: AbortSignal.timeout(30000),
    });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error || 'AI 整理暂时不可用');
    return Array.isArray(out.exams) ? out.exams : [];
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker('/ocr-worker.js');
    worker.onmessage = (e) => {
      const msg = e.data || {};
      if (!activeJob || msg.jobId !== activeJob.jobId) return;
      if (msg.type === 'progress') {
        activeJob.onProgress?.(msg);
      } else if (msg.type === 'result') {
        const cb = activeJob.resolve;
        clearTimeout(activeJob.timer);
        activeJob = null;
        cb(msg);
      } else if (msg.type === 'error') {
        const cb = activeJob.reject;
        clearTimeout(activeJob.timer);
        activeJob = null;
        cb(new Error(msg.error || '图片识别失败'));
      }
    };
    worker.onerror = (err) => {
      const msg = err?.message || '本地识别引擎异常中断';
      if (activeJob) {
        const cb = activeJob.reject;
        clearTimeout(activeJob.timer);
        activeJob = null;
        cb(new Error(msg));
      }
      try { worker.terminate(); } catch {}
      worker = null;
    };
    return worker;
  }

  function decodeImageToRgba(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const natW = img.naturalWidth || img.width;
          const natH = img.naturalHeight || img.height;
          if (!natW || !natH) {
            URL.revokeObjectURL(url);
            reject(new Error('无法读取图片尺寸，请换一张截图重试。'));
            return;
          }
          const maxSide = 1800;
          const scale = Math.max(natW, natH) > maxSide ? maxSide / Math.max(natW, natH) : 1;
          const w = Math.max(1, Math.round(natW * scale));
          const h = Math.max(1, Math.round(natH * scale));

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          const rgba = imageData.data;

          const step = Math.max(4, Math.floor((w * h) / 400) * 4);
          let minL = 255, maxL = 0;
          for (let i = 0; i < rgba.length; i += step) {
            const lum = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
            if (lum < minL) minL = lum;
            if (lum > maxL) maxL = lum;
          }
          URL.revokeObjectURL(url);
          if (maxL - minL < 8) {
            resolve({ rgba: null, width: w, height: h, blank: true });
            return;
          }
          resolve({ rgba, width: w, height: h, blank: false });
        } catch {
          URL.revokeObjectURL(url);
          reject(new Error('图片解码失败，请确认文件未损坏。'));
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('无法打开这张图片，请使用 PNG、JPG 或 WebP 格式。'));
      };
      img.src = url;
    });
  }

  function runWorkerOcr(rgba, width, height, onProgress) {
    return new Promise((resolve, reject) => {
      const w = ensureWorker();
      const jobId = 'ocr-' + (++jobSeq);
      const timer = setTimeout(() => {
        if (activeJob && activeJob.jobId === jobId) {
          activeJob = null;
          try { w.terminate(); } catch {}
          worker = null;
          reject(new Error('识别耗时过长已中止，请裁剪无关区域或换清晰截图重试。'));
        }
      }, 150000);

      activeJob = { jobId, resolve, reject, onProgress, timer };
      const buffer = rgba.buffer.slice(0);
      w.postMessage({ type: 'recognize', jobId, rgba: buffer, width, height }, [buffer]);
    });
  }

  function svgIcon(name, size = 18) {
    const map = {
      image: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm1 11 4-4 3 3 4-5 3 6M8.5 9.5a1 1 0 1 0 0 .01',
      shield: 'M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3zm-2.5 9 2 2 3.5-4',
      upload: 'M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
      eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zm10-2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
      trash: 'M4 7h16m-10 4v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
      plus: 'M12 5v14M5 12h14',
      close: 'M6 6l12 12M6 18 18 6',
      check: 'm5 12 4 4 10-10',
      zoom: 'M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm10 2-4.35-4.35M11 8v6M8 11h6',
      refresh: 'M3 12a9 9 0 0 1 15.5-6.3L21 8m0-5v5h-5M21 12a9 9 0 0 1-15.5 6.3L3 16m0 5v-5h5',
      pen: 'm16 4 4 4M4 16 17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z',
    };
    return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${map[name] || ''}"/></svg>`;
  }

  function formatCompactMeta(item) {
    const parts = [];
    if (item.examDate && /^\d{4}-\d{2}-\d{2}$/.test(item.examDate)) {
      const [y, m, d] = item.examDate.split('-');
      parts.push(`${Number(m)}月${Number(d)}日`);
    } else {
      parts.push('待填日期');
    }
    if (item.startTime) {
      parts.push(item.endTime ? `${item.startTime}–${item.endTime}` : item.startTime);
    }
    if (item.location) parts.push(item.location);
    if (item.mode) parts.push(item.mode);
    if (item.note) parts.push(item.note);
    return parts.join(' · ');
  }

  function openScreenshotStudio(opts = {}) {
    const modal = document.getElementById('modal');
    if (!modal) return;

    const getBaseDate = opts.getBaseDate || (() => new Date().toISOString().slice(0, 10));
    const getExistingNames = opts.getExistingNames || (() => []);
    const getExistingCount = opts.getExistingCount || (() => 0);
    const onConfirm = opts.onConfirm || (() => {});
    const onFallbackTable = opts.onFallbackTable || (() => {});

    const session = {
      images: [],
      items: [],
      expandedIds: new Set(),
      processing: false,
      progress: { pct: 0, detail: '' },
      bannerError: '',
      previewImageId: '',
      showPreview: false,
      zoomed: false,
      filter: 'all',
      closed: false,
    };

    let processingLoopRunning = false;

    checkAiAvailable().then((ok) => {
      if (ok && !session.closed) {
        const badge = modal.querySelector('.ocr-privacy');
        if (badge) badge.innerHTML = `${svgIcon('shield', 13)}本地识字 + AI 整理`;
      }
    });

    function reevaluate() {
      session.items = root.ExamParser.evaluateItems(session.items, {
        baseDate: getBaseDate(),
        existingNames: getExistingNames(),
      });
    }

    function cleanup() {
      if (session.closed) return;
      session.closed = true;
      document.removeEventListener('paste', onPaste);
      modal.classList.remove('ocr-dialog');
      for (const im of session.images) {
        try { URL.revokeObjectURL(im.url); } catch {}
      }
      session.images = [];
    }

    modal.addEventListener('close', cleanup, { once: true });

    function onPaste(e) {
      if (session.closed || !modal.open) return;
      const dt = e.clipboardData;
      if (!dt) return;
      const files = [];
      for (const item of dt.items || []) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(new File([f], '粘贴截图-' + (session.images.length + files.length + 1) + '.png', { type: f.type || 'image/png' }));
        }
      }
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    }
    document.addEventListener('paste', onPaste);

    function validateFile(file) {
      if (!file) return '未读取到文件。';
      const typeOk = (file.type && (ALLOWED_TYPES.has(file.type) || file.type.startsWith('image/'))) || ALLOWED_EXT.test(file.name || '');
      if (!typeOk) return `「${file.name || '所选文件'}」不是支持的图片格式，请上传 PNG、JPG 或 WebP 截图。`;
      if (file.size > 20 * 1024 * 1024) return `「${file.name}」超过 20 MB，请裁剪后重试。`;
      if (file.size === 0) return `「${file.name}」为空文件，请重新选择。`;
      return '';
    }

    function addFiles(fileList) {
      session.bannerError = '';
      const arr = Array.from(fileList || []);
      if (!arr.length) return;
      const errors = [];
      let added = 0;

      for (const file of arr) {
        if (session.images.length >= 8) {
          errors.push('单次最多连续导入 8 张截图。');
          break;
        }
        const err = validateFile(file);
        if (err) {
          errors.push(err);
          continue;
        }
        const id = 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
        const url = URL.createObjectURL(file);
        session.images.push({
          id,
          name: file.name || ('考试截图 ' + (session.images.length + 1)),
          url,
          file,
          status: 'queued',
          count: 0,
          rawText: '',
          error: '',
        });
        if (!session.previewImageId) session.previewImageId = id;
        added++;
      }

      if (errors.length) session.bannerError = errors[0];
      renderModal();
      if (added > 0) drainQueue();
    }

    async function drainQueue() {
      if (processingLoopRunning) return;
      processingLoopRunning = true;

      try {
        while (!session.closed) {
          const next = session.images.find(im => im.status === 'queued');
          if (!next) break;
          next.status = 'running';
          next.error = '';
          session.processing = true;
          session.progress = { pct: 6, detail: `正在准备「${next.name}」…` };
          renderModal();

          try {
            const decoded = await decodeImageToRgba(next.file);
            if (session.closed || !session.images.includes(next)) continue;

            if (decoded.blank || !decoded.rgba) {
              next.status = 'empty';
              next.error = '图片为空白或对比度过低，未检测到文字。';
              renderModal();
              continue;
            }

            const ocrRes = await runWorkerOcr(decoded.rgba, decoded.width, decoded.height, (p) => {
              if (session.closed) return;
              session.progress = { pct: p.progress || 10, detail: p.detail || '正在识别…' };
              updateProgressDom();
            });
            if (session.closed || !session.images.includes(next)) continue;

            const parsed = root.ExamParser.parseOcrBlocks(ocrRes.blocks || [], {
              baseDate: getBaseDate(),
              sourceId: next.id,
              imageWidth: decoded.width,
              imageHeight: decoded.height,
              existingNames: getExistingNames(),
            });

            next.rawText = parsed.rawText || '';
            let finalExams = parsed.exams;

            if (next.rawText && await checkAiAvailable()) {
              try {
                session.progress = { pct: 95, detail: '正在请 DeepSeek 智能整理科目与时间…' };
                updateProgressDom();
                const aiRows = await refineWithDeepSeek(next.rawText, getBaseDate());
                if (aiRows.length) {
                  const mapped = aiRows.map((x, idx) => ({
                    id: next.id + '-ai-' + idx + '-' + Math.random().toString(36).slice(2, 6),
                    sourceId: next.id,
                    selected: true,
                    name: String(x.name || '').trim(),
                    examDate: String(x.examDate || '').trim(),
                    startTime: String(x.startTime || '').trim(),
                    endTime: String(x.endTime || '').trim(),
                    duration: null,
                    location: String(x.location || '').trim(),
                    mode: String(x.mode || '').trim(),
                    note: String(x.note || '').trim(),
                    yearInferred: !!x.yearInferred,
                    confidence: 0.96,
                    aiRefined: true,
                  }));
                  finalExams = root.ExamParser.evaluateItems(mapped, {
                    baseDate: getBaseDate(),
                    existingNames: getExistingNames(),
                  });
                }
              } catch {
                // Keep local parser output gracefully if AI request fails.
              }
            }

            if (finalExams.length) {
              next.status = 'done';
              next.count = finalExams.length;
              const prevIds = new Set(session.items.map(x => x.id));
              session.items.push(...finalExams);
              reevaluate();
              let changed = false;
              for (const it of session.items) {
                if (!prevIds.has(it.id) && it.issues.some(iss => iss.code === 'duplicate_exact' || iss.code === 'duplicate_existing')) {
                  it.selected = false;
                  changed = true;
                }
              }
              if (changed) reevaluate();
            } else {
              next.status = 'empty';
              next.count = 0;
              next.error = ocrRes.blocks && ocrRes.blocks.length
                ? '已识别出部分文字，但未匹配到包含日期或时间的考试安排，请核对截图或手动补充。'
                : '未检测到清晰文字，可能是图片过于模糊或并非考试日程截图。';
            }
          } catch (err) {
            if (session.closed) break;
            next.status = 'error';
            next.error = err?.message || '识别失败，请换一张清晰截图重试。';
          }

          renderModal();
        }
      } finally {
        processingLoopRunning = false;
        session.processing = false;
        if (!session.closed) renderModal();
      }
    }

    function updateProgressDom() {
      const fill = modal.querySelector('.ocr-progress-fill');
      const label = modal.querySelector('.ocr-progress-label');
      const pctEl = modal.querySelector('.ocr-progress-pct');
      if (fill) fill.style.width = Math.max(4, Math.min(100, session.progress.pct)) + '%';
      if (label) label.textContent = session.progress.detail;
      if (pctEl) pctEl.textContent = Math.round(session.progress.pct) + '%';
    }

    function isProblemItem(it) {
      return it.selected && (it.isDuplicate || it.issues.some(i => i.level === 'error'));
    }

    function getValidationState() {
      const selected = session.items.filter(x => x.selected);
      const existingSet = new Set(getExistingNames().map(root.ExamParser.normalizeKey).filter(Boolean));
      const blocking = [];
      const seenNames = new Map();
      let hasDup = false;
      let hasSameNameDiffTime = false;

      selected.forEach((it, idx) => {
        const label = it.name || ('第 ' + (idx + 1) + ' 项');
        if (!it.name) {
          blocking.push({ type: 'missing_name', itemId: it.id, field: 'name', message: `第 ${idx + 1} 项缺少科目名称` });
        }
        if (!it.examDate || !root.ExamParser.validIsoDate(it.examDate)) {
          blocking.push({ type: 'missing_date', itemId: it.id, field: 'examDate', message: `「${label}」缺少有效考试日期` });
        }
        if (it.startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(it.startTime)) {
          blocking.push({ type: 'invalid_time', itemId: it.id, field: 'startTime', message: `「${label}」开始时间格式无效` });
        }
        if (it.endTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(it.endTime)) {
          blocking.push({ type: 'invalid_time', itemId: it.id, field: 'endTime', message: `「${label}」结束时间格式无效` });
        }
        const key = root.ExamParser.normalizeKey(it.name);
        if (key) {
          if (seenNames.has(key)) {
            hasDup = true;
            const prev = seenNames.get(key);
            if (prev.examDate !== it.examDate || prev.startTime !== it.startTime) {
              hasSameNameDiffTime = true;
            }
            blocking.push({ type: 'dup', itemId: it.id, field: 'name', message: `「${it.name}」有重复科目` });
          } else {
            seenNames.set(key, it);
          }
          if (existingSet.has(key)) {
            hasDup = true;
            blocking.push({ type: 'dup', itemId: it.id, field: 'name', message: `「${it.name}」已在计划表单中存在` });
          }
        }
      });

      const totalAfter = getExistingCount() + selected.length;
      if (totalAfter > 24) {
        blocking.push({ type: 'limit', itemId: '', field: '', message: `导入后共 ${totalAfter} 门，超过上限 24 门` });
      }

      const problemItems = session.items.filter(isProblemItem);
      return { selected, blocking, hasDup, hasSameNameDiffTime, problemCount: problemItems.length };
    }

    function rowIssueClasses(item) {
      const hasErr = item.selected && item.issues.some(i => i.level === 'error');
      const hasWarn = item.selected && item.issues.some(i => i.level === 'warn');
      const isExp = session.expandedIds.has(item.id);
      return (item.selected ? '' : ' unchecked') + (hasErr ? ' has-err' : hasWarn ? ' has-warn' : '') + (isExp ? ' expanded' : '');
    }

    function renderRowBadges(item) {
      const tags = [];
      for (const iss of item.issues) {
        // Keep compact list super clean: omit soft optional missing_time pill unless expanded
        if (iss.code === 'missing_time' && !session.expandedIds.has(item.id)) continue;
        tags.push(`<span class="ocr-pill ${iss.level === 'error' ? 'err' : 'warn'}">${esc(iss.label)}</span>`);
      }
      return tags.join('');
    }

    function locateItem(itemId, field) {
      if (!itemId) return;
      const targetItem = session.items.find(x => x.id === itemId);
      if (!targetItem) return;
      session.expandedIds.add(itemId);
      if (session.filter === 'issues' && !isProblemItem(targetItem)) {
        session.filter = 'all';
      }
      renderModal();
      const rowEl = modal.querySelector(`.ocr-row[data-id="${CSS.escape(itemId)}"]`);
      if (!rowEl) return;
      rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      rowEl.classList.remove('ocr-flash');
      void rowEl.offsetWidth;
      rowEl.classList.add('ocr-flash');
      if (field) {
        const inp = rowEl.querySelector(`[data-f="${field}"]`);
        if (inp) setTimeout(() => inp.focus(), 200);
      }
    }

    function dedupCheckedItems() {
      reevaluate();
      let unchecked = 0;
      for (const it of session.items) {
        if (it.selected && it.isExtraDuplicate) {
          it.selected = false;
          session.expandedIds.delete(it.id);
          unchecked++;
        }
      }
      if (unchecked === 0) {
        const existingSet = new Set(getExistingNames().map(root.ExamParser.normalizeKey).filter(Boolean));
        const seen = new Set();
        for (const it of session.items) {
          if (!it.selected) continue;
          const k = root.ExamParser.normalizeKey(it.name);
          if (!k) continue;
          if (seen.has(k) || existingSet.has(k)) {
            it.selected = false;
            session.expandedIds.delete(it.id);
            unchecked++;
          } else {
            seen.add(k);
          }
        }
      }
      reevaluate();
      if (session.filter === 'issues' && getValidationState().problemCount === 0) {
        session.filter = 'all';
      }
      renderModal();
      if (unchecked > 0 && typeof toast === 'function') {
        toast(`已自动取消 ${unchecked} 条重复科目`, false);
      }
    }

    function renameDuplicateItems() {
      reevaluate();
      const existingSet = new Set(getExistingNames().map(root.ExamParser.normalizeKey).filter(Boolean));
      const groups = new Map();
      for (const it of session.items) {
        if (!it.selected) continue;
        const k = root.ExamParser.normalizeKey(it.name);
        if (!k) continue;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(it);
      }
      let renamed = 0;
      for (const [k, list] of groups.entries()) {
        if (list.length > 1) {
          list.forEach((it, i) => {
            it.name = `${it.name}(${i + 1})`.slice(0, 40);
            renamed++;
          });
        } else if (existingSet.has(k)) {
          list[0].name = `${list[0].name}(2)`.slice(0, 40);
          renamed++;
        }
      }
      reevaluate();
      if (session.filter === 'issues' && getValidationState().problemCount === 0) {
        session.filter = 'all';
      }
      renderModal();
      if (renamed > 0 && typeof toast === 'function') {
        toast(`已为 ${renamed} 条同名科目自动编号区分`, false);
      }
    }

    function refreshRowStatesInPlace() {
      reevaluate();
      for (const item of session.items) {
        const rowEl = modal.querySelector(`.ocr-row[data-id="${CSS.escape(item.id)}"]`);
        if (!rowEl) continue;
        rowEl.className = 'ocr-row' + rowIssueClasses(item);

        const titleEl = rowEl.querySelector('.ocr-compact-title');
        if (titleEl) titleEl.textContent = item.name || '未命名科目';
        const metaEl = rowEl.querySelector('.ocr-compact-meta');
        if (metaEl) metaEl.textContent = formatCompactMeta(item);
        const tagsEl = rowEl.querySelector('.ocr-row-tags');
        if (tagsEl) tagsEl.innerHTML = renderRowBadges(item);

        const nameInput = rowEl.querySelector('[data-f="name"]');
        const dateInput = rowEl.querySelector('[data-f="examDate"]');
        const startInput = rowEl.querySelector('[data-f="startTime"]');
        const endInput = rowEl.querySelector('[data-f="endTime"]');

        if (nameInput) {
          nameInput.classList.toggle('field-err', item.selected && item.issues.some(i => i.code === 'missing_name' || i.code === 'duplicate_exact' || i.code === 'duplicate_name'));
          nameInput.classList.toggle('field-warn', item.selected && item.issues.some(i => i.code === 'low_confidence' || i.code === 'duplicate_existing'));
        }
        if (dateInput) {
          dateInput.classList.toggle('field-err', item.selected && item.issues.some(i => i.code === 'missing_date'));
          dateInput.classList.toggle('field-warn', item.selected && item.issues.some(i => i.code === 'year_inferred' || i.code === 'date_out_of_range'));
        }
        if (startInput) {
          startInput.classList.toggle('field-err', item.selected && item.issues.some(i => i.code === 'invalid_time'));
          startInput.classList.toggle('field-warn', item.selected && item.issues.some(i => i.code === 'missing_time'));
        }
        if (endInput) {
          endInput.classList.toggle('field-warn', item.selected && item.issues.some(i => i.code === 'invalid_end_time'));
        }
      }
      refreshSummaryAndFooter();
    }

    function refreshSummaryAndFooter() {
      const { selected, blocking, hasDup, hasSameNameDiffTime, problemCount } = getValidationState();
      const warnCount = session.items.filter(x => x.selected && x.issues.some(i => i.level === 'warn' && i.code !== 'missing_time')).length;

      const summaryEl = modal.querySelector('.ocr-summary');
      if (summaryEl) {
        summaryEl.innerHTML =
          `<span>识别到 <b>${session.items.length}</b> 门 · 已选 <b>${selected.length}</b> 门</span>` +
          (problemCount ? `<button type="button" class="ocr-filter-chip ${session.filter === 'issues' ? 'active' : ''}" data-ocr="toggleFilter">${session.filter === 'issues' ? '显示全部' : `仅看重复/待修正 (${problemCount})`}</button>` : '') +
          (!problemCount && warnCount ? `<span class="ocr-pill warn">${warnCount} 项建议核对</span>` : '');
      }

      const helperEl = modal.querySelector('.ocr-footer-helper');
      if (helperEl) {
        if (blocking.length > 0) {
          const first = blocking[0];
          const actions = [];
          if (hasDup) {
            actions.push(`<button type="button" class="ocr-fix-btn primary-soft" data-ocr="dedup">一键去重</button>`);
            if (hasSameNameDiffTime) {
              actions.push(`<button type="button" class="ocr-fix-btn" data-ocr="renameDups">自动编号区分</button>`);
            }
          }
          if (first.itemId) {
            actions.push(`<button type="button" class="ocr-fix-btn" data-ocr="locate:${esc(first.itemId)}:${esc(first.field || '')}">${hasDup ? '查看重复项' : '去修改'}</button>`);
          }
          helperEl.hidden = false;
          helperEl.innerHTML = `<span class="ocr-footer-err" role="alert">${esc(first.message)}</span><div class="ocr-footer-fixes">${actions.join('')}</div>`;
        } else {
          helperEl.hidden = true;
          helperEl.innerHTML = '';
        }
      }

      const confirmBtn = modal.querySelector('[data-ocr="confirm"]');
      if (confirmBtn) {
        confirmBtn.disabled = session.processing || selected.length === 0 || blocking.length > 0;
        confirmBtn.innerHTML = `${svgIcon('check', 16)}确认导入${selected.length ? `（${selected.length} 门）` : ''}`;
      }
    }

    function renderModal() {
      if (session.closed) return;
      reevaluate();
      const { selected, blocking, problemCount } = getValidationState();
      if (session.filter === 'issues' && problemCount === 0) session.filter = 'all';

      const visibleItems = session.filter === 'issues' ? session.items.filter(isProblemItem) : session.items;
      const previewImg = session.images.find(im => im.id === session.previewImageId) || session.images[0] || null;
      const failedImgs = session.images.filter(im => im.status === 'error' || im.status === 'empty');
      const allRawText = session.images
        .filter(im => im.rawText)
        .map(im => `【${im.name}】\n${im.rawText}`)
        .join('\n\n');

      const thumbHtml = session.images.map(im => {
        const stateText =
          im.status === 'running' ? '识别中…' :
          im.status === 'queued' ? '等待中' :
          im.status === 'done' ? `${im.count} 门` :
          im.status === 'empty' ? '未检出' : '失败';
        const stateCls =
          im.status === 'done' ? 'ok' :
          im.status === 'empty' ? 'warn' :
          im.status === 'error' ? 'err' : '';
        return `<div class="ocr-thumb ${previewImg && previewImg.id === im.id && session.showPreview ? 'active' : ''}" data-ocr="preview:${esc(im.id)}" role="button" tabindex="0" title="点击对照原图">
          <img src="${esc(im.url)}" alt="${esc(im.name)}">
          <div class="ocr-thumb-info">
            <span class="ocr-thumb-name">${esc(im.name)}</span>
            <span class="ocr-thumb-state ${stateCls}">${stateText}</span>
          </div>
          <button type="button" class="ocr-thumb-del" data-ocr="delImg:${esc(im.id)}" aria-label="移除这张截图" title="移除截图">${svgIcon('close', 13)}</button>
        </div>`;
      }).join('');

      const uploadSection = session.images.length === 0
        ? `<div class="ocr-dropzone" id="ocrDropzone" tabindex="0" role="button" aria-label="上传考试日程截图">
            <div class="ocr-drop-icon">${svgIcon('upload', 24)}</div>
            <h3>点击选择考试截图、拖入图片，或按 Ctrl + V 粘贴</h3>
            <p>支持教务系统网页表格、手机端卡片列表，可一次上传多张截图连续识别。支持 PNG、JPG、JPEG、WebP。</p>
            <div class="ocr-drop-actions">
              <button type="button" class="primary" data-ocr="pick">${svgIcon('image', 16)}选择截图</button>
              <button type="button" class="btn" data-ocr="addRow">${svgIcon('plus', 15)}直接手动添加</button>
              <button type="button" class="link" data-ocr="fallbackTable">改用 CSV / Excel 导入</button>
            </div>
          </div>`
        : `<div class="ocr-strip" id="ocrDropzone">
            <div class="ocr-thumbs">${thumbHtml}</div>
            <div class="ocr-strip-tools">
              <button type="button" class="btn" data-ocr="pick" ${session.processing ? 'disabled' : ''}>${svgIcon('plus', 14)}加图</button>
              <button type="button" class="btn" data-ocr="reselect" ${session.processing ? 'disabled' : ''}>${svgIcon('refresh', 14)}重选</button>
            </div>
          </div>`;

      const progressSection = session.processing
        ? `<div class="ocr-progress" role="status" aria-live="polite">
            <div class="ocr-progress-top">
              <span class="ocr-progress-label">${esc(session.progress.detail || '正在识别考试截图…')}</span>
              <span class="ocr-progress-pct">${Math.round(session.progress.pct)}%</span>
            </div>
            <div class="ocr-progress-track"><div class="ocr-progress-fill" style="width:${Math.max(4, Math.min(100, session.progress.pct))}%"></div></div>
            <div class="ocr-progress-sub">图片仅在本地识别文字，不会上传原图；首次加载模型后自动缓存在本机。</div>
          </div>`
        : '';

      const alertSection = [
        session.bannerError
          ? `<div class="ocr-alert err" role="alert"><span>${esc(session.bannerError)}</span></div>`
          : '',
        !session.processing && failedImgs.length
          ? `<div class="ocr-alert ${failedImgs.some(i => i.status === 'error') ? 'err' : 'warn'}" role="alert">
              <div><b>${esc(failedImgs[0].name)}：</b>${esc(failedImgs[0].error || '未能识别出考试安排')}</div>
              <div class="ocr-alert-actions">
                <button type="button" class="btn" data-ocr="pick">重选清晰截图</button>
                <button type="button" class="btn" data-ocr="addRow">手动补充</button>
                <button type="button" class="link" data-ocr="fallbackTable">改用表格导入</button>
              </div>
            </div>`
          : '',
      ].filter(Boolean).join('');

      const previewPanel = session.showPreview && previewImg
        ? `<div class="ocr-preview-panel">
            <div class="ocr-preview-bar">
              <span>原始截图对照 · ${esc(previewImg.name)}</span>
              <div class="actions">
                <button type="button" class="link" data-ocr="zoom">${svgIcon('zoom', 15)}${session.zoomed ? '还原' : '放大'}</button>
                <button type="button" class="link" data-ocr="togglePreview">收起</button>
              </div>
            </div>
            <div class="ocr-preview-stage ${session.zoomed ? 'zoomed' : ''}">
              <img src="${esc(previewImg.url)}" alt="原始考试截图预览">
            </div>
          </div>`
        : '';

      const rowsHtml = visibleItems.map((item) => {
        const isExp = session.expandedIds.has(item.id);
        const nameErr = item.selected && item.issues.some(i => i.code === 'missing_name' || i.code === 'duplicate_exact' || i.code === 'duplicate_name');
        const nameWarn = item.selected && item.issues.some(i => i.code === 'low_confidence' || i.code === 'duplicate_existing');
        const dateErr = item.selected && item.issues.some(i => i.code === 'missing_date');
        const dateWarn = item.selected && item.issues.some(i => i.code === 'year_inferred' || i.code === 'date_out_of_range');
        const startErr = item.selected && item.issues.some(i => i.code === 'invalid_time');
        const startWarn = item.selected && item.issues.some(i => i.code === 'missing_time');
        const endWarn = item.selected && item.issues.some(i => i.code === 'invalid_end_time');
        const modeOpts = MODES.map(m => `<option value="${esc(m)}" ${item.mode === m ? 'selected' : ''}>${m || '形式'}</option>`).join('');

        const drawerHtml = isExp
          ? `<div class="ocr-edit-drawer">
              <div class="ocr-edit-grid">
                <label class="ocr-field ocr-f-name">
                  <span>科目名称</span>
                  <input type="text" maxlength="40" placeholder="填写科目名称" data-f="name" value="${esc(item.name)}" class="${nameErr ? 'field-err' : nameWarn ? 'field-warn' : ''}">
                </label>
                <label class="ocr-field ocr-f-date">
                  <span>考试日期</span>
                  <input type="date" data-f="examDate" value="${esc(item.examDate)}" class="${dateErr ? 'field-err' : dateWarn ? 'field-warn' : ''}">
                </label>
                <label class="ocr-field ocr-f-start">
                  <span>开始时间</span>
                  <input type="time" data-f="startTime" value="${esc(item.startTime)}" class="${startErr ? 'field-err' : startWarn ? 'field-warn' : ''}">
                </label>
                <label class="ocr-field ocr-f-end">
                  <span>结束时间</span>
                  <input type="time" data-f="endTime" value="${esc(item.endTime)}" class="${endWarn ? 'field-warn' : ''}">
                </label>
                <label class="ocr-field ocr-f-loc">
                  <span>考场地点（选填）</span>
                  <input type="text" maxlength="36" placeholder="如：综合楼C座 C206" data-f="location" value="${esc(item.location)}">
                </label>
                <label class="ocr-field ocr-f-mode">
                  <span>形式</span>
                  <select data-f="mode" aria-label="考试形式">${modeOpts}</select>
                </label>
                <label class="ocr-field ocr-f-note">
                  <span>备注 / 座位号（选填）</span>
                  <input type="text" maxlength="40" placeholder="如：座位号 23" data-f="note" value="${esc(item.note)}">
                </label>
              </div>
            </div>`
          : '';

        return `<div class="ocr-row${rowIssueClasses(item)}" data-id="${esc(item.id)}">
          <div class="ocr-compact-line">
            <div class="ocr-check-wrap">
              <input type="checkbox" class="ocr-check" data-f="selected" aria-label="导入 ${esc(item.name || '此考试')}" ${item.selected ? 'checked' : ''}>
            </div>
            <button type="button" class="ocr-compact-main" data-ocr="toggleRow:${esc(item.id)}" aria-expanded="${isExp}">
              <div class="ocr-compact-top">
                <strong class="ocr-compact-title">${esc(item.name || '未命名科目')}</strong>
                <div class="ocr-row-tags">${renderRowBadges(item)}</div>
              </div>
              <div class="ocr-compact-meta">${esc(formatCompactMeta(item))}</div>
            </button>
            <div class="ocr-compact-ops">
              <button type="button" class="ocr-edit-toggle" data-ocr="toggleRow:${esc(item.id)}">${isExp ? '收起' : '修改'}</button>
              <button type="button" class="icon ocr-del-btn" data-ocr="delRow:${esc(item.id)}" aria-label="删除此行" title="删除">${svgIcon('trash', 15)}</button>
            </div>
          </div>
          ${drawerHtml}
        </div>`;
      }).join('');

      const resultsSection = (session.items.length > 0 || session.images.length > 0)
        ? `<div class="ocr-toolbar">
            <div class="ocr-summary"></div>
            <div class="ocr-toolbar-actions">
              ${previewImg ? `<button type="button" class="btn" data-ocr="togglePreview">${svgIcon('eye', 14)}${session.showPreview ? '隐藏原图' : '对照原图'}</button>` : ''}
              <button type="button" class="btn" data-ocr="addRow">${svgIcon('plus', 14)}补充科目</button>
            </div>
          </div>
          ${visibleItems.length > 0
            ? `<div class="ocr-list">${rowsHtml}</div>
               <p class="ocr-compact-tip">核对科目与时间无误即可直接导入；点任意条目可临时微调，导入后也可在科目卡片里继续编辑。</p>`
            : (!session.processing ? `<p class="hint">还没有待导入的考试条目。你可以继续上传截图，或点击上方「补充科目」。</p>` : '')}`
        : '';

      const rawSection = allRawText
        ? `<details class="ocr-raw"><summary>查看识别出的原始文字</summary><pre>${esc(allRawText)}</pre></details>`
        : '';

      modal.classList.add('ocr-dialog');
      modal.innerHTML =
        `<div class="head">
          <div class="ocr-head-title">
            <h2>${svgIcon('image', 19)}上传考试截图</h2>
            <span class="ocr-privacy">${svgIcon('shield', 13)}${aiStatusCache ? '本地识字 + AI 整理' : '本地识别'}</span>
          </div>
          <button type="button" class="icon" data-a="close" aria-label="关闭" title="关闭">${svgIcon('close', 18)}</button>
        </div>
        <div class="ocr-body">
          <input id="ocrFileInput" type="file" accept="image/png,image/jpeg,image/webp,image/*" multiple hidden>
          ${uploadSection}
          ${progressSection}
          ${alertSection}
          ${previewPanel}
          ${resultsSection}
          ${rawSection}
        </div>
        <div class="ocr-footer">
          <div class="ocr-footer-helper" hidden></div>
          <div class="ocr-footer-actions">
            <button type="button" class="btn" data-a="close">取消</button>
            <button type="button" class="primary" data-ocr="confirm" ${session.processing || selected.length === 0 || blocking.length > 0 ? 'disabled' : ''}>${svgIcon('check', 16)}确认导入${selected.length ? `（${selected.length} 门）` : ''}</button>
          </div>
        </div>`;

      if (!modal.open) modal.showModal();
      bindModalEvents();
      refreshSummaryAndFooter();
    }

    function bindModalEvents() {
      const fileInput = modal.querySelector('#ocrFileInput');
      if (fileInput) {
        fileInput.onchange = (e) => {
          const files = e.target.files;
          if (files && files.length) addFiles(files);
          fileInput.value = '';
        };
      }

      const dropzone = modal.querySelector('#ocrDropzone');
      if (dropzone) {
        dropzone.ondragover = (e) => { e.preventDefault(); dropzone.classList.add('dragging'); };
        dropzone.ondragleave = () => dropzone.classList.remove('dragging');
        dropzone.ondrop = (e) => {
          e.preventDefault();
          dropzone.classList.remove('dragging');
          if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
        };
        if (dropzone.classList.contains('ocr-dropzone')) {
          dropzone.onclick = (e) => {
            if (e.target.closest('button')) return;
            fileInput?.click();
          };
          dropzone.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInput?.click();
            }
          };
        }
      }

      const body = modal.querySelector('.ocr-body');
      const footer = modal.querySelector('.ocr-footer');

      const handleClick = (e) => {
        const trigger = e.target.closest('[data-ocr]');
        if (!trigger || trigger.disabled) return;
        const val = trigger.dataset.ocr;

        if (val === 'pick') { fileInput?.click(); return; }
        if (val === 'reselect') {
          for (const im of session.images) {
            try { URL.revokeObjectURL(im.url); } catch {}
          }
          session.images = [];
          session.items = [];
          session.expandedIds.clear();
          session.previewImageId = '';
          session.showPreview = false;
          session.filter = 'all';
          session.bannerError = '';
          renderModal();
          modal.querySelector('#ocrFileInput')?.click();
          return;
        }
        if (val === 'fallbackTable') { modal.close(); onFallbackTable(); return; }
        if (val === 'togglePreview') { session.showPreview = !session.showPreview; session.zoomed = false; renderModal(); return; }
        if (val === 'toggleFilter') { session.filter = session.filter === 'issues' ? 'all' : 'issues'; renderModal(); return; }
        if (val === 'zoom') { session.zoomed = !session.zoomed; renderModal(); return; }
        if (val.startsWith('toggleRow:')) {
          const id = val.slice('toggleRow:'.length);
          if (session.expandedIds.has(id)) session.expandedIds.delete(id);
          else session.expandedIds.add(id);
          renderModal();
          return;
        }
        if (val.startsWith('preview:')) {
          const id = val.slice('preview:'.length);
          session.previewImageId = id;
          session.showPreview = true;
          session.zoomed = false;
          renderModal();
          return;
        }
        if (val.startsWith('delImg:')) {
          e.stopPropagation();
          const id = val.slice('delImg:'.length);
          const idx = session.images.findIndex(im => im.id === id);
          if (idx >= 0) {
            try { URL.revokeObjectURL(session.images[idx].url); } catch {}
            session.images.splice(idx, 1);
            session.items = session.items.filter(it => it.sourceId !== id);
            if (session.previewImageId === id) {
              session.previewImageId = session.images[0]?.id || '';
              if (!session.previewImageId) session.showPreview = false;
            }
            renderModal();
          }
          return;
        }
        if (val === 'addRow') {
          session.filter = 'all';
          const newId = 'manual-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5);
          session.items.push({
            id: newId,
            sourceId: 'manual',
            selected: true,
            name: '',
            examDate: '',
            startTime: '',
            endTime: '',
            duration: null,
            location: '',
            mode: '',
            note: '',
            yearInferred: false,
            confidence: 1,
          });
          locateItem(newId, 'name');
          return;
        }
        if (val.startsWith('delRow:')) {
          const id = val.slice('delRow:'.length);
          session.items = session.items.filter(it => it.id !== id);
          session.expandedIds.delete(id);
          renderModal();
          return;
        }
        if (val === 'dedup') { dedupCheckedItems(); return; }
        if (val === 'renameDups') { renameDuplicateItems(); return; }
        if (val.startsWith('locate:')) {
          const [, id, field] = val.split(':');
          locateItem(id, field);
          return;
        }
        if (val === 'confirm') {
          reevaluate();
          const { selected, blocking } = getValidationState();
          if (!selected.length || blocking.length) {
            refreshSummaryAndFooter();
            return;
          }
          const payload = selected.map(it => ({
            name: it.name,
            exam: it.examDate,
            time: it.startTime || '',
            endTime: it.endTime || '',
            duration: it.duration || null,
            location: it.location || '',
            mode: it.mode || '',
            note: it.note || '',
            total: '',
            learned: 0,
            mastery: '一般',
          }));
          modal.close();
          onConfirm(payload);
        }
      };

      body.onclick = handleClick;
      footer.onclick = handleClick;

      const handleFieldUpdate = (e) => {
        const el = e.target;
        const field = el?.dataset?.f;
        if (!field) return;
        const rowEl = el.closest('.ocr-row');
        if (!rowEl) return;
        const item = session.items.find(it => it.id === rowEl.dataset.id);
        if (!item) return;

        if (field === 'selected') {
          item.selected = !!el.checked;
        } else {
          item[field] = el.value;
          if (field === 'examDate') item.yearInferred = false;
          if (field === 'name' && item.confidence < 0.8) item.confidence = 0.95;
        }
        refreshRowStatesInPlace();
      };

      body.oninput = handleFieldUpdate;
      body.onchange = handleFieldUpdate;
    }

    renderModal();
    if (opts.initialFiles && opts.initialFiles.length) {
      addFiles(opts.initialFiles);
    }
  }

  root.ScreenshotOCR = {
    open: openScreenshotStudio,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
