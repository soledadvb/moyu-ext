// 后台：处理快捷键、抓取网页、在 AI 页面按需注入内容脚本。

const CONTENT_FILES = ['lib/Readability.js', 'extract.js', 'recent-store.js', 'content.js'];

// ---------- 抓取网页并识别编码 ----------

function normalizeCharset(cs) {
  if (!cs) return null;
  cs = cs.trim().replace(/["']/g, '').toLowerCase();
  if (cs === 'gb2312' || cs === 'gbk' || cs === 'x-gbk') return 'gbk';
  return cs;
}

function sniffMetaCharset(buf) {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 8192));
  const m =
    head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i) ||
    head.match(/<meta[^>]+content\s*=\s*["'][^"']*charset=([\w-]+)/i);
  return m ? m[1] : null;
}

function decodeHtml(buf, contentType) {
  const fromHeader = (contentType || '').match(/charset=([^;]+)/i);
  let cs = normalizeCharset(fromHeader && fromHeader[1]) || normalizeCharset(sniffMetaCharset(buf));
  if (cs) {
    try {
      return new TextDecoder(cs).decode(buf);
    } catch (_) {
      /* 不认识的编码，往下走 */
    }
  }
  // 没声明编码：先严格按 UTF-8 解，失败就当 GB18030（覆盖 GBK/GB2312）。
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch (_) {
    return new TextDecoder('gb18030').decode(buf);
  }
}

async function fetchPage(url) {
  const res = await fetch(url, { credentials: 'include', redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  return { html: decodeHtml(buf, res.headers.get('content-type')), url: res.url || url };
}

// ---------- 从已打开的标签页拿 HTML ----------

async function grabTab(tabId) {
  const [r] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({ html: document.documentElement.outerHTML, url: location.href }),
  });
  if (!r || !r.result) throw new Error('无法读取该标签页');
  return r.result;
}

// ---------- 内容脚本 ----------

async function ensureInjected(tabId) {
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { type: 'ping' });
    if (pong && pong.ok) return;
  } catch (_) {
    /* 还没注入 */
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
}

async function sendToTab(tabId, msg) {
  await ensureInjected(tabId);
  return chrome.tabs.sendMessage(tabId, msg);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-moyu') return;
  const tab = await activeTab();
  if (!tab || !/^https?:|^file:/.test(tab.url || '')) return;
  try {
    await sendToTab(tab.id, { type: 'toggle' });
  } catch (e) {
    console.warn('[摸鱼] toggle 失败', e);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      // 内容脚本要下一章 / 上一章
      case 'fetch':
        return await fetchPage(msg.url);
      // 弹窗：读网址 / 读标签页 / 续读，结果送到目标 AI 页面
      case 'open-url': {
        const page = await fetchPage(msg.url);
        return await sendToTab(msg.targetTabId, { type: 'load-html', html: page.html, url: page.url });
      }
      case 'open-tab': {
        const page = await grabTab(msg.sourceTabId);
        return await sendToTab(msg.targetTabId, { type: 'load-html', html: page.html, url: page.url });
      }
      case 'open-recent':
        return await sendToTab(msg.targetTabId, { type: 'load-recent', url: msg.url });
      // 弹窗「当前阅读」里的操作：转给目标页面
      case 'tab-cmd':
        return await sendToTab(msg.targetTabId, msg.cmd);
      case 'version':
        return { version: chrome.runtime.getManifest().version };
      case 'diagnose':
        return await sendToTab(msg.targetTabId, { type: 'diagnose' });
      // 测试 / 调试用：直接显示一段文字
      case 'show-text':
        return await sendToTab(msg.targetTabId, msg.payload);
      default:
        return { error: 'unknown message' };
    }
  })().then(
    (r) => sendResponse(r || { ok: true }),
    (e) => sendResponse({ error: String((e && e.message) || e) }),
  );
  return true;
});
