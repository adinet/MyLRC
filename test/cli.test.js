import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectMusicFiles, parseArgs, runBatch } from '../src/cli.js';

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'lrc-cli-'));
}

test('parseArgs parses flags, values and defaults', () => {
  const defaults = parseArgs([]);
  assert.equal(defaults.target, '.');
  assert.equal(defaults.recursive, false);
  assert.equal(defaults.force, false);
  assert.equal(defaults.threshold, 0.6);
  assert.equal(defaults.concurrency, 3);
  assert.equal(defaults.baseUrl, (process.env.LRC_API_BASE || 'http://127.0.0.1:8787').replace(/\/+$/, ''));

  const opts = parseArgs([
    'D:\\Music', '-r', '--force', '--dry-run', '--base-url', 'https://lrc.example.dev/',
    '--source', 'fallback', '--threshold', '0.75', '--concurrency', '4', '--timeout', '9000',
  ]);
  assert.equal(opts.target, 'D:\\Music');
  assert.equal(opts.recursive, true);
  assert.equal(opts.force, true);
  assert.equal(opts.dryRun, true);
  assert.equal(opts.baseUrl, 'https://lrc.example.dev');
  assert.equal(opts.source, 'fallback');
  assert.equal(opts.threshold, 0.75);
  assert.equal(opts.concurrency, 4);
  assert.equal(opts.timeoutMs, 9000);

  assert.throws(() => parseArgs(['--bogus']), /未知参数/);
  assert.throws(() => parseArgs(['--threshold', '2']), /threshold/);
  assert.throws(() => parseArgs(['--base-url']), /缺少取值/);
  assert.equal(parseArgs(['--help']).help, true);
});

test('collectMusicFiles filters hidden/system files and honours recursion', async () => {
  const dir = await makeTempDir();
  try {
    await fs.mkdir(path.join(dir, 'sub'));
    await fs.mkdir(path.join(dir, '.hidden'));
    await fs.mkdir(path.join(dir, 'Android'));
    for (const name of ['a.mp3', '.secret.mp3', '._junk.mp3', 'note.txt', 'sub/b.flac', '.hidden/c.mp3', 'Android/d.mp3']) {
      await fs.writeFile(path.join(dir, name), 'x');
    }
    const flat = await collectMusicFiles(dir, false);
    assert.deepEqual(flat.map((f) => path.basename(f)), ['a.mp3']);
    const deep = await collectMusicFiles(dir, true);
    assert.deepEqual(
      deep.map((f) => path.relative(dir, f).split(path.sep).join('/')),
      ['a.mp3', 'sub/b.flac'],
    );
    const single = await collectMusicFiles(path.join(dir, 'sub', 'b.flac'), false);
    assert.deepEqual(single, [path.join(dir, 'sub', 'b.flac')]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('runBatch downloads matched lyrics via the HTTP API and respects existing files', async () => {
  const dir = await makeTempDir();
  const calls = [];
  const fakeFetch = async (url) => {
    const parsed = new URL(url);
    calls.push(url);
    const title = (parsed.searchParams.get('Title') || '').trim();
    const artist = (parsed.searchParams.get('Artist') || '').trim();
    const json = (payload, status = 200) => new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
    if (parsed.searchParams.has('id')) {
      const id = parsed.searchParams.get('id');
      if (id === '541335') {
        return json({ code: 0, id, source: 'qianqian', lrc: '[ti:说好的幸福呢]\n[00:22.62]妳的回話凌亂著 在這個時刻', title: '说好的幸福呢', artist: '周杰伦' });
      }
      if (id === '9001') {
        return json({ code: 0, id, source: 'qianqian', lrc: '[ti:晴天]\n[00:00.00]故事的小黄花', title: '晴天', artist: '周杰伦' });
      }
      return json({ code: 404, error: '未找到歌词' }, 404);
    }
    if (title === '说好的幸福呢' && artist === '周杰伦') {
      return json({
        code: 0,
        results: [
          { id: '541335', title: '说好的幸福呢', artist: '周杰伦', source: 'qianqian' },
          { id: '777', title: '完全无关', artist: '其他人', source: 'netease' },
        ],
      });
    }
    if (title === '晴天') {
      return json({ code: 0, results: [{ id: '9001', title: '晴天', artist: '周杰伦', source: 'qianqian' }] });
    }
    return json({ code: 0, results: [] });
  };

  try {
    await fs.mkdir(path.join(dir, '伍佰'));
    await fs.writeFile(path.join(dir, '周杰伦 - 说好的幸福呢.mp3'), 'fake');
    await fs.writeFile(path.join(dir, '伍佰', '伍佰 - 浪人情歌.flac'), 'fake');
    await fs.writeFile(path.join(dir, '伍佰', '伍佰 - 浪人情歌.lrc'), 'EXISTING');
    await fs.writeFile(path.join(dir, '晴天.mp3'), 'fake');
    await fs.writeFile(path.join(dir, '追梦赤子心 - 不存在.mp3'), 'fake');
    await fs.writeFile(path.join(dir, 'readme.txt'), 'ignore me');

    const logs = [];
    const opts = {
      target: dir,
      recursive: true,
      force: false,
      dryRun: false,
      baseUrl: 'http://fake.local',
      source: '',
      threshold: 0.6,
      concurrency: 2,
      timeoutMs: 2000,
    };
    const { stats, results } = await runBatch(opts, { fetchImpl: fakeFetch, log: (...args) => logs.push(args.join(' ')) });

    assert.deepEqual(stats, { total: 4, ok: 2, skipped: 1, notFound: 1, failed: 0 });
    assert.equal(results.length, 4);

    const saved = await fs.readFile(path.join(dir, '周杰伦 - 说好的幸福呢.lrc'), 'utf8');
    assert.ok(saved.includes('[00:22.62]妳的回話凌亂著 在這個時刻'));
    const savedSingle = await fs.readFile(path.join(dir, '晴天.lrc'), 'utf8');
    assert.ok(savedSingle.includes('故事的小黄花'));
    // 已存在的歌词不被覆盖
    assert.equal(await fs.readFile(path.join(dir, '伍佰', '伍佰 - 浪人情歌.lrc'), 'utf8'), 'EXISTING');
    // 未找到的不生成文件；非音频与无关结果不处理
    await assert.rejects(() => fs.access(path.join(dir, '追梦赤子心 - 不存在.lrc')));
    await assert.rejects(() => fs.access(path.join(dir, 'readme.lrc')));
    // 临时文件已清理
    const names = await fs.readdir(dir);
    assert.ok(!names.some((name) => name.includes('.tmp-')));
    // 请求中都带 format=json，且使用参考的搜索参数
    assert.ok(calls.some((url) => url.includes('/api/search/?Title=') && url.includes('&format=json')));
    assert.ok(calls.some((url) => url.includes('id=541335')));
    assert.ok(logs.join('\n').includes('完成：成功 2，跳过 1，未找到 1，失败 0'));

    // 第二次运行：已有 .lrc 的跳过
    const second = await runBatch(opts, { fetchImpl: fakeFetch, log: () => {} });
    assert.equal(second.stats.skipped, 3);
    assert.equal(second.stats.ok, 0);
    assert.equal(second.stats.notFound, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('runBatch reports failures when service is unreachable and dry-run writes nothing', async () => {
  const dir = await makeTempDir();
  try {
    await fs.writeFile(path.join(dir, '周杰伦 - 晴天.mp3'), 'fake');
    const failingFetch = async () => {
      throw new TypeError('fetch failed');
    };
    const opts = {
      target: dir,
      recursive: false,
      force: false,
      dryRun: false,
      baseUrl: 'http://127.0.0.1:1',
      source: '',
      threshold: 0.5,
      concurrency: 1,
      timeoutMs: 1000,
    };
    const failed = await runBatch(opts, { fetchImpl: failingFetch, log: () => {} });
    assert.equal(failed.stats.failed, 1);
    assert.match(failed.results[0].error, /无法连接歌词服务/);

    const workingFetch = async (url) => {
      if (url.includes('id=')) {
        return new Response(JSON.stringify({ code: 0, lrc: '[00:00.00]晴天', source: 'qianqian', title: '晴天', artist: '周杰伦' }), { status: 200 });
      }
      return new Response(JSON.stringify({ results: [{ id: '9001', title: '晴天', artist: '周杰伦', source: 'qianqian' }] }), { status: 200 });
    };
    const dry = await runBatch({ ...opts, dryRun: true }, { fetchImpl: workingFetch, log: () => {} });
    assert.equal(dry.stats.ok, 1);
    await assert.rejects(() => fs.access(path.join(dir, '周杰伦 - 晴天.lrc')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
