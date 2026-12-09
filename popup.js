// 弹窗：当前阅读（翻章、跳转、选章节）/ 输入网址 / 选标签页 / 续读 / 设置。

const $ = (s) => document.querySelector(s);
let targetTab = null;

function showMsg(text, ok = false) {
  const el = $('#msg');
  el.textContent = text;
  el.className = ok ? 'ok' : '';
  el.hidden = !text;
}

async function send(msg) {
  if (!targetTab) return showMsg('当前页面不能使用');
  showMsg('读取中…', true);
  let res;
  try {
    res = await chrome.runtime.sendMessage({ ...msg, targetTabId: targetTab.id });
  } catch (e) {
    res = { error: e.message };
  }
  if (!res || res.error) {
    showMsg(`失败：${(res && res.error) || '无响应'}`);
    return diagnose();
  }
  if (res.result && res.result !== 'shown') {
    const why = { 'no-input': '没找到输入框', 'no-article': '没有内容' }[res.result] || res.result;
    showMsg(`已读取，但没能显示：${why}`);
    return diagnose();
  }
  window.close(); // 关掉弹窗，焦点回到页面，键盘才能控制
}

// 「当前阅读」的操作都走后台转发，页面里还没有内容脚本时后台会先注入
async function tabCmd(cmd) {
  if (!targetTab) return { error: '当前页面不能使用' };
  try {
    return await chrome.runtime.sendMessage({ type: 'tab-cmd', targetTabId: targetTab.id, cmd });
  } catch (e) {
    return { error: e.message };
  }
}

async function nowCmd(cmd, busyText = '读取中…') {
  showMsg(busyText, true);
  const res = await tabCmd(cmd);
  if (!res || res.error) return showMsg(`失败：${(res && res.error) || '无响应'}`);
  if (res.result && res.result !== 'shown') {
    const why = { 'no-input': '没找到输入框', 'no-article': '没有内容', busy: '正在加载，稍等' }[res.result] || res.result;
    return showMsg(why);
  }
  window.close();
}

// 当前页面正在读的文章；页面还没打开过就显示最近读的那篇（不为此注入脚本）
async function renderNow() {
  let info = null;
  if (targetTab) {
    try {
      info = await chrome.tabs.sendMessage(targetTab.id, { type: 'now' });
    } catch (_) {
      /* 页面里还没有内容脚本 */
    }
  }
  if (!info || info.error) {
    const r = (await MoyuRecent.list())[0];
    info = r ? { current: false, active: false, title: r.title, url: r.url, percent: MoyuRecent.percent(r), next: r.next, prev: r.prev, toc: r.toc || true } : { none: true };
  }
  if (info.none) return;
  $('#now').hidden = false;
  $('#now-label').textContent = info.current ? '当前阅读' : '上次阅读';
  $('#now-title').textContent = info.title || info.url;
  $('#now-title').title = info.url;
  $('#seek').value = info.percent || 0;
  $('#now-pct').textContent = `${info.percent || 0}%`;
  $('#now-toggle').textContent = info.active ? '隐藏' : info.current ? '显示' : '继续读';
  $('#now-prev').disabled = !info.prev;
  $('#now-next').disabled = !info.next;
  $('#now-toc').disabled = !info.toc;
  if (!targetTab) for (const b of document.querySelectorAll('#now button, #seek')) b.disabled = true;
}

let tocList = [];
let tocIndex = -1;

function renderTocList() {
  const ul = $('#toc');
  ul.replaceChildren();
  const q = $('#toc-filter').value.trim();
  let shown = 0;
  let curEl = null;
  tocList.forEach((c, i) => {
    if (q && !c.title.includes(q)) return;
    const el = li(c.title, i === tocIndex ? '在读' : '', () => nowCmd({ type: 'goto', url: c.url }, `正在打开「${c.title}」…`));
    if (i === tocIndex) {
      el.classList.add('cur');
      curEl = el;
    }
    ul.append(el);
    shown++;
  });
  if (!shown) ul.append(empty(q ? '没有匹配的章节' : '目录是空的'));
  // 只滚目录列表本身，别把整个弹窗往下带
  if (curEl && !q) ul.scrollTop = curEl.offsetTop - (ul.clientHeight - curEl.offsetHeight) / 2;
}

async function openToc() {
  const box = $('#toc-box');
  if (!box.hidden) {
    box.hidden = true;
    return;
  }
  showMsg('正在读取目录…', true);
  const res = await tabCmd({ type: 'toc' });
  if (!res || res.error) return showMsg((res && res.error) || '目录读取失败');
  showMsg('');
  tocList = res.list;
  tocIndex = res.index;
  box.hidden = false;
  $('#now-toc').textContent = `收起目录（共 ${tocList.length} 章）`;
  renderTocList();
  $('#toc-filter').focus();
}

async function diagnose() {
  const out = $('#diag');
  out.hidden = false;
  if (!targetTab) {
    out.value = '当前标签页不是网页';
    return;
  }
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type: 'diagnose', targetTabId: targetTab.id });
  } catch (e) {
    res = { error: e.message };
  }
  const info = { tabUrl: targetTab.url.split('?')[0], ...res };
  out.value = JSON.stringify(info, null, 1);
  $('#copy-diag').hidden = false;
}

function li(title, meta, onClick, onDelete) {
  const el = document.createElement('li');
  const t = document.createElement('span');
  t.className = 'title';
  t.textContent = title;
  t.title = title;
  el.append(t);
  if (meta) {
    const m = document.createElement('span');
    m.className = 'meta';
    m.textContent = meta;
    el.append(m);
  }
  if (onDelete) {
    const d = document.createElement('button');
    d.className = 'del';
    d.textContent = '×';
    d.title = '删除';
    d.addEventListener('click', (e) => {
      e.stopPropagation();
      onDelete();
    });
    el.append(d);
  }
  el.addEventListener('click', onClick);
  return el;
}

function empty(text) {
  const el = document.createElement('li');
  el.className = 'empty';
  el.textContent = text;
  return el;
}

async function renderTabs() {
  const ul = $('#tabs');
  ul.replaceChildren();
  const tabs = await chrome.tabs.query({});
  const list = tabs.filter((t) => t.id !== (targetTab && targetTab.id) && /^https?:|^file:/.test(t.url || ''));
  if (!list.length) return ul.append(empty('没有其他网页标签'));
  for (const t of list) {
    let host = '';
    try {
      host = new URL(t.url).hostname.replace(/^www\./, '');
    } catch (_) {}
    ul.append(li(t.title || t.url, host, () => send({ type: 'open-tab', sourceTabId: t.id })));
  }
}

async function renderRecent() {
  const ul = $('#recent');
  ul.replaceChildren();
  const recent = await MoyuRecent.list();
  if (!recent.length) return ul.append(empty('还没有读过'));
  for (const r of recent) {
    ul.append(
      li(r.title || r.url, `${MoyuRecent.percent(r)}%`, () => send({ type: 'open-recent', url: r.url }), async () => {
        await MoyuRecent.remove(r.url);
        renderRecent();
      }),
    );
  }
}

// 本地加载的插件：弹窗每次都从磁盘读新代码，后台脚本却要手动重新加载才会更新。
// 两边版本不一致时提示一键重新加载。
async function checkStale() {
  let diskVersion = null;
  try {
    diskVersion = (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version;
  } catch (_) {}
  let bgVersion = null;
  try {
    bgVersion = (await chrome.runtime.sendMessage({ type: 'version' })).version || null;
  } catch (_) {}
  const stale = !bgVersion || (diskVersion && diskVersion !== bgVersion);
  $('#stale').hidden = !stale;
  return stale;
}

async function init() {
  $('#reload').addEventListener('click', () => chrome.runtime.reload());
  checkStale();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  targetTab = tab && /^https?:|^file:/.test(tab.url || '') ? tab : null;
  if (!targetTab) showMsg('请在 AI 对话页面上打开本弹窗');

  $('#url-form').addEventListener('submit', (e) => {
    e.preventDefault();
    let url = $('#url').value.trim();
    if (!/^[a-z]+:/i.test(url)) url = `https://${url}`;
    send({ type: 'open-url', url });
  });

  const { settings = {} } = await chrome.storage.local.get('settings');
  $('#lines').value = settings.lines || 6;
  $('#lines').addEventListener('change', async (e) => {
    const lines = Math.min(20, Math.max(1, parseInt(e.target.value, 10) || 6));
    e.target.value = lines;
    const { settings: s = {} } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s, lines } });
  });

  $('#block').value = settings.block || '';
  if (settings.block) $('#block-box').open = true;
  $('#block').addEventListener('input', () => ($('#block-msg').textContent = '未保存'));
  $('#save-block').addEventListener('click', async () => {
    const block = $('#block').value;
    const { settings: s = {} } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s, block } });
    const n = block.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).length;
    $('#block-msg').textContent = `已保存 ${n} 条`;
  });

  $('#run-diag').addEventListener('click', diagnose);
  $('#copy-diag').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('#diag').value);
    $('#copy-diag').textContent = '已复制';
  });

  $('#now-toggle').addEventListener('click', () => nowCmd({ type: 'toggle' }));
  $('#now-prev').addEventListener('click', () => nowCmd({ type: 'chapter', which: 'prev' }, '正在打开上一章…'));
  $('#now-next').addEventListener('click', () => nowCmd({ type: 'chapter', which: 'next' }, '正在打开下一章…'));
  $('#seek').addEventListener('input', (e) => ($('#now-pct').textContent = `${e.target.value}%`));
  $('#seek').addEventListener('change', (e) => nowCmd({ type: 'seek', percent: Number(e.target.value) }));
  $('#now-toc').addEventListener('click', openToc);
  $('#toc-filter').addEventListener('input', renderTocList);

  renderNow();
  renderTabs();
  renderRecent();
  $('#url').focus();
}

init();
