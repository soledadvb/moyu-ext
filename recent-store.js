// 最近阅读的存储。内容脚本和弹窗共用。
// `recent` 只存索引（网址、标题、长度、进度），正文单独存在 `text:<网址>` 里。
// 这样滚动时保存进度只写几百字节，不用把 20 篇全文整个重写一遍。

(() => {
  const MAX = 20;
  const textKey = (url) => `text:${url}`;
  const store = () => chrome.storage.local;

  async function list() {
    const { recent = [] } = await store().get('recent');
    // 旧版本把正文直接放在索引里：拆出来
    if (recent.some((r) => typeof r.text === 'string')) {
      const texts = {};
      for (const r of recent) {
        if (typeof r.text !== 'string') continue;
        texts[textKey(r.url)] = r.text;
        r.len = r.text.length;
        delete r.text;
      }
      await store().set({ ...texts, recent });
    }
    return recent;
  }

  // 索引条目 → 带正文的文章；正文丢了就返回 null
  async function load(entry) {
    if (!entry) return null;
    const key = textKey(entry.url);
    const { [key]: text } = await store().get(key);
    return typeof text === 'string' ? { ...entry, text } : null;
  }

  // replace：顺着翻章时传上一章的网址，同一本书只占一条记录
  async function upsert(entry, { replace = null } = {}) {
    const all = (await list()).filter((r) => r.url !== entry.url && r.url !== replace);
    if (replace && replace !== entry.url) await store().remove(textKey(replace));
    all.unshift({
      url: entry.url,
      title: entry.title,
      len: entry.text.length,
      next: entry.next || null,
      warn: entry.warn || null,
      prev: entry.prev || null,
      toc: entry.toc || null,
      offset: entry.offset || 0,
      ts: Date.now(),
    });
    const keep = all.slice(0, MAX);
    const evicted = all.slice(MAX).map((r) => textKey(r.url));
    if (evicted.length) await store().remove(evicted);
    // 空间不够时从最旧的开始删，至少保住当前这篇
    for (;;) {
      try {
        await store().set({ [textKey(entry.url)]: entry.text, recent: keep });
        return;
      } catch (e) {
        if (keep.length <= 1) {
          console.warn('[摸鱼] 保存正文失败', e);
          return;
        }
        const dropped = keep.pop();
        await store().remove(textKey(dropped.url));
      }
    }
  }

  async function saveOffset(url, offset) {
    const recent = await list();
    const hit = recent.find((r) => r.url === url);
    if (!hit) return;
    hit.offset = offset;
    hit.ts = Date.now();
    await store().set({ recent });
  }

  async function remove(url) {
    const recent = (await list()).filter((r) => r.url !== url);
    await store().set({ recent });
    await store().remove(textKey(url));
  }

  // 阅读进度百分比
  function percent(entry) {
    const len = entry.len || 0;
    return len ? Math.min(100, Math.round(((entry.offset || 0) / len) * 100)) : 0;
  }

  globalThis.MoyuRecent = { MAX, list, load, upsert, saveOffset, remove, percent };
})();
