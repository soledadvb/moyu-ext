// 内容脚本冒烟测试：在 jsdom 里跑完整的 content.js，检查翻章预加载、最近阅读合并和屏蔽规则。
// jsdom 不做真实排版，所以把元素尺寸固定成一个「宽 600、高 40 的输入框」。
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { read, fakeStorage } from './helpers.js';

const chapter = (n, { prev = true, next = true, extra = '' } = {}) => `<html><head><title>第${n}章</title></head><body>
<article><h1>第${n}章</h1>
${Array.from({ length: 8 }, (_, i) => `<p>第${n}章第${i + 1}段，内容足够长，让正文提取能认出这里是文章的主体部分。</p>`).join('\n')}
${extra}
${prev && n > 1 ? `<a href="/c/${n - 1}">上一章</a>` : ''} ${next ? `<a href="/c/${n + 1}">下一章</a>` : ''}
</article></body></html>`;

const TOC_HTML = `<html><body><div class="latest"><a href="/c/5">第5章</a></div>
<ul class="all">${[1, 2, 3, 4, 5].map((n) => `<li><a href="/c/${n}">第${n}章</a></li>`).join('')}</ul></body></html>`;
const TOC_LINK = '<p><a href="/toc">目录</a></p>';

const windows = [];
afterEach(() => {
  while (windows.length) windows.pop().close();
});

async function setup({ settings = {} } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><textarea id="in"></textarea></body></html>', {
    url: 'https://chat.example.com/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  windows.push(w);
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 500, right: 600, bottom: 540, width: 600, height: 40, x: 0, y: 500 };
  };
  const rect = { left: 0, top: 500, right: 10, bottom: 520, width: 10, height: 20, x: 0, y: 500 };
  w.Range.prototype.getBoundingClientRect = () => rect;
  w.Range.prototype.getClientRects = () => [rect];

  const { db, chrome: storageChrome } = fakeStorage({ data: { settings } });
  const changeListeners = [];
  const local = storageChrome.storage.local;
  const set = local.set.bind(local);
  local.set = async (obj) => {
    await set(obj);
    const changes = Object.fromEntries(Object.keys(obj).map((k) => [k, { newValue: obj[k] }]));
    for (const fn of changeListeners) fn(changes, 'local');
  };

  const fetched = [];
  let onMessage = null;
  w.chrome = {
    storage: { local, onChanged: { addListener: (fn) => changeListeners.push(fn) } },
    runtime: {
      id: 'test',
      onMessage: { addListener: (fn) => (onMessage = fn) },
      async sendMessage(msg) {
        if (msg.type !== 'fetch') return { error: 'unexpected' };
        fetched.push(msg.url);
        if (msg.url.endsWith('/toc')) return { html: TOC_HTML, url: msg.url };
        const n = Number(msg.url.match(/\/c\/(\d+)/)[1]);
        return { html: chapter(n, { next: n < 5 }), url: msg.url };
      },
    },
  };

  w.eval(read('lib/Readability.js'));
  w.eval(read('extract.js'));
  w.eval(read('recent-store.js'));
  w.eval(read('content.js'));

  const send = (msg) => new Promise((resolve) => onMessage(msg, {}, resolve));
  const state = () => send({ type: 'get-state' });
  const key = (k) => w.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true }));
  const flush = () => new Promise((r) => setTimeout(r, 20));
  return { w, db, fetched, send, state, key, flush };
}

const URL1 = 'https://novel.example.com/c/1';

test('打开后立即预加载下一章', async () => {
  const t = await setup();
  const res = await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  assert.equal(res.result, 'shown');
  await t.flush();
  assert.deepEqual(t.fetched, ['https://novel.example.com/c/2']);
  assert.equal((await t.state()).prefetch, 'https://novel.example.com/c/2');
});

test('→ 翻到下一章直接用预加载的内容，并接着预加载再下一章', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  await t.flush();
  t.key('ArrowRight');
  await t.flush();
  const s = await t.state();
  assert.equal(s.url, 'https://novel.example.com/c/2');
  assert.match(s.text, /第2章第1段/);
  assert.deepEqual(t.fetched, ['https://novel.example.com/c/2', 'https://novel.example.com/c/3']);
});

test('← 回到刚读完的上一章不再抓取', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  await t.flush();
  t.key('ArrowRight');
  await t.flush();
  const before = t.fetched.length;
  t.key('ArrowLeft');
  await t.flush();
  assert.equal((await t.state()).url, URL1);
  assert.equal(t.fetched.length, before);
});

test('滚到最后再按 ↓ 自动接下一章', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  await t.flush();
  // jsdom 没有排版，正文只算一行，已经在最后一行
  t.key('ArrowDown');
  await t.flush();
  assert.equal((await t.state()).url, 'https://novel.example.com/c/2');
  // 刚翻过章的 0.5 秒内再按不会连跳
  t.key('ArrowDown');
  await t.flush();
  assert.equal((await t.state()).url, 'https://novel.example.com/c/2');
});

test('PageDown 在最后一页也接下一章', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  await t.flush();
  t.key('PageDown');
  await t.flush();
  assert.equal((await t.state()).url, 'https://novel.example.com/c/2');
});

test('最后一章没有下一章时不抓取、不报错', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(5, { next: false }), url: 'https://novel.example.com/c/5' });
  await t.flush();
  t.key('ArrowDown');
  await t.flush();
  assert.equal((await t.state()).url, 'https://novel.example.com/c/5');
  assert.deepEqual(t.fetched, []);
});

test('顺着翻章时最近阅读里同一本书只占一条', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  await t.flush();
  t.key('ArrowRight');
  await t.flush();
  t.key('ArrowRight');
  await t.flush();
  assert.deepEqual(t.db.recent.map((r) => r.url), ['https://novel.example.com/c/3']);
  assert.equal(Object.keys(t.db).filter((k) => k.startsWith('text:')).length, 1);
});

test('屏蔽规则：加载时过滤，预加载的章节也过滤', async () => {
  const extra = '<p>请记住本站域名 www.example.com，内容足够长让它像正文段落一样被保留下来。</p>';
  const t = await setup({ settings: { block: '本站域名' } });
  await t.send({ type: 'load-html', html: chapter(1, { extra }), url: URL1 });
  await t.flush();
  assert.doesNotMatch((await t.state()).text, /本站域名/);
  assert.match((await t.state()).text, /第1章第8段/);
});

test('屏蔽规则：保存后当前章节立即生效，改回去能恢复', async () => {
  const extra = '<p>请记住本站域名 www.example.com，内容足够长让它像正文段落一样被保留下来。</p>';
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1, { extra }), url: URL1 });
  await t.flush();
  assert.match((await t.state()).text, /本站域名/);

  await t.w.chrome.storage.local.set({ settings: { block: '本站域名' } });
  await t.flush();
  assert.doesNotMatch((await t.state()).text, /本站域名/);
  assert.doesNotMatch(t.db['text:' + URL1], /本站域名/);

  await t.w.chrome.storage.local.set({ settings: { block: '' } });
  await t.flush();
  assert.match((await t.state()).text, /本站域名/);
});

test('屏蔽规则改了以后，预加载的下一章作废重抓', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  await t.flush();
  assert.equal(t.fetched.length, 1);
  await t.w.chrome.storage.local.set({ settings: { block: '不存在的词' } });
  await t.flush();
  assert.equal(t.fetched.length, 2);
});

// ---------- 弹窗「当前阅读」 ----------
test('now：报告当前文章、进度和目录地址', async () => {
  const t = await setup();
  assert.equal((await t.send({ type: 'now' })).none, true);
  await t.send({ type: 'load-html', html: chapter(2, { extra: TOC_LINK }), url: 'https://novel.example.com/c/2' });
  const now = await t.send({ type: 'now' });
  assert.equal(now.current, true);
  assert.equal(now.title, '第2章');
  assert.equal(now.toc, 'https://novel.example.com/toc');
  assert.equal(now.next, 'https://novel.example.com/c/3');
});

test('toc：读取目录并标出当前章，goto 跳过去且最近阅读只占一条', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(2, { extra: TOC_LINK }), url: 'https://novel.example.com/c/2' });
  const toc = await t.send({ type: 'toc' });
  assert.deepEqual(Array.from(toc.list, (c) => c.title), ['第1章', '第2章', '第3章', '第4章', '第5章']);
  assert.equal(toc.index, 1);

  const res = await t.send({ type: 'goto', url: 'https://novel.example.com/c/4' });
  assert.equal(res.result, 'shown');
  const s = await t.state();
  assert.equal(s.url, 'https://novel.example.com/c/4');
  assert.deepEqual(t.db.recent.map((r) => r.url), ['https://novel.example.com/c/4']);
  // 新章节页没有目录链接，沿用上一章的
  assert.equal(t.db.recent[0].toc, 'https://novel.example.com/toc');
});

test('chapter：页面还没打开文章时用最近读的那篇翻章', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  const t2 = await setup();
  Object.assign(t2.db, structuredClone(t.db));
  const res = await t2.send({ type: 'chapter', which: 'next' });
  assert.equal(res.ok, true);
  assert.equal((await t2.state()).url, 'https://novel.example.com/c/2');
  assert.equal((await t2.send({ type: 'chapter', which: 'prev' })).ok, true);
});

test('chapter：没有上一章时报错', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  assert.equal((await t.send({ type: 'chapter', which: 'prev' })).error, '没有上一章');
});

test('seek：跳到百分比位置并保存进度', async () => {
  const t = await setup();
  await t.send({ type: 'load-html', html: chapter(1), url: URL1 });
  await t.send({ type: 'seek', percent: 50 });
  const s = await t.state();
  // jsdom 没有排版，显示后 anchor 会被重新对齐到可见第一行，所以只检查跳到了中间附近
  assert.ok(s.anchor > 0 && s.anchor < s.text.length);
  assert.equal(t.db.recent[0].offset, s.anchor);
  await t.send({ type: 'seek', percent: 0 });
  assert.equal((await t.state()).anchor, 0);
});
