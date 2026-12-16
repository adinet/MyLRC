#!/usr/bin/env node
// 真实联网冒烟测试：启动本地服务并访问线上歌词源，验证兼容接口的完整链路。
// 用法：npm run live
import { once } from 'node:events';
import { createServer } from '../src/server.js';
import { parseLrcListXml } from '../src/core/xml.js';
import { hasActualLyrics } from '../src/core/text.js';

const server = createServer();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;
let failures = 0;

async function check(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    console.log(`✓ ${name} (${Date.now() - started}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    failures += 1;
    console.error(`✗ ${name}: ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const TITLE = '说好的幸福呢';
const ARTIST = '周杰伦';
const query = `Title=${encodeURIComponent(TITLE)}&Artist=${encodeURIComponent(ARTIST)}`;
const PREFERRED = ['netease', 'qq', 'kugou'];

let defaultResults = [];
let qianqianFirstId = '';

try {
  await check('GET /api/health', async () => {
    const response = await fetch(`${base}/api/health`);
    const data = await response.json();
    assert(response.status === 200 && data.ok === true, 'health not ok');
    return `${data.service} v${data.version}`;
  });

  await check('默认搜索优先返回网易云/QQ/酷狗结果（XML 与上游同构）', async () => {
    const response = await fetch(`${base}/api/search/?${query}`);
    const text = await response.text();
    assert(response.status === 200, `HTTP ${response.status}`);
    assert(/application\/xml/.test(response.headers.get('content-type') || ''), 'content-type not xml');
    assert(text.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'), 'missing xml declaration');
    const results = parseLrcListXml(text);
    assert(results.length > 0, 'no results');
    assert(results.every((item) => /^(?:\d+|(?:netease|qq|kugou):[\w:-]+)$/.test(item.id)), 'invalid id format');
    assert(results[0].title.includes(TITLE), `unexpected first title: ${results[0].title}`);
    return `${results.length} 条，首条 id=${results[0].id}`;
  });

  await check('Accept 含 application/json 时仍返回 XML（不破坏原客户端）', async () => {
    const response = await fetch(`${base}/api/search/?${query}`, {
      headers: { Accept: 'text/xml,text/plain,application/json,*/*' },
    });
    const text = await response.text();
    assert(/application\/xml/.test(response.headers.get('content-type') || ''), 'content-type not xml');
    assert(text.startsWith('<?xml'), 'body is not xml');
    return `${text.length} bytes`;
  });

  await check('默认 JSON 搜索不查询千千（优先源已有结果）', async () => {
    const response = await fetch(`${base}/api/search/?${query}&format=json`);
    const data = await response.json();
    assert(data.code === 0, `code=${data.code}`);
    defaultResults = data.results || [];
    assert(defaultResults.length > 0, 'empty results');
    assert(PREFERRED.includes(defaultResults[0].source), `first source=${defaultResults[0].source}`);
    assert(defaultResults.every((item) => item.source !== 'qianqian'), 'qianqian should not be queried when preferred has hits');
    return `${defaultResults.length} 条，首条 ${defaultResults[0].source} · ${defaultResults[0].title} / ${defaultResults[0].artist}`;
  });

  await check('默认首条结果下载 LRC 成功且为实际歌词', async () => {
    const top = defaultResults[0];
    const response = await fetch(`${base}/api/search/?id=${encodeURIComponent(top.id)}`);
    const text = await response.text();
    assert(response.status === 200, `HTTP ${response.status}: ${text.slice(0, 80)}`);
    assert(/text\/plain/.test(response.headers.get('content-type') || ''), 'content-type not text/plain');
    assert(/\[\d{1,3}:\d{1,2}[.:]\d{1,3}\]/.test(text), 'no timestamps in lrc');
    assert(hasActualLyrics(text), 'lrc has no actual lyric lines');
    return `${text.length} chars · ${top.source}`;
  });

  await check('显式 source=qianqian 仍按原接口返回列表并可按 ID 下载', async () => {
    const search = await fetch(`${base}/api/search/?${query}&source=qianqian&format=json`);
    const data = await search.json();
    assert(search.status === 200 && data.code === 0, `search failed: ${search.status}`);
    const results = data.results || [];
    assert(results.length > 0, 'no qianqian results');
    assert(results.every((item) => item.source === 'qianqian'), 'unexpected source in qianqian-only mode');
    assert(results.every((item) => /^\d+$/.test(item.id)), 'qianqian ids must be digits');
    qianqianFirstId = results[0].id;

    const lyricRes = await fetch(`${base}/api/search/?id=${encodeURIComponent(qianqianFirstId)}&format=json`);
    const lyric = await lyricRes.json();
    assert(lyricRes.status === 200, `HTTP ${lyricRes.status}: ${lyric.error || ''}`);
    assert(hasActualLyrics(lyric.lrc), 'qianqian lrc is not actual lyrics');
    assert(!lyric.lrc.includes('本歌词由') && !lyric.lrc.includes('来源于网络'), 'attribution not filtered');
    return `${results.length} 条，首条 id=${qianqianFirstId}（${lyric.title}）`;
  });

  await check('source=all 时千千结果排在所有其它源之后', async () => {
    const response = await fetch(`${base}/api/search/?${query}&source=all&format=json`);
    const data = await response.json();
    const results = data.results || [];
    assert(results.length > 0, 'empty results');
    assert(data.sources.join(',') === 'netease,qq,kugou,qianqian', `sources=${data.sources}`);
    const firstQianqian = results.findIndex((item) => item.source === 'qianqian');
    if (firstQianqian >= 0) {
      assert(results.slice(firstQianqian).every((item) => item.source === 'qianqian'), 'qianqian result appears before other sources');
    }
    assert(results[0].source !== 'qianqian', 'qianqian must not lead');
    return `${results.length} 条，千千条目 ${firstQianqian >= 0 ? results.length - firstQianqian : 0} 条`;
  });

  let fallbackResults = [];
  await check('仅优先源（网易云 / QQ / 酷狗）搜索与可读原始 ID', async () => {
    const response = await fetch(`${base}/api/search/?${query}&source=fallback&format=json`);
    const data = await response.json();
    fallbackResults = data.results || [];
    assert(fallbackResults.length > 0, 'no fallback results');
    assert(fallbackResults.every((item) => item.id.startsWith(`${item.source}:`)), 'fallback id missing source prefix');
    const sources = new Set(fallbackResults.map((item) => item.source));
    for (const name of PREFERRED) {
      assert(sources.has(name), `missing provider ${name}`);
    }
    return `${fallbackResults.length} 条，来源 ${[...sources].join('/')}`;
  });

  await check('各优先源按可读 ID 下载 LRC（每个源至少一条成功）', async () => {
    const summary = [];
    for (const source of PREFERRED) {
      const candidates = fallbackResults.filter((item) => item.source === source).slice(0, 6);
      let ok = false;
      let lastError = '';
      for (const item of candidates) {
        const response = await fetch(`${base}/api/search/?id=${encodeURIComponent(item.id)}&format=json`);
        const data = await response.json().catch(() => null);
        if (response.status === 200 && data && data.lrc && hasActualLyrics(data.lrc)) {
          summary.push(`${source}:${data.lrc.length}字`);
          ok = true;
          break;
        }
        lastError = data && data.error ? data.error : `HTTP ${response.status}`;
      }
      assert(ok, `${source} 全部候选下载失败（最后错误：${lastError}）`);
    }
    return summary.join('，');
  });

  await check('错误处理：无效 ID / 缺少歌名', async () => {
    const badId = await fetch(`${base}/api/search/?id=abc`);
    assert(badId.status === 400, `bad id HTTP ${badId.status}`);
    const noTitle = await fetch(`${base}/api/search/?Artist=周杰伦`);
    assert(noTitle.status === 400, `no title HTTP ${noTitle.status}`);
    return '400 / 400';
  });

  await check('Web 搜索页可访问', async () => {
    const response = await fetch(`${base}/`);
    const html = await response.text();
    assert(response.status === 200 && html.includes('歌词检索'), 'index page missing');
    return `${html.length} bytes`;
  });
} finally {
  server.close();
  await once(server, 'close');
}

if (failures > 0) {
  console.error(`\n${failures} 项检查失败`);
  process.exit(1);
}
console.log('\n全部联网检查通过');
