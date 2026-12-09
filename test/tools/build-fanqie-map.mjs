#!/usr/bin/env node
// 生成番茄小说防抓取字体的对照表（extract.js 里的 FANQIE_FONT_ID / FANQIE_BASE / FANQIE_MAP）。
//
// 番茄正文把常用字换成私用区编码（如 U+E3E8–U+E55B），再用自带字体画成正常的字。
// 这个字体是思源黑体 Normal 的子集，字形和 Noto Sans SC DemiLight 基本一致，
// 所以把两边的字形都画成灰度图，逐个比像素，最像的就是原字。
//
// 用法（在 test 目录下先 npm install，再进 test/tools）：
//   node build-fanqie-map.mjs                  用 extract.js 里现在的字体 ID 重新生成，并和现有表对比
//   node build-fanqie-map.mjs <章节页网址>      从番茄章节页里找出当前字体
//   node build-fanqie-map.mjs <字体ID或.woff2网址>
//   加 --write 把结果写回 extract.js
//
// 下载的字体缓存在 .cache/ 里。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';
import { createCanvas, Path2D } from '@napi-rs/canvas';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(HERE, '.cache');
const EXTRACT_JS = path.resolve(HERE, '../../extract.js');
const FONT_URL = (id) => `https://lf6-awef.bytetos.com/obj/awesome-font/c/${id}.woff2`;
const NOTO_URL = 'https://github.com/notofonts/noto-cjk/raw/main/Sans/SubsetOTF/SC/NotoSansSC-DemiLight.otf';

const COARSE = 16; // 粗筛分辨率
const FINE = 64; // 精比分辨率
const TOP_K = 24; // 粗筛后留下的候选数
// 两个条件都满足才采用，否则写 \u0000（扩展里会保留原字符不替换）
const MAX_DIFF = 0.25; // 精比差异（占字形墨量的比例）上限
const MIN_RATIO = 1.5; // 第二像的字差异至少是最像的几倍

// ---------- 参数 ----------
const args = process.argv.slice(2);
const write = args.includes('--write');
const verbose = args.includes('--verbose');
const input = args.find((a) => !a.startsWith('--'));

// ---------- 下载 ----------
async function download(url, file) {
  const dest = path.join(CACHE, file);
  if (fs.existsSync(dest)) return dest;
  fs.mkdirSync(CACHE, { recursive: true });
  console.error(`下载 ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}: ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

function readExtractJs() {
  const src = fs.readFileSync(EXTRACT_JS, 'utf8');
  const id = src.match(/const FANQIE_FONT_ID = '([^']+)'/);
  const base = src.match(/const FANQIE_BASE = (0x[0-9a-f]+)/i);
  const map = src.match(/const FANQIE_MAP = ("(?:[^"\\]|\\.)*")/);
  return {
    src,
    id: id && id[1],
    base: base && parseInt(base[1], 16),
    map: map && JSON.parse(map[1]),
  };
}

// 返回 { id, url }
async function resolveFont(arg) {
  if (!arg) {
    const { id } = readExtractJs();
    if (!id) throw new Error('extract.js 里没找到 FANQIE_FONT_ID，请手动给出字体');
    return { id, url: FONT_URL(id) };
  }
  if (/^[0-9a-f]{8,}$/i.test(arg)) return { id: arg, url: FONT_URL(arg) };
  if (/\.woff2?(\?|$)/i.test(arg)) {
    const m = arg.match(/([0-9a-f]{8,})\.woff2?/i);
    return { id: m ? m[1] : path.basename(arg).replace(/\..*/, ''), url: arg };
  }
  // 当作章节页
  console.error(`读取章节页 ${arg}`);
  const res = await fetch(arg, { headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`章节页 HTTP ${res.status}`);
  const html = await res.text();
  const url = html.match(/https?:\/\/[^"'()\s]*awesome-font[^"'()\s]*?\.woff2/i);
  if (url) {
    const m = url[0].match(/([0-9a-f]{8,})\.woff2/i);
    return { id: m ? m[1] : 'unknown', url: url[0] };
  }
  const id = html.match(/awesome-font[^"']*?([0-9a-f]{15})/i);
  if (id) return { id: id[1], url: FONT_URL(id[1]) };
  throw new Error('章节页里没找到 awesome-font 字体，可能页面结构变了或需要登录');
}

// ---------- 画字形 ----------
// 按整个字身（em 方框）画，不按字形外框缩放：这样大小写、全角半角的位置差别都保留。
function makeRenderer(size, font) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const upm = font.unitsPerEm;
  const ascent = font.ascent;
  const descent = font.descent; // 负数
  const scale = size / Math.max(upm, ascent - descent);
  return (glyph) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.setTransform(scale, 0, 0, -scale, 0, ascent * scale);
    ctx.fillStyle = '#000';
    ctx.fill(new Path2D(glyph.path.toSVG()));
    const { data } = ctx.getImageData(0, 0, size, size);
    const out = new Uint8Array(size * size);
    for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3];
    return out;
  };
}

function diff(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s;
}

function ink(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
}

// 同一个字形可能对应多个编码（兼容汉字、全角字母等），优先选最常用的
function preference(cp) {
  if (cp >= 0x4e00 && cp <= 0x9fff) return 0; // 基本汉字
  if (cp < 0x80) return 0; // ASCII
  if (cp >= 0x3400 && cp <= 0x4dbf) return 2; // 扩展 A
  if (cp >= 0xf900 && cp <= 0xfaff) return 3; // 兼容汉字
  if (cp >= 0x2f00 && cp <= 0x2fdf) return 3; // 康熙部首
  if (cp >= 0x2e80 && cp <= 0x2eff) return 3; // 部首补充
  return 1;
}

// ---------- 主流程 ----------
const font = await resolveFont(input);
console.error(`字体 ID：${font.id}`);
const fq = fontkit.openSync(await download(font.url, `${font.id}.woff2`));
const noto = fontkit.openSync(await download(NOTO_URL, 'NotoSansSC-DemiLight.otf'));

const targets = fq.characterSet.filter((cp) => cp >= 0xe000 && cp <= 0xf8ff).sort((a, b) => a - b);
if (!targets.length) throw new Error('字体里没有私用区字符');
const base = targets[0];
const end = targets[targets.length - 1];
console.error(`私用区 U+${base.toString(16).toUpperCase()}–U+${end.toString(16).toUpperCase()}，共 ${targets.length} 个字`);

// 候选：Noto 里所有非私用区、非控制字符
const candidates = noto.characterSet.filter((cp) => cp > 0x20 && !(cp >= 0xe000 && cp <= 0xf8ff) && !(cp >= 0x7f && cp < 0xa0));
console.error(`候选字 ${candidates.length} 个，粗筛中…`);

const coarseNoto = makeRenderer(COARSE, noto);
const coarseFq = makeRenderer(COARSE, fq);
const fineNoto = makeRenderer(FINE, noto);
const fineFq = makeRenderer(FINE, fq);

const cand = candidates.map((cp) => {
  const g = noto.glyphForCodePoint(cp);
  return { cp, adv: g.advanceWidth, img: coarseNoto(g), glyph: g };
});

const map = new Array(end - base + 1).fill('\u0000');
const unsure = [];
const stats = [];
let done = 0;
for (const cp of targets) {
  const g = fq.glyphForCodePoint(cp);
  const img = coarseFq(g);
  const fineImg = fineFq(g);
  const fineInk = Math.max(1, ink(fineImg));

  // 粗筛：步进宽度要接近，再比 16×16 灰度图
  const top = [];
  for (const c of cand) {
    if (Math.abs(c.adv - g.advanceWidth) > 30) continue;
    const d = diff(img, c.img);
    if (top.length < TOP_K || d < top[top.length - 1].d) {
      top.push({ c, d });
      top.sort((x, y) => x.d - y.d);
      if (top.length > TOP_K) top.pop();
    }
  }

  // 精比：64×64，差异按字形墨量归一化
  const scored = top
    .map(({ c }) => {
      c.fine ||= fineNoto(c.glyph);
      return { cp: c.cp, d: diff(fineImg, c.fine) / fineInk };
    })
    .sort((x, y) => x.d - y.d || preference(x.cp) - preference(y.cp) || x.cp - y.cp);

  // 差异几乎一样的视为同一字形，按常用程度挑
  const best = scored.length ? scored[0] : null;
  if (best) {
    const ties = scored.filter((s) => s.d - best.d < 0.002);
    ties.sort((x, y) => preference(x.cp) - preference(y.cp) || x.cp - y.cp);
    const pick = ties[0];
    const second = scored.find((s) => s.d - best.d >= 0.002);
    const ratio = second ? second.d / Math.max(pick.d, 1e-6) : Infinity;
    stats.push({ cp, pick, second, ratio });
    if (pick.d <= MAX_DIFF && ratio >= MIN_RATIO) map[cp - base] = String.fromCodePoint(pick.cp);
    else unsure.push({ cp, best: pick });
  } else {
    unsure.push({ cp, best: null });
  }
  if (++done % 50 === 0) console.error(`  ${done}/${targets.length}`);
}

const hex = (cp) => `U+${cp.toString(16).toUpperCase()}`;
if (verbose) {
  const line = (s) =>
    `${hex(s.cp)} 「${String.fromCodePoint(s.pick.cp)}」${(s.pick.d * 100).toFixed(1)}%` +
    (s.second ? `，第二「${String.fromCodePoint(s.second.cp)}」${(s.second.d * 100).toFixed(1)}%，倍数 ${s.ratio.toFixed(2)}` : '');
  console.error('差异最大的 10 个：');
  for (const s of [...stats].sort((a, b) => b.pick.d - a.pick.d).slice(0, 10)) console.error(`  ${line(s)}`);
  console.error('和第二名最接近的 10 个：');
  for (const s of [...stats].sort((a, b) => a.ratio - b.ratio).slice(0, 10)) console.error(`  ${line(s)}`);
}
for (const u of unsure) {
  const b = u.best ? `最像「${String.fromCodePoint(u.best.cp)}」，差异 ${(u.best.d * 100).toFixed(1)}%` : '没有候选';
  console.error(`没把握：${hex(u.cp)}（${b}），写成 \\u0000`);
}

const mapStr = map.join('');
const mapLiteral = JSON.stringify(mapStr);

// 和 extract.js 里现有的表对比
const cur = readExtractJs();
if (cur.id === font.id && cur.base === base && cur.map) {
  const changes = [];
  for (let i = 0; i < Math.max(cur.map.length, map.length); i++) {
    if (cur.map[i] !== map[i]) changes.push(`${hex(base + i)}: 现有「${cur.map[i] ?? ''}」→ 新「${map[i] ?? ''}」`);
  }
  console.error(changes.length ? `与现有表有 ${changes.length} 处不同：\n  ${changes.join('\n  ')}` : '与 extract.js 现有表完全一致');
}

if (write) {
  const src = cur.src
    .replace(/const FANQIE_FONT_ID = '[^']*';/, `const FANQIE_FONT_ID = '${font.id}';`)
    .replace(/const FANQIE_BASE = 0x[0-9a-f]+;/i, `const FANQIE_BASE = 0x${base.toString(16)};`)
    .replace(/const FANQIE_MAP = "(?:[^"\\]|\\.)*";/, () => `const FANQIE_MAP = ${mapLiteral};`);
  fs.writeFileSync(EXTRACT_JS, src);
  console.error(`已写回 ${EXTRACT_JS}`);
} else {
  console.log(`const FANQIE_FONT_ID = '${font.id}';`);
  console.log(`const FANQIE_BASE = 0x${base.toString(16)};`);
  console.log(`const FANQIE_MAP = ${mapLiteral};`);
}
