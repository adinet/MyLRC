import test from 'node:test';
import assert from 'node:assert/strict';
import { createLyricsService } from '../src/core/search.js';
import { decodeId, encodeId } from '../src/core/ids.js';
import { parseLrcListXml } from '../src/core/xml.js';
import { base64, createMockFetch, jsonResponse, textResponse, xmlResponse } from './helpers.js';

const QIANQIAN_SEARCH = 'https://lyrics.qianqian.plus/api/search/?Title=';
const QIANQIAN_LYRIC = 'https://lyrics.qianqian.plus/api/search/?id=';
const NETEASE_SEARCH = 'https://music.163.com/api/cloudsearch/pc';
const NETEASE_LYRIC = 'https://music.163.com/api/song/lyric';
const QQ_SEARCH = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp';
const QQ_LYRIC = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg';
const KUGOU_SEARCH = 'http://mobilecdn.kugou.com/api/v3/search/song';
const KUGOU_KRCS = 'https://krcs.kugou.com/search';
const KUGOU_DOWNLOAD = 'https://lyrics.kugou.com/download';

const QIANQIAN_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<result>
  <lrc id="541335" artist="周杰伦" title="说好的幸福呢"></lrc>
  <lrc id="511655" artist="沈幼楚" title="说好的 幸福呢"></lrc>
  <lrc id="99001" artist="特别歌手" title="说好的幸福呢 (特别版)"></lrc>
</result>`;

const SAMPLE_QIANQIAN_LRC = [
  '[ti:说好的幸福呢]',
  '[ar:周杰伦]',
  '[by:QianQian.Plus]',
  '[00:00.01]本歌词由 QianQian.Plus 提供。',
  '[00:00.02]来源于网络，版权归原作者及版权方所有。',
  '[00:22.62]妳的回話凌亂著 在這個時刻',
  '[00:30.87]我想起噴泉旁的白鴿 甜蜜散落了',
].join('\n');

// 千千常见“只有制作信息/纯音乐提示”的歌词（真实样本）。
const CREDIT_ONLY_LRC = [
  '[ti:浪人情歌]',
  '[ar:伍佰]',
  '[by:QianQian.Plus]',
  '[00:00.01]本歌词由 QianQian.Plus 提供。',
  '[00:00.02]来源于网络，版权归原作者及版权方所有。',
  '[00:00.00]作词: 伍佰',
  '[00:01.00]作曲: 伍佰',
  '[00:02.00]编曲: 伍佰 & China Blue',
].join('\n');

const CREDIT_PLUS_PLACEHOLDER_LRC = [
  '[ti:说好的 幸福呢]',
  '[ar:沈幼楚]',
  '[by:QianQian.Plus]',
  '[00:00.01]本歌词由 QianQian.Plus 提供。',
  '[00:00.02]来源于网络，版权归原作者及版权方所有。',
  '[00:00.00]作曲: 夜神鹿',
  '[00:01.00]编曲: 沈幼楚',
  '[00:05.00]纯音乐，请欣赏',
].join('\n');

const CHALLENGE_HTML =
  '<html><meta charset="utf-8" /><title></title><div></div></html><script> window.location.href ="/api/search/"; </script>';

/** 优先源（网易云 / QQ / 酷狗）的模拟响应。 */
function preferredHandler(overrides = {}) {
  const findOverride = (url) => {
    for (const prefix of Object.keys(overrides)) {
      if (url.startsWith(prefix)) return overrides[prefix];
    }
    return null;
  };
  return (url) => {
    const override = findOverride(url);
    if (override) return override(url);
    if (url.startsWith(NETEASE_SEARCH)) {
      return jsonResponse({
        result: {
          songs: [
            { id: 2740534753, name: '说好的 幸福呢', ar: [{ name: '沈幼楚' }] },
            { id: 1001, name: '说好的幸福呢', ar: [{ name: '周杰伦' }] },
            { id: 1002, name: '我怀念的', ar: [{ name: '孙燕姿' }] },
          ],
        },
      });
    }
    if (url.startsWith(QQ_SEARCH)) {
      return jsonResponse({
        code: 0,
        data: {
          song: {
            list: [
              { songmid: '0042QMDR1VzSsx', songname: '说好的幸福呢 (Live)', singer: [{ name: '周杰伦' }] },
              { songmid: '0039MnYb0qxYhV', songname: '晴天', singer: [{ name: '周杰伦' }] },
            ],
          },
        },
      });
    }
    if (url.startsWith(KUGOU_SEARCH)) {
      return jsonResponse({
        data: {
          info: [
            { hash: '00000000000000000000000000000000', songname: '说好的幸福呢 (纯音乐)', singername: '周杰伦' },
            { hash: '892b7ad62499c97a1a994454423e30f6', songname: '说好的幸福呢 (钢琴版)', singername: '周杰伦' },
          ],
        },
      });
    }
    if (url.startsWith(NETEASE_LYRIC)) {
      return jsonResponse({ lrc: { lyric: '[ti:说好的幸福呢]\n[00:22.00]网易云第一句\n[00:25.00]网易云第二句' } });
    }
    if (url.startsWith(QQ_LYRIC)) {
      return jsonResponse({ retcode: 0, lyric: '[ti:说好的幸福呢]\n[00:22.00]QQ第一句\n[00:25.00]QQ第二句' });
    }
    if (url.startsWith(KUGOU_KRCS)) {
      return jsonResponse({
        candidates: [
          { id: '136651575', accesskey: '94B277C08B8F1A8C96B3E7395B578946', song: '说好的幸福呢', singer: '周杰伦' },
        ],
      });
    }
    if (url.startsWith(KUGOU_DOWNLOAD)) {
      return jsonResponse({
        status: 200,
        content: base64('[ti:说好的幸福呢]\r\n[00:22.00]酷狗第一句\r\n[00:25.00]酷狗第二句'),
      });
    }
    return null;
  };
}

test('auto search uses netease/qq/kugou first and never queries qianqian when preferred has results', async () => {
  const handler = preferredHandler();
  const { fetchImpl, calls } = createMockFetch((url) => {
    if (url.startsWith(QIANQIAN_SEARCH)) return xmlResponse('<?xml version="1.0"?><result></result>');
    return handler(url);
  });
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });
  const out = await service.search({ title: '说好的幸福呢', artist: '周杰伦' });

  assert.deepEqual(out.sources, ['netease', 'qq', 'kugou']);
  assert.ok(out.results.length >= 3);
  assert.ok(out.results.every((item) => item.id === `${item.source}:${decodeId(item.id).raw}`), 'fallback ids should be readable source:rawId');
  assert.ok(out.results.every((item) => item.source !== 'qianqian'));
  assert.ok(!out.results.some((item) => item.title === '我怀念的' || item.title === '晴天'));
  // 标题明确标注“纯音乐”的版本不进入歌词搜索结果
  assert.ok(!out.results.some((item) => /纯音乐/.test(item.title)));

  // 网易云官方条目（歌名+歌手完全一致）排第一
  assert.equal(out.results[0].source, 'netease');
  assert.equal(out.results[0].title, '说好的幸福呢');
  assert.equal(out.results[0].artist, '周杰伦');
  assert.deepEqual(decodeId(out.results[0].id), {
    provider: 'netease',
    raw: '1001',
    title: '',
    artist: '',
  });
  // QQ / 酷狗结果同样存在且相关
  assert.ok(out.results.some((item) => item.source === 'qq' && item.title === '说好的幸福呢 (Live)'));
  assert.ok(out.results.some((item) => item.source === 'kugou' && item.title === '说好的幸福呢 (钢琴版)'));

  // 优先源命中时不得请求千千
  assert.equal(calls.filter((call) => call.url.startsWith(QIANQIAN_SEARCH)).length, 0);
  assert.equal(calls.filter((call) => call.url.startsWith(NETEASE_SEARCH)).length, 1);
  assert.equal(calls.filter((call) => call.url.startsWith(QQ_SEARCH)).length, 1);
  assert.equal(calls.filter((call) => call.url.startsWith(KUGOU_SEARCH)).length, 1);
});

test('auto search falls back to qianqian only after all preferred providers return nothing', async () => {
  const { fetchImpl, calls } = createMockFetch((url) => {
    if (url.startsWith(NETEASE_SEARCH)) return jsonResponse({ result: { songs: [] } });
    if (url.startsWith(QQ_SEARCH)) return jsonResponse({ code: 0, data: { song: { list: [] } } });
    if (url.startsWith(KUGOU_SEARCH)) return jsonResponse({ data: { info: [] } });
    if (url.startsWith(QIANQIAN_SEARCH)) return xmlResponse(QIANQIAN_XML);
    return null;
  });
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });
  const out = await service.search({ title: '说好的幸福呢', artist: '周杰伦' });

  assert.deepEqual(out.sources, ['netease', 'qq', 'kugou', 'qianqian']);
  assert.deepEqual(
    out.results.map((item) => [item.id, item.source, item.title]),
    [
      ['541335', 'qianqian', '说好的幸福呢'],
      ['511655', 'qianqian', '说好的 幸福呢'],
      ['99001', 'qianqian', '说好的幸福呢 (特别版)'],
    ],
  );
  const qianqianIndex = calls.findIndex((call) => call.url.startsWith(QIANQIAN_SEARCH));
  const preferredIndexes = calls
    .map((call, index) => (call.url.startsWith(NETEASE_SEARCH) || call.url.startsWith(QQ_SEARCH) || call.url.startsWith(KUGOU_SEARCH) ? index : -1))
    .filter((index) => index >= 0);
  assert.equal(preferredIndexes.length, 3);
  assert.ok(qianqianIndex > Math.max(...preferredIndexes), 'qianqian must be queried last');
});

test('auto search still falls back to qianqian when preferred providers fail with errors', async () => {
  const { fetchImpl } = createMockFetch((url) => {
    if (url.startsWith(NETEASE_SEARCH) || url.startsWith(QQ_SEARCH) || url.startsWith(KUGOU_SEARCH)) {
      return textResponse('boom', 503);
    }
    if (url.startsWith(QIANQIAN_SEARCH)) return xmlResponse(QIANQIAN_XML);
    return null;
  });
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });
  const out = await service.search({ title: '说好的幸福呢', artist: '周杰伦' });
  assert.deepEqual(out.sources, ['netease', 'qq', 'kugou', 'qianqian']);
  assert.equal(out.results.length, 3);
  assert.ok(out.results.every((item) => item.source === 'qianqian'));
});

test('preferred fallback ids resolve to their provider lyrics and filter attribution', async () => {
  const handler = preferredHandler();
  const { fetchImpl, calls } = createMockFetch((url) => handler(url));
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });
  const out = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'fallback' });
  const bySource = {};
  for (const item of out.results) if (!bySource[item.source]) bySource[item.source] = item;

  assert.deepEqual(out.sources, ['netease', 'qq', 'kugou']);

  const netease = await service.fetchLyrics(bySource.netease.id);
  assert.equal(netease.source, 'netease');
  assert.equal(netease.lrc, '[ti:说好的幸福呢]\n[00:22.00]网易云第一句\n[00:25.00]网易云第二句');
  assert.equal(netease.title, '说好的幸福呢');

  const qq = await service.fetchLyrics(bySource.qq.id);
  assert.equal(qq.lrc, '[ti:说好的幸福呢]\n[00:22.00]QQ第一句\n[00:25.00]QQ第二句');

  const kugou = await service.fetchLyrics(bySource.kugou.id);
  assert.equal(kugou.lrc, '[ti:说好的幸福呢]\n[00:22.00]酷狗第一句\n[00:25.00]酷狗第二句');

  const krcsCall = calls.find((call) => call.url.startsWith(KUGOU_KRCS));
  assert.ok(krcsCall.url.includes('hash=892b7ad62499c97a1a994454423e30f6'));
  const downloadCall = calls.find((call) => call.url.startsWith(KUGOU_DOWNLOAD));
  assert.ok(downloadCall.url.includes('id=136651575'), 'kugou should download the first candidate');
  assert.ok(downloadCall.url.includes('accesskey=94B277C08B8F1A8C96B3E7395B578946'));
});

test('source=qianqian keeps upstream order and retries 403 challenge with session cookie', async () => {
  let searchCalls = 0;
  const { fetchImpl, calls } = createMockFetch((url, init) => {
    if (url.startsWith(QIANQIAN_SEARCH)) {
      searchCalls += 1;
      if (searchCalls === 1) {
        return textResponse(CHALLENGE_HTML, 403, {
          'content-type': 'text/html;charset=utf8',
          'set-cookie': 'challenge=abc123; Path=/; HttpOnly',
        });
      }
      assert.match(init.headers.Cookie || '', /challenge=abc123/);
      return xmlResponse(QIANQIAN_XML);
    }
    return null;
  });

  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });
  const out = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'qianqian' });
  assert.deepEqual(out.sources, ['qianqian']);
  assert.deepEqual(
    out.results.map((item) => item.id),
    ['541335', '511655', '99001'],
  );
  assert.equal(searchCalls, 2);
  assert.ok(calls.every((call) => call.url.startsWith(QIANQIAN_SEARCH)));
});

test('qianqian fetchLyrics retries challenge, filters attribution, and rejects credit-only lyrics', async () => {
  let lyricCalls = 0;
  const { fetchImpl } = createMockFetch((url, init) => {
    if (url.startsWith(QIANQIAN_LYRIC)) {
      lyricCalls += 1;
      if (lyricCalls === 1) {
        return textResponse(CHALLENGE_HTML, 403, {
          'content-type': 'text/html;charset=utf8',
          'set-cookie': 'sess=xyz; Path=/; Secure',
        });
      }
      assert.match(init.headers.Cookie || '', /sess=xyz/);
      if (url.endsWith('id=541335')) return textResponse(SAMPLE_QIANQIAN_LRC);
      if (url.endsWith('id=325201')) return textResponse(CREDIT_ONLY_LRC);
      if (url.endsWith('id=511655')) return textResponse(CREDIT_PLUS_PLACEHOLDER_LRC);
    }
    return null;
  });
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });

  const result = await service.fetchLyrics('541335');
  assert.equal(result.source, 'qianqian');
  assert.equal(result.title, '说好的幸福呢');
  assert.equal(result.artist, '周杰伦');
  assert.ok(!result.lrc.includes('本歌词由'));
  assert.ok(!result.lrc.includes('来源于网络'));
  assert.ok(result.lrc.includes('[00:22.62]妳的回話凌亂著 在這個時刻'));
  assert.ok(result.lrc.includes('[00:30.87]我想起噴泉旁的白鴿 甜蜜散落了'));

  // 只有作词/作曲/编曲，没有实际歌词 → 404
  await assert.rejects(
    () => service.fetchLyrics('325201'),
    (error) => error.status === 404 && /制作信息|实际歌词/.test(error.message),
  );
  // 制作信息 + “纯音乐，请欣赏” → 404
  await assert.rejects(
    () => service.fetchLyrics('511655'),
    (error) => error.status === 404 && /制作信息|实际歌词/.test(error.message),
  );
});

test('source=all merges preferred results first and appends qianqian results last with dedupe', async () => {
  const handler = preferredHandler();
  const { fetchImpl, calls } = createMockFetch((url) => {
    if (url.startsWith(QIANQIAN_SEARCH)) return xmlResponse(QIANQIAN_XML);
    return handler(url);
  });
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });
  const out = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'all' });

  assert.deepEqual(out.sources, ['netease', 'qq', 'kugou', 'qianqian']);
  const firstQianqian = out.results.findIndex((item) => item.source === 'qianqian');
  assert.ok(firstQianqian > 0, 'qianqian results should not lead the list');
  assert.ok(out.results.slice(firstQianqian).every((item) => item.source === 'qianqian'));
  // 与优先源重复的 541335 / 511655 被去重，仅保留 99001 这一条千千结果在末尾
  const qianqianItems = out.results.filter((item) => item.source === 'qianqian');
  assert.deepEqual(qianqianItems.map((item) => item.id), ['99001']);
  assert.equal(out.results[out.results.length - 1].id, '99001');
  assert.ok(calls.some((call) => call.url.startsWith(QIANQIAN_SEARCH)));
  assert.ok(calls.some((call) => call.url.startsWith(NETEASE_SEARCH)));
});

test('source parameter limits providers and preserves legacy aliases', async () => {
  const handler = preferredHandler();
  const { fetchImpl, calls } = createMockFetch((url) => {
    if (url.startsWith(QIANQIAN_SEARCH)) return xmlResponse(QIANQIAN_XML);
    return handler(url);
  });
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0 } });

  const onlyNetEase = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'netease' });
  assert.deepEqual(onlyNetEase.sources, ['netease']);
  assert.ok(onlyNetEase.results.length > 0);
  assert.ok(onlyNetEase.results.every((item) => item.source === 'netease'));
  assert.ok(calls.every((call) => call.url.startsWith(NETEASE_SEARCH)));

  calls.length = 0;
  const onlyPreferred = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'fallback' });
  assert.deepEqual(onlyPreferred.sources, ['netease', 'qq', 'kugou']);
  assert.ok(onlyPreferred.results.every((item) => item.source !== 'qianqian'));
  assert.ok(calls.every((call) => !call.url.startsWith(QIANQIAN_SEARCH)));

  calls.length = 0;
  const onlyQianqian = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'qianqian' });
  assert.deepEqual(onlyQianqian.sources, ['qianqian']);
  assert.ok(onlyQianqian.results.every((item) => item.source === 'qianqian'));
  assert.ok(calls.every((call) => call.url.startsWith(QIANQIAN_SEARCH)));

  calls.length = 0;
  // 兼容旧别名 primary → qianqian
  const legacyPrimary = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'primary' });
  assert.deepEqual(legacyPrimary.sources, ['qianqian']);

  calls.length = 0;
  const qqAndQianqian = await service.search({ title: '说好的幸福呢', artist: '周杰伦', source: 'qq,qianqian' });
  assert.deepEqual(qqAndQianqian.sources, ['qq', 'qianqian']);
  assert.equal(qqAndQianqian.results[0].source, 'qq');
  assert.equal(qqAndQianqian.results[qqAndQianqian.results.length - 1].source, 'qianqian');
  assert.ok(calls.every((call) => !call.url.startsWith(NETEASE_SEARCH) && !call.url.startsWith(KUGOU_SEARCH)));

  calls.length = 0;
  const empty = await service.search({ title: '   ', artist: '周杰伦' });
  assert.deepEqual(empty, { results: [], sources: [] });
  assert.equal(calls.length, 0);
});

test('fetchLyrics maps errors to 400 / 404 / 502', async () => {
  const { fetchImpl } = createMockFetch((url) => {
    if (url.startsWith(QIANQIAN_LYRIC) && url.endsWith('id=404')) {
      return textResponse('not found', 404);
    }
    if (url.startsWith(QIANQIAN_LYRIC) && url.endsWith('id=500')) {
      return textResponse('boom', 500);
    }
    if (url.startsWith(QIANQIAN_LYRIC)) {
      return textResponse('this is not lrc at all');
    }
    if (url.startsWith(NETEASE_LYRIC)) {
      return jsonResponse({ lrc: { lyric: '' }, pureMusic: true });
    }
    return null;
  });
  const service = createLyricsService({ fetchImpl, qianqian: { retryDelayMs: 0, maxAttempts: 1 } });

  await assert.rejects(() => service.fetchLyrics('abc'), (error) => error.status === 400);
  await assert.rejects(() => service.fetchLyrics('404'), (error) => error.status === 404);
  await assert.rejects(() => service.fetchLyrics('500'), (error) => error.status === 502);
  await assert.rejects(() => service.fetchLyrics('777'), (error) => error.status === 404);
  await assert.rejects(
    () => service.fetchLyrics(encodeId('netease', '2740534753', { title: '说好的 幸福呢', artist: '沈幼楚' })),
    (error) => error.status === 404,
  );
});

test('parseLrcListXml sanity with fixtures', () => {
  assert.equal(parseLrcListXml(QIANQIAN_XML).length, 3);
});
