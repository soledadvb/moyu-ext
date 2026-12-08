// 测试辅助：把扩展的脚本加载到隔离环境里，并提供假的 chrome.storage。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 假的 chrome.storage.local。quota 是 JSON 序列化后的字符数上限，超出就抛错，模拟存储满。
export function fakeStorage({ quota = Infinity, data = {} } = {}) {
  const db = structuredClone(data);
  const size = (o) => JSON.stringify(o).length;
  const local = {
    async get(key) {
      if (key == null) return structuredClone(db);
      const keys = typeof key === 'string' ? [key] : Array.isArray(key) ? key : Object.keys(key);
      const out = {};
      for (const k of keys) if (k in db) out[k] = structuredClone(db[k]);
      return out;
    },
    async set(obj) {
      const next = { ...db, ...structuredClone(obj) };
      if (size(next) > quota) throw new Error('QUOTA_BYTES quota exceeded');
      Object.assign(db, structuredClone(obj));
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete db[k];
    },
  };
  return { db, chrome: { storage: { local } } };
}

// 正文提取：在 jsdom 窗口里跑 Readability.js + extract.js
export function loadExtract() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only' });
  dom.window.eval(read('lib/Readability.js'));
  dom.window.eval(read('extract.js'));
  return dom.window.MoyuExtract;
}

// 最近阅读存储：在带假 chrome 的上下文里跑 recent-store.js
export function loadRecentStore(chrome) {
  const ctx = vm.createContext({ chrome, console: { warn() {} }, Date, structuredClone });
  vm.runInContext(read('recent-store.js'), ctx, { filename: 'recent-store.js' });
  return ctx.MoyuRecent;
}

// 后台脚本：顶层函数会成为上下文的属性，这样能直接测 decodeHtml 等
export function loadBackground(extra = {}) {
  const noop = { addListener() {} };
  const chrome = {
    commands: { onCommand: noop },
    runtime: { onMessage: noop, getManifest: () => ({ version: 'test' }) },
    tabs: {},
    scripting: {},
  };
  const ctx = vm.createContext({ chrome, TextDecoder, URL, console, ...extra });
  vm.runInContext(read('background.js'), ctx, { filename: 'background.js' });
  return ctx;
}
