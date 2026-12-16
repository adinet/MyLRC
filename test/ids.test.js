import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeId, encodeId, isExternalId } from '../src/core/ids.js';

test('fallback ids keep the readable original id with a source prefix', () => {
  assert.equal(encodeId('netease', '2740534753'), 'netease:2740534753');
  assert.equal(encodeId('qq', '0042QMDR1VzSsx'), 'qq:0042QMDR1VzSsx');
  assert.equal(
    encodeId('kugou', '892B7AD62499C97A1A994454423E30F6'),
    'kugou:892b7ad62499c97a1a994454423e30f6',
  );
  for (const [provider, raw] of [
    ['netease', '2740534753'],
    ['qq', '0042QMDR1VzSsx'],
    ['kugou', '892b7ad62499c97a1a994454423e30f6'],
  ]) {
    assert.deepEqual(decodeId(encodeId(provider, raw)), {
      provider,
      raw,
      title: '',
      artist: '',
    });
    assert.equal(isExternalId(encodeId(provider, raw)), true);
  }
  // 兼容旧签名：hint 被忽略
  assert.equal(encodeId('netease', '1001', { title: '晴天', artist: '周杰伦' }), 'netease:1001');
});

test('native numeric ids decode as qianqian and stay untouched', () => {
  assert.deepEqual(decodeId('541335'), { provider: 'qianqian', raw: '541335', title: '', artist: '' });
  assert.deepEqual(decodeId(23), { provider: 'qianqian', raw: '23', title: '', artist: '' });
  assert.equal(isExternalId('541335'), false);
});

test('rejects malformed or unknown ids', () => {
  assert.equal(decodeId(''), null);
  assert.equal(decodeId('abc'), null);
  assert.equal(decodeId('123abc'), null);
  assert.equal(decodeId(null), null);
  assert.equal(decodeId('0'), null);
  // 旧版超长编码不再解析
  assert.equal(decodeId('0315965793332155656048552753'), null);
  assert.equal(decodeId('022740534753'), null);
  // 未知源前缀 / 非法原始 ID
  assert.equal(decodeId('unknown:abc'), null);
  assert.equal(decodeId('netease:'), null);
  assert.equal(decodeId('netease:0100'), null);
  assert.equal(decodeId('netease:abc'), null);
  assert.equal(decodeId('qq:a'), null);
  assert.equal(decodeId('qq:0042QMDR1VzSsx!'), null);
  assert.equal(decodeId('kugou:xyz'), null);
  assert.equal(decodeId('kugou:892B7AD62499C97A1A994454423E30F6'), null);
});
