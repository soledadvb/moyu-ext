// 正文提取（extract.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadExtract, read } from './helpers.js';

const MoyuExtract = loadExtract();
const { extractArticle } = MoyuExtract;

const paras = (n, prefix = '这是正文段落') =>
  Array.from({ length: n }, (_, i) => `<p>${prefix}${i + 1}，内容足够长，让正文提取能认出这里是文章的主体部分而不是导航。</p>`).join('\n');

const page = ({ title = '第一章 出发 - 某某小说网', h1 = '第一章 出发', body = paras(8), extra = '' } = {}) => `<!doctype html>
<html><head><title>${title}</title>${extra}</head><body>
<nav><a href="/">首页</a> <a href="/list">目录</a></nav>
<article><h1>${h1}</h1>${body}</article>
<footer>版权所有 © 某某小说网</footer>
</body></html>`;

const URL0 = 'https://novel.example.com/book/1/100.html';

test('提取正文，去掉导航和页脚', () => {
  const a = extractArticle(page(), URL0);
  assert.match(a.text, /这是正文段落1，/);
  assert.match(a.text, /这是正文段落8，/);
  assert.doesNotMatch(a.text, /首页|版权所有/);
  assert.equal(a.url, URL0);
});

test('段落之间只有一个换行，没有空行和首尾空白', () => {
  const a = extractArticle(page({ body: '<p>  第一段，前后有空格\u3000</p>\n\n<p>第二段</p>' + paras(6) }), URL0);
  const lines = a.text.split('\n');
  assert.ok(lines.every((l) => l.length > 0 && l === l.trim()), '不应有空行或首尾空白');
  assert.ok(lines.includes('第一段，前后有空格'));
});

test('<br> 分行，零宽字符和全角空格被当作空白', () => {
  const a = extractArticle(page({ body: '<p>上一行<br>下\u200b一\u3000行</p>' + paras(6) }), URL0);
  assert.ok(a.text.split('\n').includes('上一行'));
  assert.ok(a.text.split('\n').includes('下 一 行'));
});

test('去掉图片、脚本、表格', () => {
  const body = paras(6) + '<script>var secret = 1;</script><table><tr><th>姓名</th><th>年龄</th></tr><tr><td>表格里的字</td><td>18</td></tr><tr><td>李四</td><td>20</td></tr></table><img alt="图片说明">';
  const a = extractArticle(page({ body }), URL0);
  assert.doesNotMatch(a.text, /secret|表格里的字|图片说明/);
});

test('标题带站名后缀时用 h1，并且正文第一行不重复标题', () => {
  const a = extractArticle(page(), URL0);
  assert.equal(a.title, '第一章 出发');
  const lines = a.text.split('\n');
  assert.equal(lines[0], '第一章 出发');
  assert.notEqual(lines[1], '第一章 出发');
});

test('每行都很短的页面（如诗歌）也能拿到全部文字', () => {
  const poem = Array.from({ length: 30 }, (_, i) => `<div>短诗第${i}行</div>`).join('');
  const a = extractArticle(`<html><head><title>诗</title></head><body><div>${poem}</div></body></html>`, URL0);
  const lines = a.text.split('\n');
  for (let i = 0; i < 30; i++) assert.ok(lines.includes(`短诗第${i}行`), `缺少第 ${i} 行`);
});

test('单格排版表格里的文字保留（Readability 会把它拆成段落）', () => {
  const a = extractArticle(page({ body: paras(6) + '<table><tr><td>排版表格里的正文</td></tr></table>' }), URL0);
  assert.match(a.text, /排版表格里的正文/);
});

test('页面完全没有文字时 text 只有标题或为空，不抛错', () => {
  const a = extractArticle('<html><head><title></title></head><body></body></html>', URL0);
  assert.equal(typeof a.text, 'string');
});

// ---------- 上一章 / 下一章 ----------
const links = (html) => {
  const a = extractArticle(page({ body: paras(8) + html }), URL0);
  return { next: a.next, prev: a.prev };
};

test('按文字识别「上一章」「下一章」，相对地址转绝对地址', () => {
  assert.deepEqual(links('<a href="99.html">上一章</a> <a href="101.html">下一章</a>'), {
    prev: 'https://novel.example.com/book/1/99.html',
    next: 'https://novel.example.com/book/1/101.html',
  });
});

test('识别带箭头和英文的写法', () => {
  assert.deepEqual(links('<a href="/p">← 上一页</a> <a href="/n">下一页 →</a>'), {
    prev: 'https://novel.example.com/p',
    next: 'https://novel.example.com/n',
  });
  assert.deepEqual(links('<a href="/p">« Previous</a> <a href="/n">Next »</a>'), {
    prev: 'https://novel.example.com/p',
    next: 'https://novel.example.com/n',
  });
});

test('rel="next" / rel="prev" 优先', () => {
  const a = extractArticle(
    page({ extra: '<link rel="next" href="/rel-next"><link rel="prev" href="/rel-prev">', body: paras(8) + '<a href="/text-next">下一章</a>' }),
    URL0,
  );
  assert.equal(a.next, 'https://novel.example.com/rel-next');
  assert.equal(a.prev, 'https://novel.example.com/rel-prev');
});

test('忽略 javascript: 链接、纯锚点、指向自己的链接，并去掉 #hash', () => {
  assert.deepEqual(links('<a href="javascript:void(0)">下一章</a> <a href="#top">上一章</a>'), { next: null, prev: null });
  assert.deepEqual(links(`<a href="${URL0}">下一章</a>`), { next: null, prev: null });
  assert.equal(links('<a href="101.html#c">下一章</a>').next, 'https://novel.example.com/book/1/101.html');
});

test('文字太长的链接不算翻章链接', () => {
  assert.equal(links('<a href="/x">下一章的内容简介非常非常长长长长长长长长长长</a>').next, null);
});

test('私用区字符多时提示网站用了防抓取字体', () => {
  const pua = '\ue100\ue101\ue102\ue103\ue104\ue105\ue106';
  const a = extractArticle(page({ body: paras(6, pua) }), URL0);
  assert.match(a.warn, /防抓取字体/);
  assert.equal(extractArticle(page(), URL0).warn, null);
});

// ---------- 正文里的翻章导航不算正文 ----------
const textOf = (body) => extractArticle(page({ body }), URL0);

test('正文容器里的「上一章 目录 下一章」整行去掉，但链接照样识别', () => {
  const nav = '<div class="bottem"><a href="99.html">上一章</a> | <a href="/book/1/">返回目录</a> | <a href="101.html">下一章</a></div>';
  const a = textOf(nav + paras(8) + nav);
  assert.doesNotMatch(a.text, /上一章|下一章|返回目录/);
  assert.match(a.text, /这是正文段落8，/);
  assert.equal(a.next, 'https://novel.example.com/book/1/101.html');
  assert.equal(a.prev, 'https://novel.example.com/book/1/99.html');
});

test('导航和正文在同一段里时只删链接，不删正文', () => {
  const a = textOf(paras(8) + '<p>本章到此结束，<a href="101.html">下一章</a></p>');
  assert.ok(a.text.split('\n').includes('本章到此结束，'));
  assert.doesNotMatch(a.text, /下一章/);
});

test('正文里普通的「目录」链接不受影响', () => {
  const a = textOf(paras(8) + '<p>详见<a href="/toc">目录</a>一节</p>');
  assert.ok(a.text.split('\n').includes('详见目录一节'));
});

test('正文里出现「下一章」三个字（不是链接）保留', () => {
  const a = textOf(paras(8) + '<p>下一章</p>');
  assert.ok(a.text.split('\n').includes('下一章'));
});

// ---------- 目录 ----------
test('识别章节页上的「目录」链接', () => {
  const a = extractArticle(page({ body: paras(8) + '<div><a href="99.html">上一章</a> <a href="./">目录</a> <a href="101.html">下一章</a></div>' }), URL0);
  assert.equal(a.toc, 'https://novel.example.com/book/1/');
  // 只有顶栏的「目录」时用它
  assert.equal(extractArticle(page(), URL0).toc, 'https://novel.example.com/list');
  assert.equal(extractArticle('<html><body>' + paras(8) + '</body></html>', URL0).toc, null);
});

test('目录页：取链接最多的列表，「最新章节」里的重复项以完整目录的顺序为准', () => {
  const { extractToc } = MoyuExtract;
  const toc = '<html><body><nav><a href="/">首页</a><a href="/top">排行榜</a></nav>' +
    '<dl><dt>最新章节</dt><dd><a href="/book/1/5.html">第五章 终</a></dd><dd><a href="/book/1/4.html">第四章 夜</a></dd>' +
    '<dt>正文</dt>' + ['一 起', '二 承', '三 转', '四 夜', '五 终'].map((t, i) => `<dd><a href="${i + 1}.html">第${t.split(' ')[0]}章 ${t.split(' ')[1]}</a></dd>`).join('') +
    '</dl><a href="https://other.example.com/x">别的站</a></body></html>';
  const list = extractToc(toc, 'https://novel.example.com/book/1/', 'https://novel.example.com/book/1/3.html');
  assert.deepEqual(Array.from(list, (c) => c.title), ['第一章 起', '第二章 承', '第三章 转', '第四章 夜', '第五章 终']);
  assert.equal(list[2].url, 'https://novel.example.com/book/1/3.html');
});

test('目录页没有像样的列表时返回空', () => {
  assert.equal(MoyuExtract.extractToc('<html><body><a href="/a">关于</a></body></html>', 'https://x.example.com/b/', null).length, 0);
});

test('没有目录链接时按网址猜目录', () => {
  const { guessTocUrl } = MoyuExtract;
  assert.equal(guessTocUrl('https://n.example.com/book/1/100.html'), 'https://n.example.com/book/1/');
  assert.equal(guessTocUrl('https://n.example.com/book/1/100/'), 'https://n.example.com/book/1/');
  assert.equal(guessTocUrl('https://n.example.com/100.html'), null);
  assert.equal(guessTocUrl('https://n.example.com/read?id=1'), null);
});

// ---------- 番茄小说：翻章和目录在页面数据里，没有普通链接 ----------
const fqState = (o) => `<script>window.__INITIAL_STATE__=${JSON.stringify(o).replace('"__U__"', 'undefined')};(function(){})()</script>`;

test('番茄章节页：从页面数据取上一章、下一章、目录和章节标题', () => {
  const html = `<html><head><title>某书第2章 出门在线免费阅读_番茄小说官网</title></head><body>
    <div class="muye-reader-content">${paras(8)}</div>
    ${fqState({ common: { x: '__U__' }, reader: { chapterData: { title: '第2章 出门', bookId: '900', preItemId: '101', nextItemId: '103', content: '<p>a"}b</p>' } } })}
  </body></html>`;
  const a = extractArticle(html, 'https://fanqienovel.com/reader/102');
  assert.equal(a.title, '第2章 出门');
  assert.equal(a.prev, 'https://fanqienovel.com/reader/101');
  assert.equal(a.next, 'https://fanqienovel.com/reader/103');
  assert.equal(a.toc, 'https://fanqienovel.com/page/900');
});

test('番茄最新一章没有下一章', () => {
  const html = `<html><body>${paras(8)}${fqState({ reader: { chapterData: { title: '第9章', bookId: '900', preItemId: '108', nextItemId: '' } } })}</body></html>`;
  assert.equal(extractArticle(html, 'https://fanqienovel.com/reader/109').next, null);
});

test('番茄书页：从页面数据取全部章节（多卷按顺序）', () => {
  const ch = (id, title) => ({ itemId: id, title });
  const html = `<html><body><a href="/rank">排行</a>${fqState({
    page: { chapterListWithVolume: [[ch('101', '第1章 起'), ch('102', '第2章 承')], [ch('201', '第3章 转')]] },
  })}</body></html>`;
  const list = MoyuExtract.extractToc(html, 'https://fanqienovel.com/page/900', 'https://fanqienovel.com/reader/102');
  assert.deepEqual(Array.from(list, (c) => c.title), ['第1章 起', '第2章 承', '第3章 转']);
  assert.equal(list[1].url, 'https://fanqienovel.com/reader/102');
});

test('页面数据解析失败时退回普通链接识别', () => {
  const html = page({ body: paras(8) + '<a href="101.html">下一章</a><script>window.__INITIAL_STATE__={坏掉的</script>' });
  assert.equal(extractArticle(html, 'https://fanqienovel.com/book/1/100.html').next, 'https://fanqienovel.com/book/1/101.html');
});

// ---------- 番茄小说：防抓取字体解码 ----------
const FANQIE_ID = read('extract.js').match(/FANQIE_FONT_ID = '([^']+)'/)[1];
const fanqiePage = (content, fontRef = FANQIE_ID) => `<html><head>
<link rel="stylesheet" href="https://lf6-awef.bytetos.com/obj/awesome-font/c/${fontRef}.woff2"></head><body>
<div class="muye-reader-box"><div class="muye-reader-title">第1章 开始</div>
<div class="muye-reader-content"><div class="muye-reader-box-header">页眉</div><p>${content}</p><p>第二段</p></div></div>
<script>window.__INITIAL_STATE__={"reader":{"chapterData":{"title":"第1章 开始","bookId":"900","nextItemId":"7002","preItemId":"7000"}}}</script>
</body></html>`;

// 用编码写私用区字符，免得在编辑器里看不见
const pua = (...codes) => String.fromCharCode(...codes);

test('番茄：私用区字符还原成正常汉字，只取正文容器，取章节标题和翻章链接', () => {
  // U+E3E9 在、U+E3EA 主、U+E3E8 D、U+E3FC 儿
  const a = extractArticle(fanqiePage(pua(0xe3e9, 0xe3ea, 0xe3e8, 0xe3fc)), 'https://fanqienovel.com/reader/7001');
  assert.equal(a.title, '第1章 开始');
  assert.deepEqual(a.text.split(/\n/), ['第1章 开始', '在主D儿', '第二段']);
  assert.equal(a.next, 'https://fanqienovel.com/reader/7002');
  assert.equal(a.prev, 'https://fanqienovel.com/reader/7000');
  assert.equal(a.warn, null);
});

test('番茄：表里没有的私用区字符保持原样', () => {
  const s = 'a' + pua(0xe000) + 'b' + pua(0xe3f6) + 'c';
  const a = extractArticle(fanqiePage(s), 'https://fanqienovel.com/reader/7001');
  assert.ok(a.text.includes(s));
});

test('番茄：换了字体时给出提示', () => {
  const a = extractArticle(fanqiePage(pua(0xe3e9), 'ffffffffffffff0'), 'https://fanqienovel.com/reader/7001');
  assert.match(a.warn, /换了防抓取字体/);
});

test('其他网站不做番茄解码', () => {
  const s = pua(0xe3e9, 0xe3ea);
  const a = extractArticle(page({ body: paras(8) + `<p>${s}</p>` }), URL0);
  assert.ok(a.text.includes(s));
});
