// 屏蔽规则（extract.js 的 filterText）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadExtract } from './helpers.js';

const { filterText } = loadExtract();
const TEXT = ['第一章 出发', '他走出了门。', '请记住本站域名 www.xx.com', '天很蓝。（本章完）', '最新章节请访问本站'].join('\n');

test('没有规则时原样返回', () => {
  assert.deepEqual({ ...filterText(TEXT, '') }, { text: TEXT, removed: 0 });
  assert.deepEqual({ ...filterText(TEXT, '\n  \n# 只有注释') }, { text: TEXT, removed: 0 });
});

test('普通文字：删掉整行', () => {
  const r = filterText(TEXT, '本站');
  assert.equal(r.text, '第一章 出发\n他走出了门。\n天很蓝。（本章完）');
  assert.equal(r.removed, 2);
});

test('多条规则、首尾空格忽略、# 注释不生效', () => {
  const r = filterText(TEXT, '  请记住 \n# 他走出\n最新章节');
  assert.equal(r.text, '第一章 出发\n他走出了门。\n天很蓝。（本章完）');
});

test('/正则/：只删匹配部分', () => {
  const r = filterText(TEXT, '/（本章完）/');
  assert.ok(r.text.split('\n').includes('天很蓝。'));
  assert.equal(r.removed, 0);
});

test('/正则/：删完变空行就整行删掉', () => {
  const r = filterText('正文\n(本章完)\n下一段', String.raw`/\(本章完\)/`);
  assert.equal(r.text, '正文\n下一段');
  assert.equal(r.removed, 1);
});

test('/正则/ 支持标志，且总是全局替换', () => {
  assert.equal(filterText('AdAD正文ad', '/ad/i').text, '正文');
});

test('写错的正则当普通文字', () => {
  const r = filterText('a/(/b\n正文', '/(/');
  assert.equal(r.text, '正文');
});

test('正则删除后多余空格合并', () => {
  assert.equal(filterText('他说 [广告] 你好', String.raw`/\[广告\]/`).text, '他说 你好');
});

test('Windows 换行的规则也能识别', () => {
  assert.equal(filterText(TEXT, '请记住\r\n最新章节').removed, 2);
});

test('文字为空时不出错', () => {
  assert.deepEqual({ ...filterText('', '本站') }, { text: '', removed: 0 });
});
