import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Cloudflare Pages Functions adapter forwards to the unified handler', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'functions', 'api', '[[path]].js')).href);
  assert.equal(typeof mod.onRequest, 'function');
  const response = await mod.onRequest({ request: new Request('https://lrc.example.pages.dev/api/health') });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.service, 'lrcservice');

  const notFound = await mod.onRequest({ request: new Request('https://lrc.example.pages.dev/api/nope') });
  assert.equal(notFound.status, 404);
});

test('Cloudflare Workers static-assets adapter routes /api to handler and assets to ASSETS', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'worker.js')).href);
  assert.equal(typeof mod.default.fetch, 'function');
  const env = {
    ASSETS: {
      fetch: async (request) => new Response(`asset:${new URL(request.url).pathname}`, { status: 200 }),
    },
  };

  const health = await mod.default.fetch(new Request('https://lrc.example.workers.dev/api/health'), env);
  assert.equal(health.status, 200);
  const data = await health.json();
  assert.equal(data.ok, true);
  assert.equal(data.service, 'lrcservice');

  const notFound = await mod.default.fetch(new Request('https://lrc.example.workers.dev/api/nope'), env);
  assert.equal(notFound.status, 404);

  const staticAsset = await mod.default.fetch(new Request('https://lrc.example.workers.dev/'), env);
  assert.equal(await staticAsset.text(), 'asset:/');

  // 没有 ASSETS 绑定时非 API 请求返回 404，而不是抛错
  const noAssets = await mod.default.fetch(new Request('https://lrc.example.workers.dev/'), {});
  assert.equal(noAssets.status, 404);
});

test('Vercel adapter converts Node request/response and handles trailing slash rewrite target', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'api', 'search.js')).href);
  assert.equal(typeof mod.default, 'function');

  function invoke(url) {
    const state = { statusCode: 0, headers: {}, body: '' };
    const req = {
      method: 'GET',
      url,
      headers: { host: 'lrc.example.vercel.app', 'x-forwarded-proto': 'https' },
    };
    const res = {
      set statusCode(value) { state.statusCode = value; },
      get statusCode() { return state.statusCode; },
      setHeader(key, value) { state.headers[key.toLowerCase()] = value; },
      end(body) { state.body = body ? Buffer.from(body).toString('utf8') : ''; },
    };
    return mod.default(req, res).then(() => state);
  }

  const health = await invoke('/api/health');
  assert.equal(health.statusCode, 200);
  assert.match(health.headers['content-type'], /application\/json/);
  assert.equal(JSON.parse(health.body).ok, true);

  const invalidId = await invoke('/api/search/?id=abc&format=json');
  assert.equal(invalidId.statusCode, 400);
  const payload = JSON.parse(invalidId.body);
  assert.equal(payload.code, 400);
  assert.equal(payload.error, '无效的歌词 ID');

  const rawInvalid = await invoke('/api/search/?id=abc');
  assert.equal(rawInvalid.statusCode, 400);
  assert.equal(rawInvalid.body, '无效的歌词 ID');
  assert.equal(rawInvalid.headers['access-control-allow-origin'], '*');
});
