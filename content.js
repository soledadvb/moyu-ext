// 内容脚本：在 AI 输入框上盖一层外观一样的「假输入框」，用键盘滚动阅读。
// 真输入框的内容不动；只临时改它的 min-height，让外框像打了很多字一样长高。

(() => {
  // 插件重新加载后，页面里会残留旧版本脚本（已和插件断开，但事件监听还在）。
  // 新旧脚本不在同一个 JS 环境里，只共享页面 DOM，所以用 DOM 事件通知旧实例拆掉自己。
  const TEARDOWN_EVENT = 'moyu-ext-teardown';
  document.dispatchEvent(new CustomEvent(TEARDOWN_EVENT));

  // ---------- 站点适配：优先用这些选择器找主输入框 ----------
  const SITE_SELECTORS = {
    'chatgpt.com': ['#prompt-textarea[contenteditable="true"]', '#prompt-textarea'],
    'chat.openai.com': ['#prompt-textarea[contenteditable="true"]', '#prompt-textarea'],
    'claude.ai': ['fieldset div.ProseMirror[contenteditable="true"]', 'div.ProseMirror[contenteditable="true"]'],
    'chat.deepseek.com': ['textarea#chat-input', 'textarea'],
    'kimi.com': ['.chat-input-editor[contenteditable="true"]', '[contenteditable="true"][role="textbox"]'],
    'www.kimi.com': ['.chat-input-editor[contenteditable="true"]', '[contenteditable="true"][role="textbox"]'],
    'kimi.moonshot.cn': ['.chat-input-editor[contenteditable="true"]', '[contenteditable="true"][role="textbox"]'],
    'www.doubao.com': ['textarea[data-testid="chat_input_input"]', 'textarea'],
  };

  const DEFAULT_LINES = 6;
  const BLINK_MS = /Win/.test(navigator.platform) ? 530 : 500;
  const STYLE_REFRESH_MS = 500;

  const state = {
    article: null, // { title, text, raw, next, prev, url }；raw 是过滤前的原文，只在内存里
    active: false,
    input: null,
    origMinHeight: '',
    savedFocus: null,
    topLine: 0,
    anchor: 0, // 第一可见行的第一个字在全文中的位置，换宽度时用它重新对齐
    lines: DEFAULT_LINES,
    visibleLines: 1,
    lh: 20,
    loading: false,
    prefetch: null, // 提前抓好的下一章 { url, promise }
    prevCache: null, // 刚读完的上一章，往回翻时直接用
    chapterAt: 0, // 上次翻章的时间，防止滚轮一下连跳好几章
    block: '', // 屏蔽规则（设置里每行一条）
    toc: null, // 目录缓存 { url, list: [{ title, url }] }
    raf: 0,
    lastStyleAt: 0,
    lastRectKey: '',
    blinkTimer: 0,
    wheelAcc: 0,
    swallowEscUp: false,
    saveTimer: 0,
    lit: null, // 被临时点亮的发送按钮 { el, origClass, litClass, opacity, opacityPrio }
  };

  // ---------- DOM：shadow root 里放遮罩，避免被网站 CSS 影响 ----------
  const host = document.createElement('moyu-overlay');
  const shadow = host.attachShadow({ mode: 'closed' });
  // 不用 innerHTML：有些网站开了 Trusted Types，innerHTML 会直接报错
  const el = (cls, parent) => {
    const d = document.createElement('div');
    d.className = cls;
    parent.appendChild(d);
    return d;
  };
  const styleEl = document.createElement('style');
  styleEl.textContent = `
      :host { all: initial; position: fixed; z-index: 2147483646; display: block; contain: layout style; pointer-events: none; }
      .box { position: absolute; box-sizing: border-box; overflow: hidden; pointer-events: auto; }
      .view { position: absolute; left: 0; top: 0; width: 100%; overflow: hidden; scrollbar-width: none; }
      .view.sb { overflow-y: scroll; scrollbar-width: auto; }
      .view::-webkit-scrollbar { display: none; }
      .view.sb::-webkit-scrollbar { display: initial; }
      .text { margin: 0; padding: 0; white-space: pre-wrap; }
      .caret { position: absolute; width: 1px; pointer-events: none; }
      .measure { position: absolute; visibility: hidden; white-space: pre; left: -9999px; top: 0; }`;
  shadow.appendChild(styleEl);
  const box = el('box', shadow);
  const view = el('view', box);
  const textEl = el('text', view);
  const caret = el('caret', box);
  const measure = el('measure', shadow);
  // 同时含中英文：line-height 为 normal 时，中文字体撑出的行高比纯英文大
  measure.textContent = 'x中Ag';

  // ---------- 找输入框 ----------
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.05;
  }

  function editableRoot(el) {
    if (!el) return null;
    if (el.tagName === 'TEXTAREA') return el;
    if (el.isContentEditable) {
      let root = el;
      while (root.parentElement && root.parentElement.isContentEditable) root = root.parentElement;
      return root;
    }
    return null;
  }

  function deepActive() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }

  function findInput() {
    const focused = editableRoot(deepActive());
    if (focused && isVisible(focused) && focused.getBoundingClientRect().width > 200) {
      state.findMethod = 'focused';
      return focused;
    }

    for (const sel of SITE_SELECTORS[location.hostname] || []) {
      for (const node of document.querySelectorAll(sel)) {
        const root = editableRoot(node) || node;
        if (isVisible(root)) {
          state.findMethod = `site:${sel}`;
          return root;
        }
      }
    }
    state.findMethod = 'largest';

    // 兜底：页面上最大的可编辑框，越靠下越像聊天输入框
    let best = null;
    let bestScore = 0;
    const cands = document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]');
    for (const el of cands) {
      const root = editableRoot(el);
      if (!root || !isVisible(root) || root.readOnly || root.disabled) continue;
      const r = root.getBoundingClientRect();
      if (r.width < 200) continue;
      const score = r.width * Math.max(r.height, 24) * (1 + r.bottom / Math.max(innerHeight, 1));
      if (score > bestScore) {
        bestScore = score;
        best = root;
      }
    }
    return best;
  }

  // ---------- 样式复制 ----------
  const TEXT_PROPS = [
    'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant',
    'font-feature-settings', 'font-variation-settings', 'font-kerning', 'font-optical-sizing',
    'letter-spacing', 'word-spacing', 'text-transform', 'text-rendering', 'text-align',
    '-webkit-font-smoothing', 'direction', 'unicode-bidi', 'tab-size', 'hyphens',
    'word-break', 'overflow-wrap', 'line-break', 'text-indent',
  ];

  function parseColor(str) {
    const m = str && str.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }

  // 输入框自己常是透明的：往上找祖先背景色，按透明度叠出实际看到的颜色。
  function effectiveBackground(el) {
    const layers = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = parseColor(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 0.999) break;
      }
    }
    let out = { r: 255, g: 255, b: 255 };
    if (!layers.length || layers[layers.length - 1].a < 0.999) {
      // 页面没写背景：按浏览器配色方案决定白底还是黑底
      const scheme = getComputedStyle(document.documentElement).colorScheme || '';
      if (/dark/.test(scheme) && !/light/.test(scheme)) out = { r: 18, g: 18, b: 18 };
    }
    for (let i = layers.length - 1; i >= 0; i--) {
      const c = layers[i];
      out = {
        r: c.r * c.a + out.r * (1 - c.a),
        g: c.g * c.a + out.g * (1 - c.a),
        b: c.b * c.a + out.b * (1 - c.a),
      };
    }
    return `rgb(${Math.round(out.r)}, ${Math.round(out.g)}, ${Math.round(out.b)})`;
  }

  // 富文本编辑器里真正承载文字的是第一个段落元素，字体颜色和位置以它为准。
  function textProbe(input) {
    if (input.tagName === 'TEXTAREA') return null;
    const p = input.querySelector('p, [data-lexical-text], div[data-block], div');
    if (p && p !== input && p.getBoundingClientRect().width > 0) return p;
    return null;
  }

  function applyTextStyles() {
    const input = state.input;
    const probe = textProbe(input) || input;
    const cs = getComputedStyle(probe);
    const ics = getComputedStyle(input);
    const target = [textEl.style, measure.style];
    for (const s of target) {
      for (const prop of TEXT_PROPS) {
        const v = cs.getPropertyValue(prop);
        if (v) s.setProperty(prop, v);
      }
      s.lineHeight = cs.lineHeight;
    }
    textEl.style.textIndent = '0';
    let color = cs.getPropertyValue('-webkit-text-fill-color');
    if (!color || color === cs.color || /currentcolor/i.test(color)) color = cs.color;
    textEl.style.color = color;

    const caretColor = ics.caretColor;
    caret.style.background = !caretColor || caretColor === 'auto' ? color : caretColor;

    // 遮罩只盖文字区域，边框、圆角、内边距里的按钮都露出真输入框本身；背景用实际看到的颜色
    box.style.background = effectiveBackground(input);

    state.lh = measure.getBoundingClientRect().height || parseFloat(cs.fontSize) * 1.2;
    // normal 行高每行可能不同（纯英文行更矮），滚动按行计算需要等高，固定成含中文时的行高
    if (cs.lineHeight === 'normal') textEl.style.lineHeight = `${state.lh}px`;
    state.lastStyleAt = performance.now();
  }

  // ---------- 让真输入框长高到 N 行（不超过网站自己的最大高度） ----------
  function px(v) {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }

  function applyGrow() {
    const input = state.input;
    const cs = getComputedStyle(input);
    const padV = px(cs.paddingTop) + px(cs.paddingBottom);
    const borderV = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
    const probe = textProbe(input);
    let extra = 0;
    if (probe) {
      const pcs = getComputedStyle(probe);
      extra = px(pcs.marginTop) + px(pcs.marginBottom) + px(pcs.paddingTop) + px(pcs.paddingBottom);
    }
    let want = state.lines * state.lh + extra + (cs.boxSizing === 'border-box' ? padV + borderV : 0);

    // 网站自己的最大高度：输入框本身和最近几层祖先
    let cap = Infinity;
    if (cs.maxHeight !== 'none') cap = px(cs.maxHeight);
    let n = input.parentElement;
    for (let i = 0; n && i < 4; i++, n = n.parentElement) {
      const acs = getComputedStyle(n);
      if (acs.maxHeight === 'none') continue;
      let room = px(acs.maxHeight);
      if (acs.boxSizing === 'border-box') {
        room -= px(acs.paddingTop) + px(acs.paddingBottom) + px(acs.borderTopWidth) + px(acs.borderBottomWidth);
      }
      if (cs.boxSizing !== 'border-box') room -= padV + borderV;
      cap = Math.min(cap, room);
    }
    // 「隐藏镜像 div 决定高度、textarea 绝对定位盖在上面」的写法（DeepSeek）：
    // 高度上限写在镜像 div 上（max-height 336px），输入框高度 = 外层高度
    const absolute = /absolute|fixed/.test(cs.position);
    const parent = absolute ? input.offsetParent || input.parentElement : null;
    if (parent && parent !== document.body) {
      for (const sib of parent.children) {
        if (sib === input) continue;
        const scs = getComputedStyle(sib);
        if (scs.maxHeight === 'none' || /absolute|fixed/.test(scs.position) || scs.display === 'none') continue;
        let room = px(scs.maxHeight) + px(scs.marginTop) + px(scs.marginBottom);
        if (scs.boxSizing !== 'border-box') room += px(scs.paddingTop) + px(scs.paddingBottom) + px(scs.borderTopWidth) + px(scs.borderBottomWidth);
        if (cs.boxSizing !== 'border-box') room -= padV + borderV;
        cap = Math.min(cap, room);
      }
    }
    want = Math.min(want, cap);
    const current = input.getBoundingClientRect().height;
    const currentInBox = cs.boxSizing === 'border-box' ? current : current - padV - borderV;
    if (want <= currentInBox + 0.5) return;
    input.style.minHeight = `${Math.floor(want)}px`;

    // 绝对定位的输入框不撑开外层，要让外层容器一起长高，否则输入框会盖到下面的按钮栏上
    if (parent && parent !== document.body) {
      const pcs = getComputedStyle(parent);
      const ph = parent.getBoundingClientRect().height;
      const pExtra = pcs.boxSizing === 'border-box' ? 0 : px(pcs.paddingTop) + px(pcs.paddingBottom) + px(pcs.borderTopWidth) + px(pcs.borderBottomWidth);
      state.grownParent = parent;
      state.parentOrigMinHeight = parent.style.minHeight;
      parent.style.minHeight = `${Math.floor(ph - pExtra + (want - currentInBox))}px`;
    }
  }

  function restoreGrow(input) {
    if (input) input.style.minHeight = state.origMinHeight;
    if (state.grownParent) {
      state.grownParent.style.minHeight = state.parentOrigMinHeight || '';
      state.grownParent = null;
    }
  }

  // ---------- 发送按钮：真输入框是空的，按钮会一直灰着；能认出来的就临时点亮 ----------
  // DeepSeek 的发送按钮是设计系统组件：灰色 = 多一个 ds-button--disabled（字色、光标、悬停），
  // 外加一个随版本变名的 class 把 opacity 压到 0.4。前者去掉，后者用行内 opacity 盖住。
  // 按钮自己的点击逻辑看的是 React 里的状态，不看 class，所以点亮后点它也不会发送。
  function findSendButton(input) {
    let a = input.parentElement;
    for (let i = 0; a && a !== document.body && i < 6; a = a.parentElement, i++) {
      const btns = a.querySelectorAll('.ds-button--primary.ds-button--filled.ds-button--circle');
      if (btns.length) return btns[btns.length - 1];
    }
    return null;
  }

  function lightSend() {
    const lit = state.lit;
    if (lit && lit.el.isConnected && lit.el.className === lit.litClass) return;
    // 网站重绘过按钮（className 被整串改写）就以新的为准，重新点亮
    const btn = lit && lit.el.isConnected ? lit.el : findSendButton(state.input);
    // 只动「本来就灰着」的按钮：生成中的「停止」按钮等保持原样
    if (!btn || !btn.classList.contains('ds-button--disabled')) {
      unlightSend(); // 只还原行内 opacity，className 已不是我们改的那串，不会动它
      return;
    }
    const opacity = lit && lit.el === btn ? lit.opacity : btn.style.getPropertyValue('opacity');
    const opacityPrio = lit && lit.el === btn ? lit.opacityPrio : btn.style.getPropertyPriority('opacity');
    const origClass = btn.className;
    btn.classList.remove('ds-button--disabled');
    if (parseFloat(getComputedStyle(btn).opacity) < 1) btn.style.setProperty('opacity', '1', 'important');
    state.lit = { el: btn, origClass, litClass: btn.className, opacity, opacityPrio };
  }

  function unlightSend() {
    const lit = state.lit;
    state.lit = null;
    if (!lit || !lit.el.isConnected) return;
    // className 还是我们改的那串才还原；网站自己改过就不动它
    if (lit.el.className === lit.litClass) lit.el.className = lit.origClass;
    lit.el.style.removeProperty('opacity');
    if (lit.opacity) lit.el.style.setProperty('opacity', lit.opacity, lit.opacityPrio);
  }

  // ---------- 定位与排版 ----------
  function clipRect(el) {
    let top = 0;
    let left = 0;
    let right = innerWidth;
    let bottom = innerHeight;
    for (let n = el.parentElement; n && n !== document.documentElement && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      if (cs.display === 'contents') continue;
      const r = n.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue; // 零尺寸的祖先不裁剪
      top = Math.max(top, r.top);
      left = Math.max(left, r.left);
      right = Math.min(right, r.right);
      bottom = Math.min(bottom, r.bottom);
    }
    return { top, left, right, bottom };
  }

  function layout() {
    const input = state.input;
    const r = input.getBoundingClientRect();
    const cs = getComputedStyle(input);
    const bl = px(cs.borderLeftWidth);
    const bt = px(cs.borderTopWidth);
    const br = px(cs.borderRightWidth);
    const bb = px(cs.borderBottomWidth);

    host.style.left = `${r.left}px`;
    host.style.top = `${r.top}px`;
    host.style.width = `${r.width}px`;
    host.style.height = `${r.height}px`;

    const c = clipRect(input);
    const it = Math.max(0, c.top - r.top);
    const il = Math.max(0, c.left - r.left);
    const ir = Math.max(0, r.right - c.right);
    const ib = Math.max(0, r.bottom - c.bottom);
    // 裁掉一大半说明祖先判断有误（或输入框已被滚出视野），宁可不裁，免得整个遮罩看不见
    const keep = (r.width - il - ir) * (r.height - it - ib) >= r.width * r.height * 0.5;
    host.style.clipPath = keep && (it || il || ir || ib) ? `inset(${it}px ${ir}px ${ib}px ${il}px)` : '';

    // 文字区域：富文本以第一个段落的位置为准，textarea 以内边距为准
    let left;
    let top;
    let width;
    const probe = textProbe(input);
    if (probe) {
      const pr = probe.getBoundingClientRect();
      const pcs = getComputedStyle(probe);
      left = pr.left - r.left + px(pcs.paddingLeft) + px(pcs.borderLeftWidth);
      top = pr.top - r.top + px(pcs.paddingTop) + px(pcs.borderTopWidth);
      width = pr.width - px(pcs.paddingLeft) - px(pcs.paddingRight) - px(pcs.borderLeftWidth) - px(pcs.borderRightWidth);
      top += input.scrollTop; // 真输入框若已滚动，段落位置要还原到顶端
    } else {
      left = bl + px(cs.paddingLeft);
      top = bt + px(cs.paddingTop);
      const sbw = Math.max(0, input.offsetWidth - input.clientWidth - bl - br);
      width = r.width - bl - br - px(cs.paddingLeft) - px(cs.paddingRight) - sbw;
    }
    // 文字区域的下边界：内容区底部，且不超过外层容器的可见范围（避免最后一行被截一半）
    let bottomLimit = r.height - bb - px(cs.paddingBottom);
    if (keep && ib) bottomLimit = Math.min(bottomLimit, r.height - ib);
    const lh = state.lh;
    // 最多显示设置的行数：输入框空着时本身就比这高（DeepSeek 空框也有 2 行高）时，
    // 和真打了这么多行字一样，下面留空
    const n = Math.max(1, Math.min(state.lines, Math.floor((bottomLimit - top + 0.5) / lh)));
    state.visibleLines = n;

    // 滚动条：只有真输入框此刻确实显示滚动条时才显示
    const showSb = /auto|scroll/.test(cs.overflowY) && input.scrollHeight > input.clientHeight + 1 &&
      input.offsetWidth - input.clientWidth - bl - br > 0;
    view.classList.toggle('sb', showSb);

    // box 只盖文字区域（盖住真输入框里的占位符和已有文字），view 在 box 左上角
    const boxW = Math.max(10, width + (showSb ? input.offsetWidth - input.clientWidth - bl - br : 0));
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.width = `${boxW}px`;
    box.style.height = `${Math.max(n * lh, bottomLimit - top)}px`;
    view.style.height = `${n * lh}px`;

    state.lastRectKey = rectKey(r);
    setTopFromAnchor();
  }

  function rectKey(r) {
    return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)},${innerWidth},${innerHeight}`;
  }

  function totalLines() {
    return Math.max(1, Math.round(textEl.offsetHeight / state.lh));
  }

  function maxTop() {
    return Math.max(0, totalLines() - state.visibleLines);
  }

  // ---------- 字符坐标（用于光标和进度） ----------
  const range = document.createRange();

  function charRect(i) {
    const node = textEl.firstChild;
    if (!node || i < 0 || i >= node.length) return null;
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const rects = range.getClientRects();
    return rects.length ? rects[rects.length - 1] : null;
  }

  function charTop(i) {
    let r = charRect(i);
    while (!r && i > 0) r = charRect(--i);
    return r ? r.top : -Infinity;
  }

  // 最后一个 top < limit 的字符下标
  function lastCharAbove(limit) {
    const node = textEl.firstChild;
    if (!node || !node.length) return -1;
    let lo = 0;
    let hi = node.length - 1;
    if (charTop(0) >= limit) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (charTop(mid) < limit) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function lineOfChar(i) {
    const node = textEl.firstChild;
    if (!node || !node.length) return 0;
    i = Math.min(Math.max(0, i), node.length - 1);
    let r = charRect(i);
    while (!r && i > 0) r = charRect(--i);
    if (!r) return 0;
    const t = textEl.getBoundingClientRect().top;
    return Math.max(0, Math.floor((r.top - t + state.lh / 2) / state.lh));
  }

  function setTopFromAnchor() {
    state.topLine = Math.min(lineOfChar(state.anchor), maxTop());
    render(false);
  }

  function updateAnchor() {
    const vr = view.getBoundingClientRect();
    state.anchor = Math.max(0, lastCharAbove(vr.top - 1) + 1);
  }

  // ---------- 光标 ----------
  function placeCaret() {
    const node = textEl.firstChild;
    const vr = view.getBoundingClientRect();
    const hr = box.getBoundingClientRect();
    let x;
    let y;
    let h;
    let i = node ? lastCharAbove(vr.top + state.visibleLines * state.lh - 1) : -1;
    if (node) while (i > 0 && node.data[i] === '\n') i--;
    const r = i >= 0 ? charRect(i) : null;
    if (r && r.top >= vr.top - 1) {
      x = r.right;
      y = r.top;
      h = r.height;
    } else {
      const fs = parseFloat(textEl.style.fontSize) || 16;
      h = fs * 1.15;
      x = vr.left;
      y = vr.top + (state.lh - h) / 2;
    }
    caret.style.left = `${Math.round(x - hr.left)}px`;
    caret.style.top = `${y - hr.top}px`;
    caret.style.height = `${h}px`;
  }

  function resetBlink() {
    clearInterval(state.blinkTimer);
    caret.style.visibility = document.hasFocus() ? 'visible' : 'hidden';
    state.blinkTimer = setInterval(() => {
      if (!document.hasFocus()) {
        caret.style.visibility = 'hidden';
        return;
      }
      caret.style.visibility = caret.style.visibility === 'hidden' ? 'visible' : 'hidden';
    }, BLINK_MS);
  }

  function render(moved = true) {
    view.scrollTop = Math.round(state.topLine * state.lh);
    placeCaret();
    if (moved) {
      updateAnchor();
      resetBlink();
      saveProgressSoon();
    }
  }

  // ---------- 滚动 ----------
  function scrollBy(delta) {
    const before = state.topLine;
    state.topLine = Math.min(Math.max(0, state.topLine + delta), maxTop());
    if (state.topLine !== before) render(true);
    return state.topLine !== before;
  }

  // 往下翻；已经在最后一行就接下一章
  function forward(delta) {
    if (scrollBy(delta) || state.topLine < maxTop()) return;
    if (Date.now() - state.chapterAt < 500) return;
    gotoChapter('next');
  }

  // ---------- 翻章：提前抓好下一章，读到底直接接上 ----------
  // 从原文重新过滤，所以规则改错了再改回来，内容能恢复（从最近阅读打开的文章没有原文，只能在已过滤的基础上再过滤）
  function applyBlock(art) {
    const raw = typeof art.raw === 'string' ? art.raw : art.text;
    return { ...art, raw, text: MoyuExtract.filterText(raw, state.block).text };
  }

  async function loadChapter(url) {
    const res = await chrome.runtime.sendMessage({ type: 'fetch', url });
    if (!res || res.error) throw new Error((res && res.error) || '无响应');
    const art = MoyuExtract.extractArticle(res.html, res.url);
    if (!art.text) throw new Error('没有提取到正文');
    await loadSettings();
    return applyBlock(art);
  }

  function prefetchNext() {
    const url = state.article && state.article.next;
    if (!url || (state.prefetch && state.prefetch.url === url)) return;
    const promise = loadChapter(url);
    promise.catch(() => {}); // 失败了翻章时再抓一次
    state.prefetch = { url, promise };
  }

  async function gotoChapter(which) {
    const cur = state.article;
    const url = cur && cur[which];
    if (!url || state.loading) return;
    state.loading = true;
    try {
      let art = null;
      if (which === 'next' && state.prefetch && state.prefetch.url === url) {
        art = await state.prefetch.promise.catch(() => null);
      } else if (which === 'prev' && state.prevCache && state.prevCache.url === url) {
        art = state.prevCache;
      }
      if (!art) art = await loadChapter(url);
      if (!art.toc && cur.toc) art = { ...art, toc: cur.toc };
      // 翻过去之后，刚离开的这章就是反方向的缓存
      state.prevCache = which === 'next' ? cur : null;
      state.prefetch = which === 'prev' ? { url: cur.url, promise: Promise.resolve(cur) } : null;
      state.chapterAt = Date.now();
      await setArticle(art, false, { replace: cur.url });
    } catch (e) {
      toast(which === 'next' ? '下一章加载失败' : '上一章加载失败');
      console.warn('[摸鱼]', e);
    } finally {
      state.loading = false;
    }
  }

  // ---------- 弹窗「当前阅读」的操作 ----------
  // 这个页面还没打开过文章时，用最近读的那篇
  async function ensureArticle() {
    if (state.article) return state.article;
    const art = await MoyuRecent.load((await MoyuRecent.list())[0]);
    if (art) {
      state.article = art;
      state.anchor = art.offset || 0;
    }
    return state.article;
  }

  const tocUrlOf = (a) => (a && (a.toc || MoyuExtract.guessTocUrl(a.url))) || null;

  async function nowInfo() {
    const a = state.article;
    const entry = a ? null : (await MoyuRecent.list())[0];
    const src = a || entry;
    if (!src) return { none: true };
    return {
      current: !!a,
      active: state.active,
      title: src.title,
      url: src.url,
      percent: a ? Math.min(100, Math.round((state.anchor / Math.max(1, a.text.length)) * 100)) : MoyuRecent.percent(entry),
      next: src.next || null,
      prev: src.prev || null,
      toc: tocUrlOf(src),
    };
  }

  async function getToc() {
    const a = await ensureArticle();
    if (!a) return { error: '还没有在读的文章' };
    const url = tocUrlOf(a);
    if (!url) return { error: '这个网站没找到目录' };
    if (!state.toc || state.toc.url !== url) {
      const res = await chrome.runtime.sendMessage({ type: 'fetch', url });
      if (!res || res.error) return { error: `目录加载失败：${(res && res.error) || '无响应'}` };
      state.toc = { url, list: MoyuExtract.extractToc(res.html, res.url, a.url) };
    }
    const { list } = state.toc;
    if (!list.length) return { error: '目录页里没找到章节列表' };
    // 网址带了 ?from=xx 之类的参数时，忽略参数再比一次
    const bare = (u) => String(u).split(/[?#]/)[0];
    let index = list.findIndex((i) => i.url === a.url);
    if (index < 0) index = list.findIndex((i) => bare(i.url) === bare(a.url));
    return { list, index };
  }

  // 跳到目录里的某一章（同一本书，最近阅读里替换掉当前这章）
  async function gotoUrl(url) {
    const cur = await ensureArticle();
    if (state.loading) return 'busy';
    state.loading = true;
    try {
      let art = await loadChapter(url);
      if (!art.toc && cur && cur.toc) art = { ...art, toc: cur.toc };
      state.prefetch = null;
      state.prevCache = null;
      state.chapterAt = Date.now();
      return await setArticle(art, true, { replace: cur && cur.url !== url ? cur.url : null });
    } finally {
      state.loading = false;
    }
  }

  // 跳到本章的某个百分比位置（显示时会落在这个字所在的那一行）
  async function seek(percent) {
    const a = await ensureArticle();
    if (!a) return 'no-article';
    state.anchor = Math.max(0, Math.min(a.text.length - 1, Math.round((a.text.length * Math.min(100, Math.max(0, percent))) / 100)));
    await saveProgressNow();
    if (!state.active) return show();
    setTopFromAnchor();
    return 'shown';
  }

  // ---------- 键盘：摸鱼时吞掉一切按键，只认导航键 ----------
  // 插件被重新加载或卸载后，本实例已和插件断开：别再拦按键，拆掉自己
  function orphaned() {
    try {
      return !chrome.runtime || !chrome.runtime.id;
    } catch (_) {
      return true;
    }
  }

  function onKeyDown(e) {
    state.keysSeen = (state.keysSeen || 0) + 1;
    state.lastKey = `${e.key}${state.active ? '' : '(未激活)'}`;
    if (!state.active) return;
    if (orphaned()) return teardown();
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.isComposing) return;
    const page = Math.max(1, state.visibleLines);
    switch (e.key) {
      case 'Escape':
        state.swallowEscUp = true;
        hide();
        return;
      case 'ArrowDown':
        forward(e.shiftKey ? page : 1);
        return;
      case 'ArrowUp':
        scrollBy(e.shiftKey ? -page : -1);
        return;
      case 'PageDown':
        forward(page);
        return;
      case 'PageUp':
        scrollBy(-page);
        return;
      case 'Home':
        scrollBy(-Infinity);
        return;
      case 'End':
        scrollBy(Infinity);
        return;
      case 'ArrowRight':
        gotoChapter('next');
        return;
      case 'ArrowLeft':
        gotoChapter('prev');
        return;
      default:
    }
  }

  function swallow(e) {
    if (e.type === 'keyup' && e.key === 'Escape' && state.swallowEscUp) {
      state.swallowEscUp = false;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!state.active) return;
    if (orphaned()) return teardown();
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  const SWALLOW_EVENTS = ['keypress', 'keyup', 'beforeinput', 'textInput', 'paste', 'cut', 'drop'];
  window.addEventListener('keydown', onKeyDown, true);
  for (const t of SWALLOW_EVENTS) window.addEventListener(t, swallow, true);

  // 遮罩上的鼠标：滚轮滚行，点击不穿透
  box.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.wheelAcc += e.deltaMode === 1 ? e.deltaY * state.lh : e.deltaY;
    const steps = Math.trunc(state.wheelAcc / state.lh);
    if (steps) {
      state.wheelAcc -= steps * state.lh;
      if (steps > 0) forward(steps);
      else scrollBy(steps);
    }
  }, { passive: false });
  box.addEventListener('mousedown', (e) => e.preventDefault());

  // 网站会把焦点抢回输入框（DeepSeek：点外框空白处、切换「深度思考」之后）。
  // 输入框一旦有焦点，输入法组字不经过可拦截的按键事件，字会打进被遮住的真输入框，所以立刻再让它失焦。
  function onFocusIn(e) {
    if (!state.active || !state.input) return;
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    if (t === state.input || (t instanceof Node && state.input.contains(t))) {
      if (orphaned()) return teardown();
      t.blur();
    }
  }
  window.addEventListener('focusin', onFocusIn, true);

  const onFocus = () => state.active && resetBlink();
  const onBlur = () => {
    if (state.active) caret.style.visibility = 'hidden';
  };
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);

  // 撤掉遮罩、还原输入框、移除所有监听（新版本脚本注入时、或发现自己已断开时调用）
  function teardown() {
    const wasActive = state.active;
    state.active = false;
    cancelAnimationFrame(state.raf);
    clearInterval(state.blinkTimer);
    clearTimeout(state.saveTimer);
    host.remove();
    restoreGrow(state.input);
    unlightSend();
    if (wasActive) restoreFocus(state.savedFocus);
    window.removeEventListener('keydown', onKeyDown, true);
    for (const t of SWALLOW_EVENTS) window.removeEventListener(t, swallow, true);
    window.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener(TEARDOWN_EVENT, teardown);
  }
  document.addEventListener(TEARDOWN_EVENT, teardown);

  // ---------- 每帧跟随：输入框换了、动了、主题变了都要跟上 ----------
  function tick() {
    state.raf = requestAnimationFrame(tick);
    if (!state.active) return;
    if (!state.input || !state.input.isConnected || !isVisible(state.input)) {
      const next = findInput();
      if (!next) {
        host.style.display = 'none';
        return;
      }
      attachTo(next);
    }
    host.style.display = '';
    const now = performance.now();
    if (now - state.lastStyleAt > STYLE_REFRESH_MS) {
      const lh = state.lh;
      applyTextStyles();
      if (Math.abs(lh - state.lh) > 0.01) applyGrow();
      lightSend();
      layout();
      return;
    }
    const key = rectKey(state.input.getBoundingClientRect());
    if (key !== state.lastRectKey) layout();
  }

  function attachTo(input) {
    if (state.input && state.input !== input) {
      restoreGrow(state.input);
      unlightSend();
    }
    state.input = input;
    state.origMinHeight = input.style.minHeight;
    applyTextStyles();
    applyGrow();
    lightSend();
    layout();
  }

  // ---------- 显示 / 隐藏 ----------
  function saveFocus() {
    const a = deepActive();
    const root = editableRoot(a);
    if (!root) return null;
    const saved = { el: a };
    if (a.tagName === 'TEXTAREA') {
      saved.start = a.selectionStart;
      saved.end = a.selectionEnd;
    } else {
      const sel = getSelection();
      if (sel.rangeCount) saved.range = sel.getRangeAt(0).cloneRange();
    }
    return saved;
  }

  function restoreFocus(saved) {
    if (!saved || !saved.el.isConnected) return;
    saved.el.focus({ preventScroll: true });
    if (saved.range) {
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(saved.range);
    } else if (saved.start != null) {
      saved.el.setSelectionRange(saved.start, saved.end);
    }
  }

  async function show() {
    if (!state.article) return 'no-article';
    const input = findInput();
    if (!input) {
      toast('没找到输入框');
      return 'no-input';
    }
    await loadSettings();
    state.savedFocus = saveFocus();
    // 让真输入框失去焦点：输入法就不会把字打进去
    if (state.savedFocus) state.savedFocus.el.blur();
    if (!host.isConnected) document.documentElement.appendChild(host);
    host.style.display = '';
    state.active = true;
    textEl.textContent = state.article.text;
    attachTo(input);
    render(false);
    resetBlink();
    cancelAnimationFrame(state.raf);
    state.raf = requestAnimationFrame(tick);
    prefetchNext();
    return 'shown';
  }

  function hide() {
    if (!state.active) return;
    state.active = false;
    cancelAnimationFrame(state.raf);
    clearInterval(state.blinkTimer);
    host.remove();
    restoreGrow(state.input);
    unlightSend();
    state.input = null;
    saveProgressNow();
    restoreFocus(state.savedFocus);
    state.savedFocus = null;
  }

  async function toggle() {
    if (state.active) return hide();
    if (!state.article) {
      const art = await MoyuRecent.load((await MoyuRecent.list())[0]);
      if (!art) {
        toast('先点插件图标，选一个要读的网页');
        return;
      }
      state.article = art;
      state.anchor = art.offset || 0;
    }
    await show();
  }

  // opts.replace：顺着翻章时传上一章网址，最近阅读里同一本书只占一条
  async function setArticle(art, resume = true, opts = {}) {
    const old = (await MoyuRecent.list()).find((r) => r.url === art.url);
    // 换文章、定位、重绘要在同一帧里完成，中间不能有 await
    state.article = art;
    state.anchor = resume && old ? old.offset || 0 : 0;
    if (state.active) {
      textEl.textContent = art.text;
      layout();
      render(false);
      resetBlink();
    }
    await MoyuRecent.upsert({ ...art, offset: state.anchor }, opts);
    const result = state.active ? 'shown' : await show();
    if (result === 'shown') prefetchNext();
    if (art.warn && result === 'shown') toast(art.warn);
    return result;
  }

  // ---------- 存储：最近阅读（见 recent-store.js）+ 设置 ----------
  function saveProgressSoon() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveProgressNow, 400);
  }

  async function saveProgressNow() {
    clearTimeout(state.saveTimer);
    const a = state.article;
    if (!a) return;
    await MoyuRecent.saveOffset(a.url, state.anchor);
  }

  async function loadSettings() {
    const { settings = {} } = await chrome.storage.local.get('settings');
    state.lines = Math.min(20, Math.max(1, parseInt(settings.lines, 10) || DEFAULT_LINES));
    state.block = typeof settings.block === 'string' ? settings.block : '';
  }

  // 屏蔽规则改了：当前这章立即重新过滤；缓存的章节作废
  function reapplyBlock() {
    state.prefetch = null;
    state.prevCache = null;
    const a = state.article;
    if (!a) return;
    const next = applyBlock(a);
    if (next.text !== a.text) {
      // 用当前位置后面的一小段文字在新正文里找回阅读位置，找不到就按比例
      const snippet = a.text.slice(state.anchor, state.anchor + 30);
      const idx = snippet ? next.text.indexOf(snippet) : -1;
      state.anchor = idx >= 0 ? idx : Math.round((state.anchor / Math.max(1, a.text.length)) * next.text.length);
      state.article = next;
      if (state.active) textEl.textContent = next.text;
      MoyuRecent.upsert({ ...next, offset: state.anchor });
    } else {
      state.article = next;
    }
    if (state.active) prefetchNext();
  }

  chrome.storage.onChanged.addListener((changes) => {
    if (!changes.settings) return;
    const before = state.block;
    loadSettings().then(() => {
      if (state.block !== before) reapplyBlock();
      if (!state.active) return;
      restoreGrow(state.input);
      applyGrow();
      layout();
      render(false);
    });
  });

  // ---------- 小提示 ----------
  function toast(msg) {
    const t = document.createElement('moyu-toast');
    const s = t.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = `:host{all:initial;position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);
      font:13px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#fff;background:rgba(0,0,0,.75);
      padding:6px 12px;border-radius:6px;pointer-events:none;transition:opacity .3s}`;
    s.append(st, document.createTextNode(msg));
    document.documentElement.appendChild(t);
    setTimeout(() => (t.style.opacity = '0'), 1800);
    setTimeout(() => t.remove(), 2200);
  }

  // ---------- 消息 ----------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    (async () => {
      switch (msg.type) {
        case 'ping':
          return { ok: true };
        case 'toggle':
          await toggle();
          return { ok: true, active: state.active };
        case 'load-html': {
          await loadSettings();
          const art = applyBlock(MoyuExtract.extractArticle(msg.html, msg.url));
          if (!art.text) return { error: '没有提取到正文' };
          const result = await setArticle(art);
          return { ok: true, title: art.title, active: state.active, result };
        }
        case 'load-recent': {
          const hit = await MoyuRecent.load((await MoyuRecent.list()).find((r) => r.url === msg.url));
          if (!hit) return { error: '记录不存在' };
          const result = await setArticle(hit);
          return { ok: true, active: state.active, result };
        }
        case 'diagnose':
          return diagnose();
        case 'load-text':
          await setArticle({ title: msg.title || '', text: msg.text, url: msg.url || 'test:', next: msg.next || null, prev: msg.prev || null }, false);
          return { ok: true, active: state.active };
        case 'now':
          return nowInfo();
        case 'toc':
          return getToc();
        case 'goto':
          return { ok: true, result: await gotoUrl(msg.url) };
        case 'seek':
          return { ok: true, result: await seek(Number(msg.percent) || 0) };
        case 'chapter': {
          const a = await ensureArticle();
          if (!a) return { error: '还没有在读的文章' };
          if (!a[msg.which]) return { error: msg.which === 'next' ? '没有下一章' : '没有上一章' };
          await gotoChapter(msg.which);
          if (state.article === a) return { error: '章节加载失败' };
          return { ok: true, result: state.active ? 'shown' : await show() };
        }
        case 'get-state':
          return debugState();
        default:
          return { error: 'unknown' };
      }
    })().then(sendResponse, (e) => sendResponse({ error: String(e && e.message) }));
    return true;
  });

  // 诊断：用户在弹窗里点「诊断」，把这些信息复制给开发者
  function describe(node) {
    if (!node) return null;
    const r = node.getBoundingClientRect();
    const cs = getComputedStyle(node);
    return {
      tag: node.tagName.toLowerCase(),
      id: node.id || undefined,
      cls: (typeof node.className === 'string' ? node.className : '').slice(0, 120) || undefined,
      ce: node.getAttribute('contenteditable') || undefined,
      role: node.getAttribute('role') || undefined,
      ph: (node.getAttribute('placeholder') || node.getAttribute('data-placeholder') || '').slice(0, 40) || undefined,
      rect: [r.left, r.top, r.width, r.height].map(Math.round),
      vis: `${cs.display}/${cs.visibility}/${cs.opacity}`,
      font: `${cs.fontSize} ${cs.lineHeight} ${cs.color}`,
      minH: node.style.minHeight || undefined,
      maxH: cs.maxHeight,
    };
  }

  function diagnose() {
    const picked = findInput();
    const chain = [];
    for (let n = picked && picked.parentElement, i = 0; n && i < 6; n = n.parentElement, i++) {
      const cs = getComputedStyle(n);
      const r = n.getBoundingClientRect();
      chain.push(`${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''} ${cs.display} of=${cs.overflowX}/${cs.overflowY} maxH=${cs.maxHeight} bg=${cs.backgroundColor} ${[r.left, r.top, r.width, r.height].map(Math.round).join(',')}`);
    }
    const cands = [...document.querySelectorAll('textarea, [contenteditable], [role="textbox"]')].slice(0, 10).map(describe);
    return {
      version: chrome.runtime.getManifest().version,
      host: location.hostname,
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      hasFocus: document.hasFocus(),
      activeElement: describe(deepActive()),
      picked: describe(picked),
      method: state.findMethod,
      parents: chain,
      candidates: cands,
      overlay: {
        active: state.active,
        inDom: host.isConnected,
        display: host.style.display,
        rect: host.isConnected ? [host.style.left, host.style.top, host.style.width, host.style.height] : null,
        clip: host.style.clipPath || undefined,
        lh: state.lh,
        visibleLines: state.visibleLines,
        topLine: state.topLine,
        textLen: textEl.textContent.length,
        keysSeen: state.keysSeen || 0,
        lastKey: state.lastKey,
        maxTop: state.active ? maxTop() : null,
        color: textEl.style.color,
        bg: box.style.background,
      },
      article: state.article
        ? { title: state.article.title, len: state.article.text.length, next: state.article.next, prev: state.article.prev, warn: state.article.warn }
        : null,
    };
  }

  function debugState() {
    const rr = (r) => r && { x: r.left, y: r.top, w: r.width, h: r.height };
    return {
      active: state.active,
      title: state.article && state.article.title,
      url: state.article && state.article.url,
      text: state.article && state.article.text,
      next: state.article && state.article.next,
      prefetch: state.prefetch && state.prefetch.url,
      topLine: state.topLine,
      totalLines: state.active ? totalLines() : 0,
      visibleLines: state.visibleLines,
      lh: state.lh,
      anchor: state.anchor,
      host: state.active ? rr(host.getBoundingClientRect()) : null,
      box: state.active ? rr(box.getBoundingClientRect()) : null,
      view: state.active ? rr(view.getBoundingClientRect()) : null,
      caret: state.active ? rr(caret.getBoundingClientRect()) : null,
      input: state.input ? rr(state.input.getBoundingClientRect()) : null,
      textStyle: {
        font: textEl.style.fontFamily, size: textEl.style.fontSize, color: textEl.style.color,
        lineHeight: textEl.style.lineHeight, bg: box.style.background,
      },
    };
  }
})();
