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

  // ---------- 站点专用处理 ----------
  // 番茄小说：正文用防抓取字体，常用字被换成私用区编码（当前字体是 U+E3E8–U+E55B）。
  // 这份对照表是把番茄字体（思源黑体 Normal 子集）的每个字形和 Noto Sans SC DemiLight 逐个比对像素得出的，
  // 生成脚本见 test/tools/build-fanqie-map.mjs；番茄换字体后运行 `node build-fanqie-map.mjs <章节页网址> --write` 即可。
  const FANQIE_FONT_ID = 'dc027189e0ba4cd';
  const FANQIE_BASE = 0xe3e8;
  const FANQIE_MAP = "D在主特家军然表场4要只v和\u00006别还g现儿岁\u0000\u0000此象月3出战工相o男直失世F都平文什VO将真T那当\u0000会立些u是十张学气大爱两命全后东性通被1它乐接而感车山公了常以何可话先pi叫轻M士w着变尔快l个说少色里安花远7难师放t报认面道S\u0000克地度I好机U民写把万同水新没书电吃像斯5为y白几日教看但第加候作上拉住有法r事应位利你声身国问马女他Y比父xAHNsX边美对所金活回意到z从j知又内因点Q三定8Rb正或夫向德听更\u0000得告并本q过记L让打f人就者去原满体做经K走如孩cG给使物\u0000最笑部\u0000员等受k行一条果动光门头见往自解成处天能于名其发总母的死手入路进心来h时力多开已许d至由很界n小与Z想代么分生口再妈望次西风种带J\u0000实情才这\u0000E我神格长觉间年眼无不亲关结0友信下却重己老2音字m呢明之前高PB目太e9起稜她也W用方子英每理便四数期中C外样a海们任";

  function decodeFanqie(str) {
    // 范围由 FANQIE_BASE 和表长决定，换字体后不用改这里
    return str.replace(/[\ue000-\uf8ff]/g, (c) => {
      const t = FANQIE_MAP[c.charCodeAt(0) - FANQIE_BASE];
      return t && t !== '\u0000' ? t : c;
    });
  }

  const SITES = [
    {
      test: (host) => /(^|\.)fanqienovel\.com$/.test(host),
      extract(html, url) {
        const warn = html.includes('awesome-font') && !html.includes(FANQIE_FONT_ID)
          ? '番茄小说换了防抓取字体，部分字可能显示不对' : null;
        const doc = new DOMParser().parseFromString(decodeFanqie(html), 'text/html');
        const box = doc.querySelector('.muye-reader-content');
        if (!box) return null;
        // 章节标题在正文容器外面（.muye-reader-box 的页眉里）
        const h1 = doc.querySelector('.muye-reader-title') || box.querySelector('h1');
        const title = h1 ? h1.textContent.replace(SPACES, ' ').trim() : '';
        box.querySelectorAll('.muye-reader-box-header, .muye-reader-subtitle').forEach((e) => e.remove());
        const lines = nodeToText(box);
        const id = (k) => {
          const m = html.match(new RegExp(`"${k}"\\s*:\\s*"(\\d+)"`));
          return m ? new URL(`/reader/${m[1]}`, url).href : null;
        };
        return { title, lines, next: id('nextItemId'), prev: id('preItemId'), warn };
      },
    },
  ];

  // 私用区字符占比高，说明网站用了防抓取字体，而我们没有对照表
  function puaWarning(text) {
    const n = (text.match(/[\ue000-\uf8ff]/g) || []).length;
    return n > 5 && n / Math.max(1, text.length) > 0.005 ? '这个网站用了防抓取字体，部分字显示不出来' : null;
  }

  function extractArticle(html, url) {
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch (_) {}
    const site = SITES.find((x) => x.test(host));
    if (site) {
      const r = site.extract(html, url);
      if (r && r.lines.length) {
        const text = [r.title, ...r.lines].filter(Boolean).join('\n');
        return { title: r.title || url, text, next: r.next, prev: r.prev, url, warn: r.warn || puaWarning(text) };
      }
    }

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const { next, prev } = findChapterLinks(doc, url);
    const pageTitle = (doc.title || '').replace(SPACES, ' ').trim();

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

  globalThis.MoyuExtract = { extractArticle };
})();
