import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBytes,
  detectCharset,
  normalizeCharsetLabel,
  stripBom,
} from '../src/core/charset.js';

function concat(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const ascii = (text) => Uint8Array.from(Buffer.from(text, 'latin1'));

test('detects and strips UTF-8 BOM', () => {
  const bytes = concat(
    Uint8Array.from([0xef, 0xbb, 0xbf]),
    Uint8Array.from(new TextEncoder().encode('[ti:晴天]')),
  );
  assert.equal(detectCharset(bytes, 'text/plain'), 'utf-8');
  assert.equal(decodeBytes(bytes, 'text/plain'), '[ti:晴天]');
  assert.equal(stripBom('\uFEFFabc'), 'abc');
});

test('GB2312 XML declaration wins over UTF-8 header and decodes GB18030', () => {
  // "周杰伦" 的 GBK 编码：D6 DC BD DC C2 D7
  const bytes = concat(
    ascii('<?xml version="1.0" encoding="gb2312"?><result><lrc id="1" artist="'),
    Uint8Array.from([0xd6, 0xdc, 0xbd, 0xdc, 0xc2, 0xd7]),
    ascii('" title="说好的幸福呢"></lrc></result>'),
  );
  assert.equal(detectCharset(bytes, 'text/xml; charset=UTF-8'), 'gb18030');
  const text = decodeBytes(bytes, 'text/xml; charset=UTF-8');
  assert.ok(text.includes('artist="周杰伦"'));
});

test('falls back to Content-Type charset when XML has no declaration', () => {
  const bytes = concat(
    ascii('<result><lrc id="1" artist="'),
    Uint8Array.from([0xd6, 0xdc, 0xbd, 0xdc, 0xc2, 0xd7]),
    ascii('"/></result>'),
  );
  assert.equal(detectCharset(bytes, 'text/xml; charset=gbk'), 'gb18030');
  assert.ok(decodeBytes(bytes, 'text/xml; charset=gbk').includes('周杰伦'));
});

test('decodes UTF-16LE with BOM', () => {
  const bytes = Uint8Array.from(Buffer.from('\uFEFF[ti:晴天]\r\n[00:00.00]故事的小黄花', 'utf16le'));
  assert.equal(detectCharset(bytes, ''), 'utf-16le');
  const text = decodeBytes(bytes, '');
  assert.ok(text.startsWith('[ti:晴天]'));
  assert.ok(text.includes('故事的小黄花'));
});

test('defaults to UTF-8 for plain UTF-8 content', () => {
  const bytes = new TextEncoder().encode('[00:00.00]本歌词由测试提供');
  assert.equal(detectCharset(bytes, 'text/plain'), 'utf-8');
  assert.equal(decodeBytes(bytes, 'text/plain'), '[00:00.00]本歌词由测试提供');
});

test('normalizes charset aliases', () => {
  assert.equal(normalizeCharsetLabel('GB2312'), 'gb18030');
  assert.equal(normalizeCharsetLabel('x-gbk'), 'gb18030');
  assert.equal(normalizeCharsetLabel('utf8'), 'utf-8');
  assert.equal(normalizeCharsetLabel('UTF-16'), 'utf-16le');
  assert.equal(normalizeCharsetLabel(''), 'utf-8');
});
