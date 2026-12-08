// 后台抓网页时的编码识别（background.js 的 decodeHtml）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackground } from './helpers.js';

const { decodeHtml, fetchPage } = loadBackground();

// 「第一章 你好世界」的 GBK 编码
const GBK_TEXT = '第一章 你好世界';
const GBK_BYTES = Buffer.from('b5dad2bbd5c220c4e3bac3cac0bde7', 'hex');
const html = (head, bodyBytes) =>
  Buffer.concat([Buffer.from(`<html><head>${head}</head><body>`), bodyBytes, Buffer.from('</body></html>')]);
const buf = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

test('响应头声明 UTF-8', () => {
  const out = decodeHtml(buf(Buffer.from('<p>你好</p>')), 'text/html; charset=UTF-8');
  assert.match(out, /你好/);
});

test('响应头声明 GBK', () => {
  assert.match(decodeHtml(buf(html('', GBK_BYTES)), 'text/html; charset=gbk'), new RegExp(GBK_TEXT));
});

test('响应头里的 gb2312 当作 GBK', () => {
  assert.match(decodeHtml(buf(html('', GBK_BYTES)), 'text/html; charset="GB2312"'), new RegExp(GBK_TEXT));
});

test('<meta charset> 声明 GBK', () => {
  assert.match(decodeHtml(buf(html('<meta charset="gbk">', GBK_BYTES)), 'text/html'), new RegExp(GBK_TEXT));
});

test('<meta http-equiv content> 声明 gb2312', () => {
  const head = '<meta http-equiv="Content-Type" content="text/html; charset=gb2312">';
  assert.match(decodeHtml(buf(html(head, GBK_BYTES)), ''), new RegExp(GBK_TEXT));
});

test('响应头优先于 <meta>', () => {
  const page = Buffer.concat([Buffer.from('<meta charset="gbk">'), Buffer.from('你好')]);
  assert.match(decodeHtml(buf(page), 'text/html; charset=utf-8'), /你好/);
});

test('没声明编码、内容是合法 UTF-8', () => {
  assert.match(decodeHtml(buf(Buffer.from('<p>你好世界</p>')), null), /你好世界/);
});

test('没声明编码、内容不是 UTF-8 时按 GB18030 解', () => {
  assert.match(decodeHtml(buf(html('', GBK_BYTES)), null), new RegExp(GBK_TEXT));
});

test('声明了不认识的编码时自动判断', () => {
  assert.match(decodeHtml(buf(html('', GBK_BYTES)), 'text/html; charset=no-such-charset'), new RegExp(GBK_TEXT));
});

test('fetchPage：返回解码后的 HTML 和跳转后的网址', async () => {
  const { fetchPage: fp } = loadBackground({
    fetch: async () => ({
      ok: true,
      url: 'https://example.com/final',
      headers: { get: () => 'text/html; charset=gbk' },
      arrayBuffer: async () => buf(html('', GBK_BYTES)),
    }),
  });
  const page = await fp('https://example.com/start');
  assert.equal(page.url, 'https://example.com/final');
  assert.match(page.html, new RegExp(GBK_TEXT));
});

test('fetchPage：HTTP 错误时抛出', async () => {
  const { fetchPage: fp } = loadBackground({ fetch: async () => ({ ok: false, status: 404 }) });
  await assert.rejects(fp('https://example.com/x'), /HTTP 404/);
});

assert.equal(typeof fetchPage, 'function');
