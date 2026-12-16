import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { parseLrcListXml } from '../src/core/xml.js';

function createFakeService(overrides = {}) {
  const calls = [];
  return {
    calls,
    async search(query) {
      calls.push({ type: 'search', ...query });
      if (overrides.search) return overrides.search(query);
      return {
        results: [
          { id: '541335', title: '说好的幸福呢', artist: '周杰伦', source: 'qianqian' },
          { id: '02"x&y', title: 'A<B>', artist: 'C&D', source: 'netease' },
        ],
        sources: ['qianqian'],
      };
    },
    async fetchLyrics(id) {
      calls.push({ type: 'fetchLyrics', id });
      if (overrides.fetchLyrics) return overrides.fetchLyrics(id);
      return {
        id,
        source: 'qianqian',
        lrc: '[ti:说好的幸福呢]\n[00:22.62]妳的回話凌亂著 在這個時刻',
        title: '说好的幸福呢',
        artist: '周杰伦',
      };
    },
  };
}

function request(path, init = {}) {
  return new Request(`http://example.test${path}`, init);
}

test('search returns upstream-compatible XML even when Accept mentions JSON', async () => {
  const service = createFakeService();
  const app = createApp({ service });
  const response = await app(
    request('/api/search/?Title=%E8%AF%B4%E5%A5%BD%E7%9A%84%E5%B9%B8%E7%A6%8F%E5%91%A2&Artist=%E5%91%A8%E6%9D%B0%E4%BC%A6', {
      headers: { Accept: 'application/xml,application/json,text/plain,*/*' },
    }),
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/xml; charset=utf-8/i);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const body = await response.text();
  assert.ok(body.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'));
  const parsed = parseLrcListXml(body);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { id: '541335', title: '说好的幸福呢', artist: '周杰伦' });
  assert.deepEqual(parsed[1], { id: '02"x&y', title: 'A<B>', artist: 'C&D' });
  assert.deepEqual(service.calls[0], {
    type: 'search',
    title: '说好的幸福呢',
    artist: '周杰伦',
    source: '',
  });
});

test('lowercase query params and missing trailing slash are accepted', async () => {
  const service = createFakeService();
  const app = createApp({ service });
  const response = await app(request('/api/search?title=%E6%99%B4%E5%A4%A9&artist=%E5%91%A8%E6%9D%B0%E4%BC%A6&format=xml'));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/xml/);
  assert.equal(service.calls[0].title, '晴天');
  assert.equal(service.calls[0].artist, '周杰伦');
});

test('format=json returns JSON results with source metadata', async () => {
  const service = createFakeService();
  const app = createApp({ service });
  const response = await app(request('/api/search/?Title=hello&Artist=adele&format=json&source=all'));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const data = await response.json();
  assert.equal(data.code, 0);
  assert.equal(data.query.title, 'hello');
  assert.equal(data.query.artist, 'adele');
  assert.equal(data.sources[0], 'qianqian');
  assert.equal(data.results[0].id, '541335');
  assert.equal(service.calls[0].source, 'all');
});

test('id lookup returns raw LRC text by default and JSON when requested', async () => {
  const service = createFakeService();
  const app = createApp({ service });
  const raw = await app(request('/api/search/?id=541335'));
  assert.equal(raw.status, 200);
  assert.match(raw.headers.get('content-type'), /^text\/plain; charset=utf-8/i);
  const text = await raw.text();
  assert.ok(text.startsWith('[ti:说好的幸福呢]'));
  assert.ok(text.includes('[00:22.62]'));

  const json = await app(request('/api/search/?id=541335&format=json'));
  assert.equal(json.status, 200);
  const data = await json.json();
  assert.equal(data.code, 0);
  assert.equal(data.id, '541335');
  assert.equal(data.source, 'qianqian');
  assert.equal(data.title, '说好的幸福呢');
  assert.ok(data.lrc.includes('[00:22.62]'));
});

test('error paths: missing title, service errors, invalid body', async () => {
  const failing = createFakeService({
    fetchLyrics: async () => {
      const error = new Error('未找到歌词');
      error.status = 404;
      throw error;
    },
  });
  const app = createApp({ service: failing });

  const missing = await app(request('/api/search/?Artist=周杰伦'));
  assert.equal(missing.status, 400);
  assert.match(missing.headers.get('content-type'), /text\/plain/);

  const missingJson = await app(request('/api/search/?format=json'));
  assert.equal(missingJson.status, 400);
  assert.equal((await missingJson.json()).error, '缺少 Title 参数');

  const notFound = await app(request('/api/search/?id=999&format=json'));
  assert.equal(notFound.status, 404);
  const data = await notFound.json();
  assert.equal(data.code, 404);
  assert.equal(data.error, '未找到歌词');

  const notFoundText = await app(request('/api/search/?id=999'));
  assert.equal(notFoundText.status, 404);
  assert.equal(await notFoundText.text(), '未找到歌词');
});

test('method handling: OPTIONS preflight, 405, HEAD', async () => {
  const app = createApp({ service: createFakeService() });

  const options = await app(request('/api/search/?Title=x', { method: 'OPTIONS' }));
  assert.equal(options.status, 204);
  assert.equal(options.headers.get('access-control-allow-origin'), '*');
  assert.match(options.headers.get('access-control-allow-methods'), /GET/);

  const post = await app(request('/api/search/?Title=x', { method: 'POST' }));
  assert.equal(post.status, 405);

  const head = await app(request('/api/search/?Title=x', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.match(head.headers.get('content-type'), /application\/xml/);
});

test('health endpoint and unknown routes', async () => {
  const app = createApp({ service: createFakeService(), version: '9.9.9' });
  const health = await app(request('/api/health'));
  assert.equal(health.status, 200);
  const data = await health.json();
  assert.equal(data.ok, true);
  assert.equal(data.service, 'lrcservice');
  assert.equal(data.version, '9.9.9');
  assert.ok(data.endpoints.searchXml);

  const unknown = await app(request('/api/nope'));
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).code, 404);

  const healthAlias = await app(request('/healthz'));
  assert.equal(healthAlias.status, 200);
});
