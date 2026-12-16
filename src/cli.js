#!/usr/bin/env node
// 一键歌词脚本：扫描音乐目录，调用本服务的 /api/search/ 接口匹配并写入同名 .lrc。
// 参考 lrc-downloader / lrc_download 的批量下载用法，匹配与打分复用 core/match.js。
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { AUDIO_EXTS, parseTrackNameVariants, relevance } from './core/match.js';

const SOURCE_LABELS = {
  qianqian: '千千',
  netease: '网易云',
  qq: 'QQ音乐',
  kugou: '酷狗',
};

const USAGE = `用法: node src/cli.js <音乐目录|单个音乐文件> [选项]

选项:
  -r, --recursive        递归处理子目录
  -f, --force            覆盖已存在的同名 .lrc（默认跳过）
      --dry-run          只搜索匹配，不写入文件
      --base-url <url>   歌词服务地址（默认 http://127.0.0.1:8787，或环境变量 LRC_API_BASE）
      --source <name>    透传给服务的 source 参数：auto | all | fallback | qianqian | netease,qq,kugou
      --threshold <0-1>  最低匹配分数，默认 0.6
      --concurrency <n>  并发处理文件数，默认 3
      --timeout <ms>     单次接口请求超时，默认 20000
  -h, --help             显示帮助

示例:
  npm start
  node src/cli.js "D:\\Music" -r
  node src/cli.js "D:\\Music" -r --force --source auto --base-url https://your-lrc.pages.dev
`;

export function parseArgs(argv) {
  const opts = {
    target: '',
    recursive: false,
    force: false,
    dryRun: false,
    baseUrl: process.env.LRC_API_BASE || 'http://127.0.0.1:8787',
    source: '',
    threshold: 0.6,
    concurrency: 3,
    timeoutMs: 20000,
    help: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`参数 ${arg} 缺少取值`);
      i += 1;
      return argv[i];
    };
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '-r' || arg === '--recursive') opts.recursive = true;
    else if (arg === '-f' || arg === '--force') opts.force = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--base-url') opts.baseUrl = next();
    else if (arg === '--source') opts.source = next();
    else if (arg === '--threshold') opts.threshold = Number(next());
    else if (arg === '--concurrency') opts.concurrency = Math.max(1, Math.floor(Number(next())));
    else if (arg === '--timeout') opts.timeoutMs = Math.max(500, Number(next()));
    else if (arg.startsWith('-')) throw new Error(`未知参数: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length) opts.target = positional[0];
  if (!opts.target && !opts.help) opts.target = '.';
  if (!Number.isFinite(opts.threshold) || opts.threshold < 0 || opts.threshold > 1) {
    throw new Error('--threshold 应为 0~1 之间的数字');
  }
  if (!Number.isFinite(opts.concurrency) || opts.concurrency < 1) throw new Error('--concurrency 应为正整数');
  if (!Number.isFinite(opts.timeoutMs)) throw new Error('--timeout 应为毫秒数');
  opts.baseUrl = String(opts.baseUrl || '').replace(/\/+$/, '');
  return opts;
}

function isAudioFile(name) {
  return AUDIO_EXTS.has(path.extname(name).toLowerCase());
}

/** 列出目标目录/文件下的音乐文件（跳过隐藏文件、._ 资源分叉、系统目录）。 */
export async function collectMusicFiles(target, recursive = false) {
  const resolved = path.resolve(target);
  const stat = await fs.stat(resolved);
  if (stat.isFile()) return isAudioFile(resolved) ? [resolved] : [];
  const out = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const entry of entries) {
      const name = entry.name;
      if (name.startsWith('.')) continue;
      const full = path.join(dir, name);
      if (entry.isDirectory()) {
        if (!recursive) continue;
        if (name === 'Android' || name === 'LOST.DIR' || name === '$RECYCLE.BIN' || name === 'System Volume Information') {
          continue;
        }
        await walk(full);
      } else if (entry.isFile() && !name.startsWith('._') && isAudioFile(name)) {
        out.push(full);
      }
    }
  }
  await walk(resolved);
  return out;
}

async function fetchJson(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
    } catch (error) {
      const wrapped = new Error(
        error && error.name === 'AbortError' ? `请求超时（${timeoutMs}ms）` : '无法连接歌词服务，请确认已启动 npm start 或 --base-url 正确',
      );
      wrapped.cause = error;
      throw wrapped;
    }
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!response.ok) {
      const error = new Error((data && data.error) || `HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    if (!data) throw new Error('接口返回不是有效 JSON');
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function buildSearchUrl(baseUrl, title, artist, source) {
  let url = `${baseUrl}/api/search/?Title=${encodeURIComponent(title)}&Artist=${encodeURIComponent(artist)}&format=json`;
  if (source) url += `&source=${encodeURIComponent(source)}`;
  return url;
}

async function writeFileAtomic(filePath, content) {
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now().toString(36)}`;
  try {
    await fs.writeFile(tmp, content, 'utf8');
    await fs.rename(tmp, filePath);
  } catch (error) {
    try {
      await fs.rm(tmp, { force: true });
    } catch {
      // ignore cleanup failure
    }
    throw error;
  }
}

export async function processFile(file, opts, deps = {}) {
  const fetchImpl = deps.fetchImpl || ((...args) => globalThis.fetch(...args));
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  const lrcPath = path.join(path.dirname(file), `${stem}.lrc`);

  if (!opts.force) {
    try {
      await fs.access(lrcPath);
      return { file, lrcPath, status: 'skipped' };
    } catch {
      // 不存在同名歌词，继续。
    }
  }

  const variants = parseTrackNameVariants(stem);
  const candidateMap = new Map();
  const searchErrors = [];
  let bestScore = 0;

  for (const variant of variants) {
    let data;
    try {
      data = await fetchJson(
        fetchImpl,
        buildSearchUrl(opts.baseUrl, variant.title, variant.artist, opts.source),
        opts.timeoutMs,
      );
    } catch (error) {
      searchErrors.push(error.message);
      if (error && error.status === 400) break;
      continue;
    }
    const results = Array.isArray(data.results) ? data.results : [];
    for (const result of results) {
      if (!result || !result.id) continue;
      const score = relevance(variant.title, variant.artist, { title: result.title, artist: result.artist });
      const existing = candidateMap.get(result.id);
      if (!existing || score > existing.score) {
        candidateMap.set(result.id, { ...result, score });
      }
      if (score > bestScore) bestScore = score;
    }
    if (bestScore >= 0.92) break;
  }

  const candidates = [...candidateMap.values()]
    .filter((item) => item.score >= opts.threshold)
    .sort((a, b) => b.score - a.score);

  if (!candidates.length) {
    if (searchErrors.length === variants.length) {
      return { file, lrcPath, status: 'failed', error: searchErrors[searchErrors.length - 1] };
    }
    return { file, lrcPath, status: 'notFound', bestScore };
  }

  let lastError = '';
  for (const candidate of candidates.slice(0, 3)) {
    let data;
    try {
      data = await fetchJson(
        fetchImpl,
        `${opts.baseUrl}/api/search/?id=${encodeURIComponent(candidate.id)}&format=json`,
        opts.timeoutMs,
      );
    } catch (error) {
      lastError = error.message;
      if (error && error.status === 400) break;
      continue;
    }
    if (!data.lrc || !String(data.lrc).trim()) {
      lastError = '返回歌词为空';
      continue;
    }
    if (!opts.dryRun) {
      try {
        await writeFileAtomic(lrcPath, data.lrc);
      } catch (error) {
        return { file, lrcPath, status: 'failed', error: `写入失败: ${error.message}` };
      }
    }
    return {
      file,
      lrcPath,
      status: 'ok',
      source: data.source || candidate.source,
      score: candidate.score,
      matchedTitle: data.title || candidate.title,
      matchedArtist: data.artist || candidate.artist,
    };
  }
  return { file, lrcPath, status: 'failed', error: lastError || '歌词下载失败' };
}

/**
 * 批量处理。
 * @returns {Promise<{files:string[], results:object[], stats:{total:number,ok:number,skipped:number,notFound:number,failed:number}}>}
 */
export async function runBatch(opts, deps = {}) {
  const log = deps.log || ((...args) => console.log(...args));
  const fetchImpl = deps.fetchImpl || ((...args) => globalThis.fetch(...args));
  const files = await collectMusicFiles(opts.target, opts.recursive);
  const results = new Array(files.length);
  const stats = { total: files.length, ok: 0, skipped: 0, notFound: 0, failed: 0 };

  if (!files.length) {
    log(`未在 ${path.resolve(opts.target)} 找到音乐文件。`);
    return { files, results: [], stats };
  }

  log(`共 ${files.length} 个音乐文件待处理${opts.recursive ? '（含子目录）' : ''}，服务地址 ${opts.baseUrl}`);
  let cursor = 0;
  let finished = 0;
  const total = files.length;

  async function worker() {
    while (cursor < total) {
      const index = cursor;
      cursor += 1;
      const file = files[index];
      const rel = path.relative(process.cwd(), file) || file;
      let result;
      try {
        result = await processFile(file, opts, { fetchImpl });
      } catch (error) {
        result = { file, lrcPath: file.replace(/\.[^.]+$/, '.lrc'), status: 'failed', error: error.message };
      }
      results[index] = result;
      stats[result.status] += 1;
      finished += 1;
      const prefix = `[${finished}/${total}] ${rel}`;
      if (result.status === 'ok') {
        const label = SOURCE_LABELS[result.source] || result.source || '未知源';
        log(`${prefix}\n  ✓ ${result.matchedTitle} / ${result.matchedArtist}  [${label}] 匹配度 ${result.score.toFixed(2)}${opts.dryRun ? '（演练，未写文件）' : ''}`);
      } else if (result.status === 'skipped') {
        log(`${prefix}\n  - 跳过（已存在同名 .lrc）`);
      } else if (result.status === 'notFound') {
        log(`${prefix}\n  ✗ 未找到匹配歌词${result.bestScore ? `（最高分 ${result.bestScore.toFixed(2)}）` : ''}`);
      } else {
        log(`${prefix}\n  ! 失败: ${result.error}`);
      }
    }
  }

  const workers = Array.from({ length: Math.min(opts.concurrency, total) }, () => worker());
  await Promise.all(workers);

  log(
    `完成：成功 ${stats.ok}，跳过 ${stats.skipped}，未找到 ${stats.notFound}，失败 ${stats.failed}`,
  );
  return { files, results, stats };
}

async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    console.error(`参数错误: ${error.message}\n`);
    console.error(USAGE);
    return 2;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const { stats } = await runBatch(opts);
    return stats.failed > 0 ? 1 : 0;
  } catch (error) {
    console.error(`执行失败: ${error.message}`);
    return 1;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().then((code) => {
    process.exitCode = code;
  });
}
