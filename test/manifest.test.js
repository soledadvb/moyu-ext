// 扩展结构：manifest、各处引用的文件都要存在，避免漏改文件名导致扩展加载失败
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, read } from './helpers.js';

const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const manifest = JSON.parse(read('manifest.json'));

test('manifest 基本字段', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+(\.\d+){0,3}$/);
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('unlimitedStorage'));
});

test('manifest 引用的文件都存在', () => {
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ];
  for (const f of files) assert.ok(exists(f), `缺少 ${f}`);
});

test('后台注入的内容脚本都存在，且存储模块在 content.js 之前', () => {
  const m = read('background.js').match(/const CONTENT_FILES = (\[[^\]]*\])/);
  const files = vm.runInNewContext(m[1]);
  for (const f of files) assert.ok(exists(f), `缺少 ${f}`);
  assert.ok(files.indexOf('recent-store.js') < files.indexOf('content.js'));
  assert.ok(files.indexOf('extract.js') < files.indexOf('content.js'));
});

test('popup.html 引用的脚本和样式都存在', () => {
  const html = read('popup.html');
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length > 0);
  for (const f of refs) assert.ok(exists(f), `缺少 ${f}`);
  assert.ok(html.indexOf('recent-store.js') < html.indexOf('popup.js'));
});

test('所有脚本语法正确', () => {
  for (const f of fs.readdirSync(ROOT).filter((f) => f.endsWith('.js'))) {
    assert.doesNotThrow(() => new vm.Script(read(f), { filename: f }), f);
  }
});

test('扩展目录里没有以下划线开头的文件（Chrome 会拒绝加载）', () => {
  const bad = fs.readdirSync(ROOT).filter((f) => f.startsWith('_'));
  assert.deepEqual(bad, []);
});
