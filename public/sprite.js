'use strict';

// Draggable Floating AI Study Sprite ("拾光小精灵") powered by DeepSeek API + live plan tuning.
(function (root) {
  const POS_KEY = 'shiguang.sprite.pos.v1';
  const TIP_KEY = 'shiguang.sprite.tipped.v1';

  const QUICK_CHIPS = [
    '按科目集中复习',
    '不同科目交叉复习',
    '先统一复习再集中刷题',
    '边复习边刷题巩固',
    '今天起晚了重排一下',
    '每天学习 5 小时',
  ];

  let mounted = false;
  let openState = false;
  let sending = false;
  let deepseekReady = null;
  let history = [];
  let dockEl, panelEl, backdropEl, tipEl, msgsEl, subEl, badgeEl, inputEl, sendBtn;
  let pos = { side: 'right', topRatio: 0.78 };

  function loadPos() {
    try {
      const saved = JSON.parse(localStorage.getItem(POS_KEY));
      if (saved && (saved.side === 'left' || saved.side === 'right') && Number.isFinite(saved.topRatio)) {
        pos = { side: saved.side, topRatio: Math.max(0.12, Math.min(0.86, saved.topRatio)) };
      }
    } catch {}
  }

  function savePos() {
    try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch {}
  }

  function spriteSize() {
    return window.innerWidth <= 680 ? 58 : 68;
  }

  function applyDockPosition() {
    if (!dockEl) return;
    const sz = spriteSize();
    const margin = window.innerWidth <= 680 ? 12 : 20;
    const left = pos.side === 'left' ? margin : Math.max(margin, window.innerWidth - sz - margin);
    const minTop = 74;
    const maxTop = Math.max(minTop, window.innerHeight - sz - (window.innerWidth <= 680 ? 22 : 26));
    const top = Math.max(minTop, Math.min(maxTop, Math.round(window.innerHeight * pos.topRatio)));
    dockEl.style.left = left + 'px';
    dockEl.style.top = top + 'px';
    dockEl.classList.toggle('dock-left', pos.side === 'left');
    if (panelEl) panelEl.classList.toggle('dock-left', pos.side === 'left');
  }

  function refreshHeaderMeta() {
    if (!subEl) return;
    const ctx = root.getPlannerAiContext ? root.getPlannerAiContext() : {};
    const prefText = typeof prefsSummaryText === 'function' ? prefsSummaryText(ctx.prefs) : '可随时调整复习节奏';
    subEl.textContent = `当前：${prefText}`;
    if (badgeEl) {
      badgeEl.textContent = deepseekReady ? 'DeepSeek AI' : '智能偏好助手';
    }
  }

  async function fetchAiStatus() {
    if (deepseekReady !== null) return;
    try {
      const r = await fetch('/api/ai/status', { cache: 'no-store', credentials: 'same-origin' });
      if (r.ok) {
        const d = await r.json();
        deepseekReady = !!d.deepseek;
        refreshHeaderMeta();
      }
    } catch {}
  }

  function appendMessage(role, text, opts = {}) {
    if (!msgsEl) return null;
    const wrap = document.createElement('div');
    wrap.className = 'sp-msg ' + role;
    const ava = role === 'bot' ? '<img class="sp-msg-ava" src="/mascot.png" alt="小精灵">' : '';
    const appliedHtml = opts.appliedSummary && opts.appliedSummary.length
      ? `<div class="sp-applied"><span>✓ 已直接调整：${esc(opts.appliedSummary.join(' · '))}</span>${!opts.inWizard ? '<button type="button" class="sp-undo-btn" data-sp="undo">撤销</button>' : ''}</div>`
      : '';
    const bodyHtml = opts.typing
      ? '<span class="sp-typing"><i></i><i></i><i></i></span>'
      : `<div>${esc(text)}</div>${appliedHtml}`;
    wrap.innerHTML = `${ava}<div class="sp-bubble">${bodyHtml}</div>`;
    msgsEl.appendChild(wrap);
    msgsEl.scrollTop = msgsEl.scrollHeight;
    return wrap;
  }

  async function sendToSprite(rawText) {
    const text = String(rawText || '').trim();
    if (!text || sending) return;
    sending = true;
    if (sendBtn) sendBtn.disabled = true;
    if (inputEl) inputEl.value = '';

    appendMessage('user', text);
    const typingEl = appendMessage('bot', '', { typing: true });

    try {
      const ctx = root.getPlannerAiContext ? root.getPlannerAiContext() : {};
      const r = await fetch('/api/ai/chat', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Study': '1' },
        body: JSON.stringify({ message: text, history: history.slice(-8), context: ctx }),
        signal: AbortSignal.timeout(32000),
      });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || '小精灵暂时没连上，请稍后再试～');
      if (out.provider === 'deepseek') deepseekReady = true;

      let appliedSummary = [];
      let inWizard = !!ctx.building;
      if (out.apply && out.changes && root.applyAiPlanChanges) {
        try {
          const res = root.applyAiPlanChanges(out.changes);
          if (res?.applied) appliedSummary = res.summary || ['复习计划已更新'];
        } catch (applyErr) {
          out.reply = (out.reply || '') + '（注：' + applyErr.message + '）';
        }
      }

      typingEl?.remove();
      appendMessage('bot', out.reply || '好呀，已经记下你的偏好啦～', { appliedSummary, inWizard });
      history.push({ role: 'user', content: text }, { role: 'assistant', content: out.reply || '' });
      if (history.length > 16) history = history.slice(-16);
      refreshHeaderMeta();
    } catch (err) {
      typingEl?.remove();
      appendMessage('bot', err.message || '网络有点小波动，稍后再试一次吧～');
    } finally {
      sending = false;
      if (sendBtn) sendBtn.disabled = false;
      inputEl?.focus();
    }
  }

  function setOpen(next) {
    openState = !!next;
    if (panelEl) panelEl.classList.toggle('open', openState);
    if (backdropEl) backdropEl.classList.toggle('open', openState);
    if (openState) {
      if (tipEl) tipEl.hidden = true;
      try { localStorage.setItem(TIP_KEY, '1'); } catch {}
      refreshHeaderMeta();
      fetchAiStatus();
      if (msgsEl && !msgsEl.children.length) {
        appendMessage('bot', '嗨！我是你的拾光小精灵～直接告诉我你的复习偏好（比如按科目集中突破、不同科目交叉、先复习再刷题或边复习边刷题），我会立刻帮你改好计划！');
      }
      setTimeout(() => { if (msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; }, 40);
    }
  }

  function bindDragging() {
    let pointerId = null;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;
    let moved = false;

    dockEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.sprite-tip')) return;
      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      const rect = dockEl.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      moved = false;
      dockEl.setPointerCapture(pointerId);
    });

    dockEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) >= 6) {
        moved = true;
        dockEl.classList.add('dragging');
      }
      if (!moved) return;
      const sz = spriteSize();
      const nx = Math.max(8, Math.min(window.innerWidth - sz - 8, origLeft + dx));
      const ny = Math.max(66, Math.min(window.innerHeight - sz - 12, origTop + dy));
      dockEl.style.left = nx + 'px';
      dockEl.style.top = ny + 'px';
    });

    const finishDrag = (e) => {
      if (e.pointerId !== pointerId) return;
      try { dockEl.releasePointerCapture(pointerId); } catch {}
      pointerId = null;
      dockEl.classList.remove('dragging');
      if (moved) {
        const rect = dockEl.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        pos.side = centerX < window.innerWidth / 2 ? 'left' : 'right';
        pos.topRatio = rect.top / Math.max(1, window.innerHeight);
        savePos();
        applyDockPosition();
      } else {
        setOpen(!openState);
      }
    };

    dockEl.addEventListener('pointerup', finishDrag);
    dockEl.addEventListener('pointercancel', finishDrag);
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    loadPos();

    backdropEl = document.createElement('div');
    backdropEl.className = 'sprite-backdrop';
    backdropEl.onclick = () => setOpen(false);

    dockEl = document.createElement('div');
    dockEl.className = 'sprite-dock';
    const hasTipped = (() => { try { return !!localStorage.getItem(TIP_KEY); } catch { return true; } })();
    dockEl.innerHTML =
      `<div class="sprite-tip" ${hasTipped ? 'hidden' : ''}>点我聊复习偏好～</div>
       <button type="button" class="sprite-btn" aria-label="打开拾光小精灵 AI 助手" title="拖动可移动，点击可对话调整计划">
         <img src="/mascot.png" alt="拾光小精灵">
         <span class="sprite-dot" aria-hidden="true"></span>
       </button>`;

    panelEl = document.createElement('div');
    panelEl.className = 'sprite-panel';
    panelEl.setAttribute('role', 'dialog');
    panelEl.setAttribute('aria-label', '拾光小精灵对话面板');
    panelEl.innerHTML =
      `<div class="sp-head">
         <div class="sp-head-left">
           <img class="sp-avatar" src="/mascot.png" alt="拾光小精灵">
           <div class="sp-title">
             <strong>拾光小精灵 <span class="sp-badge" id="spBadge">智能偏好助手</span></strong>
             <span class="sp-sub" id="spSub">可随时按偏好修改计划</span>
           </div>
         </div>
         <button type="button" class="icon" data-sp="close" aria-label="收起小精灵">${typeof icon === 'function' ? icon('close', 18) : '×'}</button>
       </div>
       <div class="sp-chips">${QUICK_CHIPS.map(c => `<button type="button" class="sp-chip" data-chip="${esc(c)}">${esc(c)}</button>`).join('')}</div>
       <div class="sp-msgs" id="spMsgs"></div>
       <form class="sp-form" id="spForm">
         <input id="spInput" type="text" maxlength="400" autocomplete="off" placeholder="告诉小精灵你的复习偏好，如：边刷题边复习…">
         <button type="submit" class="primary sp-send" id="spSend">发送</button>
       </form>`;

    document.body.appendChild(backdropEl);
    document.body.appendChild(dockEl);
    document.body.appendChild(panelEl);

    tipEl = dockEl.querySelector('.sprite-tip');
    msgsEl = panelEl.querySelector('#spMsgs');
    subEl = panelEl.querySelector('#spSub');
    badgeEl = panelEl.querySelector('#spBadge');
    inputEl = panelEl.querySelector('#spInput');
    sendBtn = panelEl.querySelector('#spSend');

    if (tipEl) tipEl.onclick = () => setOpen(true);

    panelEl.onclick = (e) => {
      const chip = e.target.closest('[data-chip]');
      if (chip) { sendToSprite(chip.dataset.chip); return; }
      const act = e.target.closest('[data-sp]');
      if (!act) return;
      if (act.dataset.sp === 'close') setOpen(false);
      if (act.dataset.sp === 'undo' && typeof undo === 'function') {
        undo();
        refreshHeaderMeta();
      }
    };

    panelEl.querySelector('#spForm').onsubmit = (e) => {
      e.preventDefault();
      sendToSprite(inputEl.value);
    };

    bindDragging();
    applyDockPosition();
    window.addEventListener('resize', applyDockPosition);

    // Hide chat cleanly when logging out back to guest mode
    new MutationObserver(() => {
      if (document.body.classList.contains('guest')) {
        setOpen(false);
        history = [];
        if (msgsEl) msgsEl.innerHTML = '';
      } else {
        applyDockPosition();
        refreshHeaderMeta();
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  root.StudySprite = {
    open: () => { mount(); setOpen(true); },
    close: () => setOpen(false),
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})(typeof globalThis !== 'undefined' ? globalThis : window);
