// 正文提取：HTML 字符串 → { title, text, next, prev }。
// text 是纯文字，段落之间只用一个换行分隔，段首不缩进。

(() => {

  const DROP = [
    'script', 'style', 'noscript', 'template', 'img', 'picture', 'figure', 'svg', 'canvas',
    'video', 'audio', 'iframe', 'object', 'embed', 'table', 'pre', 'button', 'form',
    'input', 'select', 'textarea', 'math',
  ].join(',');

  const BLOCK = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'DT',
    'FIELDSET', 'FIGCAPTION', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP',
    'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'SECTION', 'SUMMARY', 'UL', 'TR', 'CENTER',
  ]);

  // 空白：普通空格、制表、不换行空格、全角空格、零宽字符
  const SPACES = /[\s 　​﻿]+/g;

  function nodeToText(root) {
    root.querySelectorAll(DROP).forEach((el) => el.remove());
    const lines = [];
    let cur = '';
    const flush = () => {
      const t = cur.replace(SPACES, ' ').trim();
      if (t) lines.push(t);
      cur = '';
    };
    const walk = (node) => {
      if (node.nodeType === 3) {
        cur += node.data;
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === 'BR') return flush();
      const block = BLOCK.has(tag);
      if (block) flush();
      for (const c of node.childNodes) walk(c);
      if (block) flush();
    };
    walk(root);
    flush();
    return lines;
  }

  function htmlToLines(html) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    return nodeToText(doc.body);
  }

  const NEXT_RE = /^(下一?章|下一页|下一节|下页|下一篇|next( page| chapter)?|next\s*[›»>]|[›»]|>>)$/i;
  const PREV_RE = /^(上一?章|上一页|上一节|上页|上一篇|prev(ious)?( page| chapter)?|[‹«]\s*prev(ious)?|[‹«]|<<)$/i;

  function resolve(href, base) {
    if (!href || /^\s*(javascript:|#|mailto:)/i.test(href)) return null;
    try {
      const u = new URL(href, base);
      if (!/^https?:|^file:/.test(u.protocol)) return null;
      u.hash = '';
      return u.href;
    } catch (_) {
      return null;
    }
  }

  function findChapterLinks(doc, base) {
    let next = null;
    let prev = null;
    const relNext = doc.querySelector('link[rel~="next"], a[rel~="next"]');
    const relPrev = doc.querySelector('link[rel~="prev"], a[rel~="prev"]');
    if (relNext) next = resolve(relNext.getAttribute('href'), base);
    if (relPrev) prev = resolve(relPrev.getAttribute('href'), base);
    for (const a of doc.querySelectorAll('a[href]')) {
      if (next && prev) break;
      const label = (a.textContent || a.getAttribute('title') || '').replace(SPACES, ' ').trim();
      if (!label || label.length > 20) continue;
      // 允许 "下一章 →" "← 上一章" 这类带箭头的写法
      const core = label.replace(/[→←\->»«›‹<\s]+$/g, '').replace(/^[→←\-<«‹\s]+/g, '') || label;
      if (!next && (NEXT_RE.test(label) || NEXT_RE.test(core))) next = resolve(a.getAttribute('href'), base);
      else if (!prev && (PREV_RE.test(label) || PREV_RE.test(core))) prev = resolve(a.getAttribute('href'), base);
    }
    const self = resolve(base, base);
    if (next === self) next = null;
    if (prev === self) prev = null;
    return { next, prev };
  }

  // ---------- 去掉翻章导航 ----------
  // 很多小说站把「上一章 目录 下一章」放在正文容器里，Readability 会把它当正文留下。
  // 以上一章 / 下一章链接为起点往外找：只要容器里除了导航链接只剩分隔符，就整块删掉。
  const NAV_MISC_RE = /^(目录|章节目录|返回目录|回目录|章节列表|返回列表|书页|返回书页|书架|加入书架|书签|加入书签|投推荐票|推荐本书|首页|返回首页|返回|contents|table of contents|index|back|home)$/i;
  const NAV_SEP_RE = /^[\s​|｜/、,，.。·•\-—_:：;；()（）\[\]【】<>《》«»‹›←→↑]*$/;

  const navCore = (label) => label.replace(/[→←\->»«›‹<\s]+$/g, '').replace(/^[→←\-<«‹\s]+/g, '') || label;
  const anchorLabel = (a) => (a.textContent || '').replace(SPACES, ' ').trim();
  const isChapterLabel = (label) =>
    !!label && label.length <= 20 && (NEXT_RE.test(label) || PREV_RE.test(label) || NEXT_RE.test(navCore(label)) || PREV_RE.test(navCore(label)));
  const isNavLabel = (label) => isChapterLabel(label) || NAV_MISC_RE.test(navCore(label));

  // 元素里去掉导航链接的文字后，是否只剩分隔符
  function onlyNav(el) {
    let rest = '';
    const walk = (node) => {
      if (node.nodeType === 3) rest += node.data;
      else if (node.nodeType === 1) {
        if (node.tagName === 'A' && isNavLabel(anchorLabel(node))) return;
        for (const c of node.childNodes) walk(c);
      }
    };
    walk(el);
    return NAV_SEP_RE.test(rest);
  }

  function stripChapterNav(doc) {
    const body = doc.body;
    if (!body) return;
    for (const a of [...body.querySelectorAll('a')]) {
      if (!a.isConnected || !isChapterLabel(anchorLabel(a))) continue;
      let box = a;
      for (let p = a.parentElement; p && p !== body && onlyNav(p); p = p.parentElement) box = p;
      box.remove();
    }
  }

  // 私用区字符占比高，说明网站用了防抓取字体（本扩展不做破解），提示用户部分字显示不出来
  function puaWarning(text) {
    const n = (text.match(/[\ue000-\uf8ff]/g) || []).length;
    return n > 5 && n / Math.max(1, text.length) > 0.005 ? '这个网站用了防抓取字体，部分字显示不出来' : null;
  }

  function extractArticle(html, url) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const { next, prev } = findChapterLinks(doc, url);
    const pageTitle = (doc.title || '').replace(SPACES, ' ').trim();
    stripChapterNav(doc);

    let title = pageTitle;
    let lines = [];
    try {
      const article = new Readability(doc.cloneNode(true), { charThreshold: 100 }).parse();
      if (article) {
        title = (article.title || pageTitle).replace(SPACES, ' ').trim();
        lines = htmlToLines(article.content || '');
      }
    } catch (e) {
      console.warn('[摸鱼] Readability 失败', e);
    }

    // Readability 没拿到多少字时，退回整页文字（去掉导航、页眉页脚）。
    if (lines.join('').length < 200 && doc.body) {
      doc.body.querySelectorAll('nav, header, footer, aside').forEach((el) => el.remove());
      const all = nodeToText(doc.body);
      if (all.join('').length > lines.join('').length) lines = all;
    }

    // 标题常带「 - 站名」后缀；页面 h1 被标题包含时，用 h1 更干净
    const h1 = doc.querySelector('h1');
    const h1Text = h1 ? h1.textContent.replace(SPACES, ' ').trim() : '';
    if (h1Text && h1Text.length >= 2 && title.includes(h1Text) && title !== h1Text) title = h1Text;

    // 正文第一行常常就是标题，别重复
    if (title && lines[0] && lines[0] === title) lines.shift();
    const text = [title, ...lines].filter(Boolean).join('\n');
    return { title: title || url, text, next, prev, url, warn: puaWarning(text) };
  }

  // ---------- 屏蔽规则 ----------
  // 每行一条：
  //   普通文字   → 含这段文字的整行删掉
  //   /正则/标志 → 只删掉匹配的部分，删完是空行就整行删掉
  // 空行和 # 开头的行忽略；正则写错了就当普通文字。
  function parseRules(src) {
    const rules = [];
    for (let raw of String(src || '').split(/\r?\n/)) {
      raw = raw.trim();
      if (!raw || raw.startsWith('#')) continue;
      const m = raw.match(/^\/(.+)\/([a-z]*)$/i);
      if (m) {
        try {
          const flags = m[2].includes('g') ? m[2] : `${m[2]}g`;
          rules.push({ re: new RegExp(m[1], flags) });
          continue;
        } catch (_) {
          /* 当普通文字 */
        }
      }
      rules.push({ word: raw });
    }
    return rules;
  }

  // 返回 { text, removed }，removed 是删掉的行数
  function filterText(text, src) {
    const rules = parseRules(src);
    if (!rules.length || !text) return { text, removed: 0 };
    const out = [];
    let removed = 0;
    for (const line of text.split('\n')) {
      let kept = line;
      for (const r of rules) {
        if (r.word) {
          if (kept.includes(r.word)) {
            kept = '';
            break;
          }
        } else {
          kept = kept.replace(r.re, '').replace(SPACES, ' ').trim();
        }
      }
      if (kept) out.push(kept);
      else removed++;
    }
    return { text: out.join('\n'), removed };
  }

  globalThis.MoyuExtract = { extractArticle, filterText };
})();
