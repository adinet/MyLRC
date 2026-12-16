import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeLyrics,
  base64ToBytes,
  extractLrcTags,
  filterAttribution,
  hasActualLyrics,
  isCreditLine,
  isValidLrc,
  parseJsonLoose,
  xmlEscapeAttr,
  xmlUnescape,
} from '../src/core/text.js';

test('xmlEscapeAttr / xmlUnescape round-trip special characters', () => {
  const raw = `A&B <tag> "quote" 'single' 晴天`;
  const escaped = xmlEscapeAttr(raw);
  assert.ok(!escaped.includes('<'));
  assert.ok(!escaped.includes('"'));
  assert.equal(xmlUnescape(escaped), raw);
  assert.equal(xmlUnescape('&#x5468;&#x6770;&#20262; &#38; &unknown;'), '周杰伦 & &unknown;');
});

test('filterAttribution removes leading site notices but keeps lyrics and tags', () => {
  const raw = [
    '[ti:说好的幸福呢]',
    '[ar:周杰伦]',
    '[by:QianQian.Plus]',
    '',
    '[00:00.01]本歌词由 QianQian.Plus 提供。',
    '[00:00.02]来源于网络，版权归原作者及版权方所有。',
    '[00:22.62]妳的回話凌亂著 在這個時刻',
    '[00:30.87]我想起噴泉旁的白鴿 甜蜜散落了',
    '[00:03.00]来源于网络，版权归原作者及版权方所有。',
  ].join('\n');
  const filtered = filterAttribution(raw);
  assert.ok(!filtered.includes('本歌词由'));
  assert.ok(filtered.includes('[by:QianQian.Plus]'));
  assert.ok(filtered.includes('[00:22.62]妳的回話凌亂著 在這個時刻'));
  // 3 秒处的那一行超过了 1.5s 阈值，不属于“开头站点声明”，保留。
  assert.equal(filtered.split('来源于网络').length - 1, 1);
  assert.ok(filtered.includes('[00:03.00]来源于网络'));
});

test('filterAttribution handles multiple lead timestamps and plain notice lines', () => {
  const raw = [
    '[00:00.00][00:01.00]本歌词由测试站提供。',
    '来源于网络，版权归原作者所有。',
    '[00:10.00]正常歌词',
  ].join('\n');
  const filtered = filterAttribution(raw);
  assert.equal(filtered.trim(), '[00:10.00]正常歌词');
});

test('filterAttribution keeps legitimate lyrics that mention attribution words late', () => {
  const raw = '[02:00.00]本歌词由谁来写';
  assert.equal(filterAttribution(raw), raw);
});

test('isValidLrc requires timestamps and some content', () => {
  assert.equal(isValidLrc('[ti:晴天]'), false);
  assert.equal(isValidLrc('[00:00.00]'), false);
  assert.equal(isValidLrc('[00:12.34]故事的小黄花'), true);
  assert.equal(isValidLrc('plain text only'), false);
});

test('isCreditLine recognizes CJK/English production credits', () => {
  for (const line of [
    '作词: 伍佰',
    '作曲：周杰伦',
    '词：方文山',
    '曲 : 周杰伦',
    '编曲: 伍佰 & China Blue',
    '作词 / 作曲：伍佰',
    '制作人 : 钟兴民',
    'Lyrics by: Someone',
    'Produced by Someone',
    'Composer: Someone',
    'Mixed by: Engineer',
  ]) {
    assert.equal(isCreditLine(line), true, line);
  }
  for (const line of [
    '妳的回話凌亂著 在這個時刻',
    '作词的人是谁',
    '曲终人散',
    '词不达意',
    'Music is my life',
    '',
  ]) {
    assert.equal(isCreditLine(line), false, line);
  }
});

test('analyzeLyrics / hasActualLyrics reject credit-only, placeholder-only and single-line files', () => {
  const creditOnly = [
    '[ti:浪人情歌]',
    '[ar:伍佰]',
    '[by:QianQian.Plus]',
    '[00:00.01]本歌词由 QianQian.Plus 提供。',
    '[00:00.02]来源于网络，版权归原作者及版权方所有。',
    '[00:00.00]作词: 伍佰',
    '[00:01.00]作曲: 伍佰',
    '[00:02.00]编曲: 伍佰 & China Blue',
  ].join('\n');
  const creditStats = analyzeLyrics(creditOnly);
  assert.equal(creditStats.hasTimestamps, true);
  assert.equal(creditStats.contentLines, 0);
  assert.ok(creditStats.creditLines >= 3);
  assert.equal(hasActualLyrics(creditOnly), false);

  const placeholderOnly = [
    '[ti:说好的 幸福呢]',
    '[00:00.01]本歌词由 QianQian.Plus 提供。',
    '[00:00.02]来源于网络，版权归原作者及版权方所有。',
    '[00:00.00]作曲: 夜神鹿',
    '[00:01.00]编曲: 沈幼楚',
    '[00:05.00]纯音乐，请欣赏',
  ].join('\n');
  const placeholderStats = analyzeLyrics(placeholderOnly);
  assert.equal(placeholderStats.contentLines, 0);
  assert.ok(placeholderStats.placeholderLines >= 1);
  assert.equal(hasActualLyrics(placeholderOnly), false);

  // 只有一行内容（如只有作者名/标题行）不足以判定为有效歌词
  assert.equal(hasActualLyrics('[00:00.00]周杰伦'), false);
  assert.equal(hasActualLyrics('[ti:晴天]'), false);

  const valid = [
    '[ti:说好的幸福呢]',
    '[ar:周杰伦]',
    '[by:QianQian.Plus]',
    '[00:00.01]本歌词由 QianQian.Plus 提供。',
    '[00:00.65]词：方文山',
    '[00:00.98]曲：周杰伦',
    '[00:05.00]开心与不开心',
    '[00:07.00]一一细数着你再不舍',
  ].join('\n');
  const validStats = analyzeLyrics(valid);
  assert.equal(validStats.contentLines, 2);
  assert.ok(validStats.creditLines >= 2);
  assert.equal(hasActualLyrics(valid), true);
  // 合法歌词中即使夹带一句占位提示，只要仍有足够真实歌词也可用
  const mixed = '[00:00.00]纯音乐，请欣赏\n[00:10.00]第一句歌词\n[00:12.00]第二句歌词';
  assert.equal(hasActualLyrics(mixed), true);
});

test('extractLrcTags parses title, artist and album', () => {
  const tags = extractLrcTags('[ti:晴天]\n[ar:周杰伦]\n[al:叶惠美]\n[00:00.00]x');
  assert.deepEqual(tags, { title: '晴天', artist: '周杰伦', album: '叶惠美' });
});

test('base64ToBytes decodes UTF-8 payloads', () => {
  const bytes = base64ToBytes(Buffer.from('[ti:晴天]', 'utf8').toString('base64'));
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(new TextDecoder('utf-8').decode(bytes), '[ti:晴天]');
  assert.equal(base64ToBytes(''), null);
  assert.equal(base64ToBytes('%%%not-base64%%%'), null);
});

test('parseJsonLoose handles BOM and JSONP wrappers', () => {
  assert.deepEqual(parseJsonLoose('\uFEFF{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonLoose('callback({"code":0,"ok":true});'), { code: 0, ok: true });
  assert.equal(parseJsonLoose('not json'), null);
  assert.equal(parseJsonLoose(''), null);
});
