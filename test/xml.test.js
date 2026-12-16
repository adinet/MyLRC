import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLrcListXml } from '../src/core/xml.js';

test('parses all search results in order and unescapes entities', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<result>
  <lrc id="541335" artist="周杰伦" title="说好的幸福呢"></lrc>
  <lrc id="511655" artist="沈幼楚" title="说好的 幸福呢"></lrc>
  <lrc id='23' artist='周杰伦、李玟' title='刀马旦' />
  <lrc id="8975" artist="WEICHENG-BEAT" title="周杰伦“说好的幸福呢” &amp;唯美 pop beat"></lrc>
  <lrc id="9001" artist="A&#38;B" title="&#x6674;&#22825;"></lrc>
</result>`;
  const results = parseLrcListXml(xml);
  assert.equal(results.length, 5);
  assert.deepEqual(results[0], { id: '541335', title: '说好的幸福呢', artist: '周杰伦' });
  assert.deepEqual(results[1], { id: '511655', title: '说好的 幸福呢', artist: '沈幼楚' });
  assert.deepEqual(results[2], { id: '23', title: '刀马旦', artist: '周杰伦、李玟' });
  assert.equal(results[3].title, '周杰伦“说好的幸福呢” &唯美 pop beat');
  assert.deepEqual(results[4], { id: '9001', title: '晴天', artist: 'A&B' });
});

test('skips missing and duplicate ids', () => {
  const xml = `<result>
    <lrc id="" artist="A" title="no id"></lrc>
    <lrc id="1" artist="A" title="first"></lrc>
    <lrc id="1" artist="B" title="duplicate"></lrc>
    <lrc title="missing id"></lrc>
  </result>`;
  const results = parseLrcListXml(xml);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'first');
});

test('returns empty for empty, BOM-only or HTML bodies', () => {
  assert.deepEqual(parseLrcListXml(''), []);
  assert.deepEqual(parseLrcListXml('  \uFEFF '), []);
  assert.deepEqual(parseLrcListXml('<html><body>403</body></html>'), []);
});

test('strips leading BOM before parsing', () => {
  const results = parseLrcListXml('\uFEFF<result><lrc id="7" artist="X" title="Y"></lrc></result>');
  assert.deepEqual(results, [{ id: '7', title: 'Y', artist: 'X' }]);
});
