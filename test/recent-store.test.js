// 最近阅读存储（recent-store.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, loadRecentStore } from './helpers.js';

const art = (i, text = `正文${i}`) => ({ url: `https://a.com/${i}`, title: `标题${i}`, text });

test('保存后能读回正文和进度，索引里不含正文', async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  await R.upsert({ ...art(1, '一二三四五'), offset: 2, next: 'https://a.com/2' });
  assert.equal(db.recent.length, 1);
  assert.equal(db.recent[0].text, undefined);
  assert.equal(db.recent[0].len, 5);
  assert.equal(db['text:https://a.com/1'], '一二三四五');
  const loaded = await R.load((await R.list())[0]);
  assert.equal(loaded.text, '一二三四五');
  assert.equal(loaded.offset, 2);
  assert.equal(loaded.next, 'https://a.com/2');
});

test('同一网址再存会移到最前，不重复', async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  await R.upsert(art(1));
  await R.upsert(art(2));
  await R.upsert(art(1));
  assert.deepEqual(db.recent.map((r) => r.url), ['https://a.com/1', 'https://a.com/2']);
});

test(`超过上限时删掉最旧的，正文也一起删`, async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  for (let i = 0; i < R.MAX + 3; i++) await R.upsert(art(i));
  assert.equal(db.recent.length, R.MAX);
  assert.equal(db.recent[0].url, `https://a.com/${R.MAX + 2}`);
  const textKeys = Object.keys(db).filter((k) => k.startsWith('text:'));
  assert.equal(textKeys.length, R.MAX);
  assert.equal(db['text:https://a.com/0'], undefined);
});

test('存储满时从最旧的删起，保住当前这篇', async () => {
  const { db, chrome } = fakeStorage({ quota: 3000 });
  const R = loadRecentStore(chrome);
  for (let i = 0; i < 5; i++) await R.upsert(art(i, 'x'.repeat(300)));
  await R.upsert(art('big', 'y'.repeat(2000)));
  assert.equal(db.recent[0].url, 'https://a.com/big');
  assert.equal(db['text:https://a.com/big'].length, 2000);
  assert.ok(db.recent.length < 6);
  // 索引和正文要对得上：留下的条目都有正文，没有孤立的正文
  const textKeys = Object.keys(db).filter((k) => k.startsWith('text:')).sort();
  assert.deepEqual(textKeys, db.recent.map((r) => `text:${r.url}`).sort());
});

test('单篇就超出容量时不抛错', async () => {
  const { chrome } = fakeStorage({ quota: 100 });
  const R = loadRecentStore(chrome);
  await R.upsert(art(1, 'z'.repeat(500)));
});

test('saveOffset 只改进度', async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  await R.upsert(art(1));
  await R.saveOffset('https://a.com/1', 42);
  await R.saveOffset('https://a.com/不存在', 7);
  assert.equal(db.recent.length, 1);
  assert.equal(db.recent[0].offset, 42);
});

test('remove 同时删索引和正文', async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  await R.upsert(art(1));
  await R.upsert(art(2));
  await R.remove('https://a.com/1');
  assert.deepEqual(db.recent.map((r) => r.url), ['https://a.com/2']);
  assert.equal(db['text:https://a.com/1'], undefined);
});

test('正文丢失时 load 返回 null', async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  await R.upsert(art(1));
  delete db['text:https://a.com/1'];
  assert.equal(await R.load((await R.list())[0]), null);
  assert.equal(await R.load(undefined), null);
});

test('旧版数据（正文在索引里）自动迁移', async () => {
  const { db, chrome } = fakeStorage({
    data: { recent: [{ url: 'https://a.com/old', title: '旧', text: '旧正文内容', offset: 3 }] },
  });
  const R = loadRecentStore(chrome);
  const list = await R.list();
  assert.equal(list[0].text, undefined);
  assert.equal(list[0].len, 5);
  assert.equal(db.recent[0].text, undefined);
  assert.equal(db['text:https://a.com/old'], '旧正文内容');
  assert.equal((await R.load(list[0])).offset, 3);
});

test('percent', () => {
  const R = loadRecentStore(fakeStorage().chrome);
  assert.equal(R.percent({ len: 200, offset: 50 }), 25);
  assert.equal(R.percent({ len: 0, offset: 50 }), 0);
  assert.equal(R.percent({ len: 10, offset: 99 }), 100);
  assert.equal(R.percent({}), 0);
});

test('翻章时传 replace：同一本书只占一条，上一章正文删掉', async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  await R.upsert(art('其他书'));
  await R.upsert(art('第1章'));
  await R.upsert(art('第2章'), { replace: 'https://a.com/第1章' });
  assert.deepEqual(db.recent.map((r) => r.url), ['https://a.com/第2章', 'https://a.com/其他书']);
  assert.equal(db['text:https://a.com/第1章'], undefined);
  assert.equal(typeof db['text:https://a.com/第2章'], 'string');
});

test('replace 和自己相同时不删正文', async () => {
  const { db, chrome } = fakeStorage();
  const R = loadRecentStore(chrome);
  await R.upsert(art(1), { replace: 'https://a.com/1' });
  assert.equal(db.recent.length, 1);
  assert.equal(typeof db['text:https://a.com/1'], 'string');
});
