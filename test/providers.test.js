import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNeteaseSearch } from '../src/core/providers/netease.js';
import { parseQQSearch, parseQQLyric } from '../src/core/providers/qq.js';
import {
  parseKugouDownload,
  parseKugouSearch,
  pickKugouCandidate,
} from '../src/core/providers/kugou.js';
import { parseQianqianSearch } from '../src/core/providers/qianqian.js';
import { base64 } from './helpers.js';

test('netease search parser maps songs and artists', () => {
  const data = {
    result: {
      songs: [
        { id: 2740534753, name: '说好的 幸福呢', ar: [{ name: '沈幼楚' }] },
        { id: 1002, name: '晴天', artists: [{ name: '周杰伦' }] },
        { id: null, name: 'no id' },
        { id: 1003, name: '' },
      ],
    },
  };
  assert.deepEqual(parseNeteaseSearch(data), [
    { rawId: '2740534753', title: '说好的 幸福呢', artist: '沈幼楚' },
    { rawId: '1002', title: '晴天', artist: '周杰伦' },
  ]);
  assert.deepEqual(parseNeteaseSearch(null), []);
});

test('qq search parser handles song list shapes', () => {
  const data = {
    code: 0,
    data: {
      song: {
        list: [
          { songmid: '0042QMDR1VzSsx', songname: '说好的幸福呢', singer: [{ name: '周杰伦' }] },
          { mid: '0039MnYb0qxYhV', title: '晴天', singer: [{ name: '周杰伦' }, { name: '费玉清' }] },
          { songmid: '', songname: 'bad' },
        ],
      },
    },
  };
  assert.deepEqual(parseQQSearch(data), [
    { rawId: '0042QMDR1VzSsx', title: '说好的幸福呢', artist: '周杰伦' },
    { rawId: '0039MnYb0qxYhV', title: '晴天', artist: '周杰伦 / 费玉清' },
  ]);
  assert.deepEqual(parseQQSearch({}), []);
});

test('qq lyric parser decodes entities and rejects errors', () => {
  assert.equal(parseQQLyric({ retcode: 0, lyric: '[00:00.00]A&#58;B' }), '[00:00.00]A:B');
  assert.equal(parseQQLyric({ retcode: -1, lyric: '[00:00.00]x' }), null);
  assert.equal(parseQQLyric({ retcode: 0, lyric: '' }), null);
  assert.equal(parseQQLyric(null), null);
});

test('kugou search parser maps hashes', () => {
  const data = {
    data: {
      info: [
        { hash: '892b7ad62499c97a1a994454423e30f6', songname: '说好的幸福呢', singername: '周杰伦' },
        { hash: '', songname: 'no hash' },
        { hash: 'aaaa', songname: '' },
      ],
    },
  };
  assert.deepEqual(parseKugouSearch(data), [
    { rawId: '892b7ad62499c97a1a994454423e30f6', title: '说好的幸福呢', artist: '周杰伦' },
  ]);
});

test('kugou download parser decodes base64 LRC with BOM', () => {
  const lrc = '\uFEFF[ti:说好的幸福呢]\r\n[00:22.79]你的回话凌乱着';
  const data = { status: 200, content: base64(lrc) };
  assert.equal(parseKugouDownload(data), '[ti:说好的幸福呢]\n[00:22.79]你的回话凌乱着');
  assert.equal(parseKugouDownload({ status: 404, content: base64(lrc) }), null);
  assert.equal(parseKugouDownload({ status: 200, content: '' }), null);
  assert.equal(parseKugouDownload({ status: 200, content: '!!!' }), null);
});

test('pickKugouCandidate rejects unrelated candidates using title/artist hint', () => {
  const data = {
    candidates: [
      { id: '1', accesskey: 'k1', song: 'June', singer: 'arkady sevidov' },
      { id: '2', accesskey: 'k2', song: '说好的幸福呢', singer: '周杰伦' },
    ],
  };
  assert.deepEqual(pickKugouCandidate(data, { title: '说好的幸福呢', artist: '周杰伦' }), {
    id: '2',
    accesskey: 'k2',
  });
  // 无提示时退回第一个
  assert.deepEqual(pickKugouCandidate(data), { id: '1', accesskey: 'k1' });
  // 全部不像 → 宁缺毋滥
  assert.equal(pickKugouCandidate(data, { title: '完全无关的歌', artist: '某某' }), null);
  assert.equal(pickKugouCandidate({ candidates: [] }), null);
  assert.equal(pickKugouCandidate(null), null);
});

test('qianqian parser maps XML entries to internal candidates', () => {
  const xml = `<result><lrc id="541335" artist="周杰伦" title="说好的幸福呢"></lrc><lrc id="541335" artist="dup" title="dup"></lrc></result>`;
  assert.deepEqual(parseQianqianSearch(xml), [
    { rawId: '541335', title: '说好的幸福呢', artist: '周杰伦' },
  ]);
});
