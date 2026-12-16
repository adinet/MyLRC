import test from 'node:test';
import assert from 'node:assert/strict';
import {
  artistScore,
  cleanArtist,
  isNoLyricsTitle,
  normalizeText,
  parseTrackNameVariants,
  relevance,
  similarity,
} from '../src/core/match.js';

test('normalizeText strips punctuation/space and folds width', () => {
  assert.equal(normalizeText('说好的 幸福呢！'), '说好的幸福呢');
  assert.equal(normalizeText('ＡＢＣ　deｆ'), 'abcdef');
  assert.equal(normalizeText('Hello, World!'), 'helloworld');
  assert.equal(normalizeText(null), '');
});

test('similarity ranks exact, containment and partial matches', () => {
  assert.equal(similarity('说好的幸福呢', '说好的幸福呢'), 1);
  assert.equal(similarity('说好的幸福呢', '说好的 幸福呢'), 1);
  const live = similarity('说好的幸福呢', '说好的幸福呢 (Live)');
  assert.ok(live > 0.85 && live < 1, `live=${live}`);
  const partial = similarity('说好的幸福呢', '说好的幸福呢+淘汰+青花瓷');
  assert.ok(partial > 0.6 && partial < live, `partial=${partial}`);
  assert.ok(similarity('说好的幸福呢', '我怀念的') < 0.2);
  assert.ok(similarity('晴天', '雨天') < 0.3);
  assert.equal(similarity('', '晴天'), 0);
});

test('artistScore matches multi-artist credits', () => {
  assert.equal(artistScore('周杰伦', '周杰伦'), 1);
  assert.ok(artistScore('周杰伦', '周杰伦、李玟') >= 0.9);
  assert.ok(artistScore('周杰伦', '周杰伦 / 费玉清') >= 0.9);
  assert.ok(artistScore('周杰伦', '周杰伦 (Jay Chou)') >= 0.9);
  assert.ok(artistScore('周杰伦', '林俊杰') < 0.3);
  assert.equal(artistScore('', '周杰伦'), 0);
  assert.equal(cleanArtist('未知歌手'), '');
  assert.equal(cleanArtist(' 周杰伦 '), '周杰伦');
});

test('relevance combines title and artist and drops unrelated songs', () => {
  const exact = relevance('说好的幸福呢', '周杰伦', { title: '说好的幸福呢', artist: '周杰伦' });
  const otherArtist = relevance('说好的幸福呢', '周杰伦', { title: '说好的幸福呢', artist: '沈幼楚' });
  const unrelated = relevance('说好的幸福呢', '周杰伦', { title: '我怀念的', artist: '孙燕姿' });
  assert.equal(exact, 1);
  assert.ok(exact > otherArtist && otherArtist > unrelated);
  assert.ok(unrelated < 0.2);
  assert.equal(relevance('晴天', '', { title: '晴天', artist: '周杰伦' }), 1);
});

test('isNoLyricsTitle flags explicit instrumental/karaoke versions only', () => {
  for (const title of [
    '说好的幸福呢 (纯音乐)',
    '晴天 (伴奏)',
    '浪人情歌 伴奏版',
    'Hello (Instrumental)',
    'Song [Karaoke]',
    '某某 (消音版)',
  ]) {
    assert.equal(isNoLyricsTitle(title), true, title);
  }
  for (const title of [
    '说好的幸福呢',
    '说好的幸福呢 (Live)',
    '说好的幸福呢 (钢琴版)',
    '我怀念的',
    '',
  ]) {
    assert.equal(isNoLyricsTitle(title), false, title);
  }
});

test('parseTrackNameVariants handles "歌手 - 歌名", "歌名 - 歌手", track numbers and brackets', () => {
  const singerFirst = parseTrackNameVariants('周杰伦 - 说好的幸福呢');
  assert.deepEqual(singerFirst[0], { title: '说好的幸福呢', artist: '周杰伦' });
  assert.deepEqual(singerFirst[1], { title: '周杰伦', artist: '说好的幸福呢' });

  const songFirst = parseTrackNameVariants('说好的幸福呢 - 周杰伦');
  assert.equal(songFirst.length, 4);
  assert.deepEqual(songFirst[0], { title: '周杰伦', artist: '说好的幸福呢' });
  assert.deepEqual(songFirst[1], { title: '说好的幸福呢', artist: '周杰伦' });

  assert.deepEqual(parseTrackNameVariants('03. 晴天'), [{ title: '晴天', artist: '' }]);
  assert.deepEqual(parseTrackNameVariants('晴天 (Live) [HQ]'), [{ title: '晴天', artist: '' }]);
  assert.deepEqual(parseTrackNameVariants('Spider-Man'), [{ title: 'Spider-Man', artist: '' }]);
  const chineseDash = parseTrackNameVariants('周杰伦-青花瓷');
  assert.deepEqual(chineseDash[0], { title: '青花瓷', artist: '周杰伦' });
  assert.deepEqual(parseTrackNameVariants('说好的幸福呢 (Live) - 周杰伦')[0], {
    title: '周杰伦',
    artist: '说好的幸福呢',
  });
});
