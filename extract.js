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

  const TOC_RE = /^(目录|章节目录|返回目录|回目录|章节列表|全部章节|返回书页|书页|返回列表|contents|table of contents|index)$/i;

  function findChapterLinks(doc, base) {
    let next = null;
    let prev = null;
    let toc = null;
    const relToc = doc.querySelector('link[rel~="index"], link[rel~="contents"], a[rel~="index"], a[rel~="contents"]');
    if (relToc) toc = resolve(relToc.getAttribute('href'), base);
    const relNext = doc.querySelector('link[rel~="next"], a[rel~="next"]');
    const relPrev = doc.querySelector('link[rel~="prev"], a[rel~="prev"]');
    if (relNext) next = resolve(relNext.getAttribute('href'), base);
    if (relPrev) prev = resolve(relPrev.getAttribute('href'), base);
    const tocLinks = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      const label = (a.textContent || a.getAttribute('title') || '').replace(SPACES, ' ').trim();
      if (!label || label.length > 20) continue;
      // 允许 "下一章 →" "← 上一章" 这类带箭头的写法
      const core = label.replace(/[→←\->»«›‹<\s]+$/g, '').replace(/^[→←\-<«‹\s]+/g, '') || label;
      if (TOC_RE.test(core)) tocLinks.push(a);
      else if (!next && (NEXT_RE.test(label) || NEXT_RE.test(core))) next = resolve(a.getAttribute('href'), base);
      else if (!prev && (PREV_RE.test(label) || PREV_RE.test(core))) prev = resolve(a.getAttribute('href'), base);
    }
    // 网站顶栏也常有「目录」，优先用和上一章 / 下一章挨在一起的那个
    if (!toc && tocLinks.length) {
      const nearNav = (a) => {
        // 只看附近的小容器：链接一多就是整页了
        for (let p = a.parentElement, i = 0; p && i < 3 && !/^(BODY|HTML|MAIN|ARTICLE)$/.test(p.tagName); p = p.parentElement, i++) {
          const links = p.querySelectorAll('a');
          if (links.length > 12) break;
          if ([...links].some((x) => isChapterLabel(anchorLabel(x)))) return true;
        }
        return false;
      };
      const pick = tocLinks.find(nearNav) || tocLinks[0];
      toc = resolve(pick.getAttribute('href'), base);
    }
    const self = resolve(base, base);
    if (next === self) next = null;
    if (prev === self) prev = null;
    if (toc === self) toc = null;
    return { next, prev, toc };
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

  // ---------- 不用普通链接翻章的网站 ----------
  // 页面数据放在 <script>window.__INITIAL_STATE__={...}</script> 里，按括号配对取出 JSON
  function initialState(doc) {
    for (const s of doc.querySelectorAll('script:not([src])')) {
      const src = s.textContent;
      const at = src.indexOf('__INITIAL_STATE__');
      if (at < 0) continue;
      const i = src.indexOf('{', at);
      if (i < 0) continue;
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let j = i; j < src.length; j++) {
        const c = src[j];
        if (inStr) {
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) {
          try {
            return JSON.parse(src.slice(i, j + 1).replace(/:undefined([,}])/g, ':null$1'));
          } catch (_) {
            return null;
          }
        }
      }
    }
    return null;
  }

  // 番茄小说：章节页 /reader/<章节id>，书页（含目录）/page/<书id>
  // 正文用防抓取字体，常用字被换成私用区编码（当前字体是 U+E3E8–U+E55B）。
  // 这份对照表是把番茄字体（思源黑体 Normal 子集）的每个字形和 Noto Sans SC DemiLight 逐个比对像素得出的，
  // 生成脚本见 test/tools/build-fanqie-map.mjs；番茄换字体后运行 `npm run fanqie-map -- <章节页网址> --write` 即可。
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

  const FANQIE = {
    match: (u) => /(^|\.)fanqienovel\.com$/.test(u.hostname),
    decode: decodeFanqie,
    // 页面引用了防抓取字体但不是表对应的那个：番茄换字体了
    warn: (html) => (html.includes('awesome-font') && !html.includes(FANQIE_FONT_ID) ? '番茄小说换了防抓取字体，部分字可能显示不对' : null),
    // 正文只取 .muye-reader-content，章节标题在它外面的页眉里
    body(doc) {
      const box = doc.querySelector('.muye-reader-content');
      if (!box) return null;
      const h1 = doc.querySelector('.muye-reader-title') || box.querySelector('h1');
      box.querySelectorAll('.muye-reader-box-header, .muye-reader-subtitle').forEach((e) => e.remove());
      return { title: h1 ? h1.textContent.replace(SPACES, ' ').trim() : '', lines: nodeToText(box) };
    },
    links(doc, u) {
      const cd = initialState(doc)?.reader?.chapterData;
      if (!cd) return null;
      const reader = (id) => (id ? `${u.origin}/reader/${id}` : null);
      return {
        next: reader(cd.nextItemId),
        prev: reader(cd.preItemId),
        toc: cd.bookId ? `${u.origin}/page/${cd.bookId}` : null,
        title: String(cd.title || '').trim() || null,
      };
    },
    toc(doc, u) {
      const vols = initialState(doc)?.page?.chapterListWithVolume;
      if (!Array.isArray(vols)) return null;
      return vols.flat().filter((c) => c && c.itemId).map((c) => ({ title: String(c.title || '').trim(), url: `${u.origin}/reader/${c.itemId}` }));
    },
  };
  const SITES = [FANQIE];
  const siteFor = (url) => {
    try {
      const u = new URL(url);
      const site = SITES.find((s) => s.match(u));
      return site ? { site, u } : null;
    } catch (_) {
      return null;
    }
  };

  function extractArticle(html, url) {
    const hit = siteFor(url);
    const siteWarn = hit && hit.site.warn ? hit.site.warn(html) : null;
    if (hit && hit.site.decode) html = hit.site.decode(html);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    let { next, prev, toc } = findChapterLinks(doc, url);
    const special = hit && hit.site.links(doc, hit.u);
    if (special) ({ next, prev, toc } = special);
    const pageTitle = (doc.title || '').replace(SPACES, ' ').trim();
    stripChapterNav(doc);

    let title = pageTitle;
    let lines = [];
    // 网站专用的正文位置优先，没有再交给 Readability
    const body = hit && hit.site.body ? hit.site.body(doc.cloneNode(true)) : null;
    if (body && body.lines.length) {
      lines = body.lines;
      if (body.title) title = body.title;
    } else {
      try {
        const article = new Readability(doc.cloneNode(true), { charThreshold: 100 }).parse();
        if (article) {
          title = (article.title || pageTitle).replace(SPACES, ' ').trim();
          lines = htmlToLines(article.content || '');
        }
      } catch (e) {
        console.warn('[摸鱼] Readability 失败', e);
      }
    }

    // Readability 没拿到多少字时，退回整页文字（去掉导航、页眉页脚）。
    if (!(body && body.lines.length) && lines.join('').length < 200 && doc.body) {
      doc.body.querySelectorAll('nav, header, footer, aside').forEach((el) => el.remove());
      const all = nodeToText(doc.body);
      if (all.join('').length > lines.join('').length) lines = all;
    }

    // 标题常带「 - 站名」后缀；页面 h1 被标题包含时，用 h1 更干净
    const h1 = doc.querySelector('h1');
    const h1Text = h1 ? h1.textContent.replace(SPACES, ' ').trim() : '';
    if (h1Text && h1Text.length >= 2 && title.includes(h1Text) && title !== h1Text) title = h1Text;
    if (special && special.title) title = special.title;

    // 正文第一行常常就是标题，别重复
    if (title && lines[0] && lines[0] === title) lines.shift();
    const text = [title, ...lines].filter(Boolean).join('\n');
    return { title: title || url, text, next, prev, toc, url, warn: siteWarn || puaWarning(text) };
  }

  // ---------- 目录页：找出章节列表 ----------
  // 页面上链接最多的那个容器通常就是完整目录（「最新章节」那一小块链接少，比不过它）。
  // 返回 [{ title, url }]，按页面顺序，去重。
  const LIST_BOX = 'ul, ol, dl, tbody, table, section, article, main, div';
  const CHAPTER_TITLE_RE = /第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章节回卷集话篇]|^\d+[.、\s]|chapter\s*\d+/i;

  function extractToc(html, url, current) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const hit = siteFor(url);
    const special = hit && hit.site.toc(doc, hit.u);
    if (special && special.length) return special;
    let host = '';
    try {
      host = new URL(url).host;
    } catch (_) {}
    const groups = new Map();
    for (const a of doc.querySelectorAll('a[href]')) {
      const title = anchorLabel(a);
      if (!title || title.length > 60 || isNavLabel(title) || TOC_RE.test(title)) continue;
      const href = resolve(a.getAttribute('href'), url);
      if (!href || href === url) continue;
      try {
        if (new URL(href).host !== host) continue;
      } catch (_) {
        continue;
      }
      const box = (a.parentElement && a.parentElement.closest(LIST_BOX)) || doc.body;
      if (!groups.has(box)) groups.set(box, []);
      groups.get(box).push({ title, url: href });
    }
    let best = [];
    let bestScore = 0;
    for (const items of groups.values()) {
      const chapterLike = items.filter((i) => CHAPTER_TITLE_RE.test(i.title)).length;
      let score = items.length + chapterLike * 2;
      if (current && items.some((i) => i.url === current)) score *= 2;
      if (score > bestScore) {
        best = items;
        bestScore = score;
      }
    }
    if (best.length < 3) return [];
    // 重复的链接留最后一个：很多站把「最新章节」放在完整目录前面，留后面的顺序才对
    const last = new Map(best.map((i, n) => [i.url, n]));
    return best.filter((i, n) => last.get(i.url) === n);
  }

  // 章节页没有「目录」链接时猜一个：/book/1/100.html → /book/1/
  function guessTocUrl(url) {
    try {
      const u = new URL(url);
      if (!/\/[^/]+\.\w+$|\/\d+\/?$/.test(u.pathname)) return null;
      u.pathname = u.pathname.replace(/[^/]+\/?$/, '');
      u.search = '';
      u.hash = '';
      return u.pathname === '/' ? null : u.href;
    } catch (_) {
      return null;
    }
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

  globalThis.MoyuExtract = { extractArticle, filterText, extractToc, guessTocUrl };
})();
