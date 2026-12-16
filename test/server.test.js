import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../src/server.js';
import { createApp } from '../src/app.js';

function fakeService() {
  return {
    async search(query) {
      return {
        results: [{ id: '541335', title: `结果:${query.title}`, artist: '周杰伦', source: 'qianqian' }],
        sources: ['qianqian'],
      };
    },
    async fetchLyrics(id) {
      return { id, source: 'qianqian', lrc: '[00:00.00]测试歌词', title: '测试', artist: '歌手' };
    },
  };
}

test('Node HTTP server serves web UI, health and API routes', async () => {
  const server = createServer({ app: createApp({ service: fakeService() }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    const html = await home.text();
    assert.ok(html.includes('歌词检索'));
    assert.ok(html.includes('/api/search/'));

    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);

    const xml = await fetch(`${base}/api/search/?Title=${encodeURIComponent('说好的幸福呢')}&Artist=${encodeURIComponent('周杰伦')}`);
    assert.equal(xml.status, 200);
    assert.match(xml.headers.get('content-type'), /application\/xml/);
    const xmlText = await xml.text();
    assert.ok(xmlText.includes('id="541335"'));
    assert.ok(xmlText.includes('结果:说好的幸福呢'));

    const json = await fetch(`${base}/api/search/?Title=hello&format=json`);
    assert.equal(json.status, 200);
    const data = await json.json();
    assert.equal(data.code, 0);
    assert.equal(data.results[0].title, '结果:hello');

    const lrc = await fetch(`${base}/api/search/?id=541335`);
    assert.equal(await lrc.text(), '[00:00.00]测试歌词');

    const missing = await fetch(`${base}/nope`);
    assert.equal(missing.status, 404);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
