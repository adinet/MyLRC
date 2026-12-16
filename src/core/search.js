// 歌词服务编排：
//   1. 优先并发搜索 网易云 / QQ 音乐 / 酷狗，按歌名与歌手相关度过滤、排序、去重；
//   2. 仅当优先源全部无结果/不可用时，末位回退到千千（lyrics.qianqian.plus）；
//   3. 千千的原始歌词经常只有制作信息（作词/作曲/编曲）或纯音乐提示，没有实际歌词，
//      下载时由 hasActualLyrics 判定为“无有效歌词”返回 404。
// 备用源 ID 直接使用原始 ID 并前置源前缀（如 qq:0042QMDR1VzSsx），见 ids.js。
import { createQianqianProvider } from './providers/qianqian.js';
import { createNeteaseProvider } from './providers/netease.js';
import { createQQProvider } from './providers/qq.js';
import { createKugouProvider } from './providers/kugou.js';
import { encodeId, decodeId } from './ids.js';
import { cleanArtist, isNoLyricsTitle, normalizeText, relevance, similarity } from './match.js';
import {
  extractLrcTags,
  filterAttribution,
  hasActualLyrics,
  isValidLrc,
} from './text.js';

// 源优先级（末位为千千兜底）。`all` 合并结果时也按此顺序排列。
export const PREFERRED_PROVIDERS = ['netease', 'qq', 'kugou'];
export const LAST_RESORT_PROVIDER = 'qianqian';
export const ALL_PROVIDERS = [...PREFERRED_PROVIDERS, LAST_RESORT_PROVIDER];

const MIN_TITLE_SIMILARITY = 0.5;
const PER_PROVIDER_LIMIT = 8;
const MAX_RESULTS = 30;

export class LyricsServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'LyricsServiceError';
    this.status = status;
  }
}

function resolveSourceSpec(sourceParam) {
  const raw = String(sourceParam ?? '').trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'default') return { mode: 'auto', list: [] };
  if (raw === 'all' || raw === 'any') return { mode: 'list', list: [...ALL_PROVIDERS] };
  if (raw === 'fallback' || raw === 'backup' || raw === 'preferred') {
    return { mode: 'list', list: [...PREFERRED_PROVIDERS] };
  }
  const alias = (name) => {
    if (['qianqian', 'qqlyrics', 'last', 'last-resort', 'primary', 'main'].includes(name)) {
      return LAST_RESORT_PROVIDER;
    }
    if (['netease', '163', 'wangyiyun'].includes(name)) return 'netease';
    if (['qqmusic', 'qq'].includes(name)) return 'qq';
    if (['kugou', 'kg'].includes(name)) return 'kugou';
    return name;
  };
  const list = [];
  for (const token of raw.split(/[,\s|+]+/)) {
    const name = alias(token.trim());
    if (ALL_PROVIDERS.includes(name) && !list.includes(name)) list.push(name);
  }
  if (!list.length) return { mode: 'auto', list: [] };
  return { mode: 'list', list };
}

function toPublic(providerName, candidate) {
  // 千千沿用上游数字 ID；其它源使用 source:rawId 可读字符串，见 ids.js。
  const id =
    providerName === LAST_RESORT_PROVIDER
      ? String(candidate.rawId).trim()
      : encodeId(providerName, candidate.rawId, { title: candidate.title, artist: candidate.artist });
  return {
    id,
    title: candidate.title,
    artist: candidate.artist,
    source: providerName,
  };
}

function mapQianqian(rawList) {
  return rawList
    .filter((item) => item && /^\d+$/.test(String(item.rawId || '').trim()))
    .map((item) => toPublic(LAST_RESORT_PROVIDER, item));
}

function dedupeResults(entries, limit = Infinity) {
  const seenIds = new Set();
  const seenKeys = new Set();
  const out = [];
  for (const entry of entries) {
    if (!entry || seenIds.has(entry.id)) continue;
    const key = `${normalizeText(entry.title)}\u0001${normalizeText(entry.artist)}`;
    if (seenKeys.has(key)) continue;
    seenIds.add(entry.id);
    seenKeys.add(key);
    out.push({ id: entry.id, title: entry.title, artist: entry.artist, source: entry.source });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * @param {object} [options]
 * @param {Function} [options.fetchImpl] 可注入的 fetch 实现（测试用）
 * @param {number} [options.timeoutMs] 备用源请求超时
 * @param {object} [options.qianqian] 千千源选项覆盖
 */
export function createLyricsService(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
  const timeoutMs = options.timeoutMs ?? 5000;

  const providers = {
    qianqian: createQianqianProvider({ fetchImpl, ...(options.qianqian || {}) }),
    netease: createNeteaseProvider({ fetchImpl, timeoutMs }),
    qq: createQQProvider({ fetchImpl, timeoutMs }),
    kugou: createKugouProvider({ fetchImpl, timeoutMs }),
  };

  /** 千千源搜索（末位）：不参与相关度打分，保留上游原始顺序。 */
  async function runQianqian(title, artist) {
    const raw = await providers.qianqian.search({ title, artist });
    return mapQianqian(raw);
  }

  async function searchPreferredProvider(name, title, artist) {
    const provider = providers[name];
    let candidates;
    try {
      candidates = await provider.search({ title, artist });
    } catch (error) {
      return { results: [], error };
    }
    const scored = [];
    for (const candidate of candidates) {
      if (!candidate || !candidate.rawId || !candidate.title) continue;
      if (isNoLyricsTitle(candidate.title)) continue;
      const titleScore = similarity(title, candidate.title);
      if (titleScore < MIN_TITLE_SIMILARITY) continue;
      scored.push({
        candidate,
        score: relevance(title, artist, candidate),
        titleScore,
      });
    }
    scored.sort((a, b) => b.score - a.score || b.titleScore - a.titleScore);
    return {
      results: scored.slice(0, PER_PROVIDER_LIMIT).map((item) => ({
        ...item.candidate,
        score: item.score,
      })),
      error: null,
    };
  }

  /** 并发搜索优先源，按相关度排序（同分按源优先级）并去重；返回带内部 score 的条目。 */
  async function runPreferred(list, title, artist) {
    const settled = await Promise.all(
      list.map(async (name, index) => ({
        name,
        index,
        outcome: await searchPreferredProvider(name, title, artist),
      })),
    );
    const entries = [];
    for (const { name, index, outcome } of settled) {
      for (const item of outcome.results) {
        entries.push({
          id: encodeId(name, item.rawId, { title: item.title, artist: item.artist }),
          title: item.title,
          artist: item.artist,
          source: name,
          score: item.score,
          providerOrder: index,
        });
      }
    }
    entries.sort((a, b) => b.score - a.score || a.providerOrder - b.providerOrder);
    return entries;
  }

  /**
   * 搜索歌词。
   * @param {{title:string, artist?:string, source?:string}} query
   * @returns {Promise<{results:Array<{id:string,title:string,artist:string,source:string}>, sources:string[]}>}
   */
  async function search({ title, artist = '', source = '' } = {}) {
    const queryTitle = String(title ?? '').trim();
    const queryArtist = cleanArtist(artist);
    if (!queryTitle) return { results: [], sources: [] };

    const spec = resolveSourceSpec(source);

    if (spec.mode === 'auto') {
      const preferred = dedupeResults(
        await runPreferred(PREFERRED_PROVIDERS, queryTitle, queryArtist),
        MAX_RESULTS,
      );
      if (preferred.length) {
        return { results: preferred, sources: [...PREFERRED_PROVIDERS] };
      }
      // 优先源全部无结果/不可用：末位回退到千千。
      let lastResults = [];
      try {
        lastResults = await runQianqian(queryTitle, queryArtist);
      } catch {
        // 末位源也不可用，安全返回空列表。
      }
      return {
        results: dedupeResults(lastResults, MAX_RESULTS),
        sources: [...PREFERRED_PROVIDERS, LAST_RESORT_PROVIDER],
      };
    }

    const list = spec.list;
    const preferredList = list.filter((name) => name !== LAST_RESORT_PROVIDER);
    const includeQianqian = list.includes(LAST_RESORT_PROVIDER);

    const [preferredEntries, lastResults] = await Promise.all([
      preferredList.length ? runPreferred(preferredList, queryTitle, queryArtist) : Promise.resolve([]),
      includeQianqian ? runQianqian(queryTitle, queryArtist).catch(() => []) : Promise.resolve([]),
    ]);

    // 千千结果始终排在其它源之后，合并去重时已被优先源覆盖的同名条目会被丢弃。
    const merged = [...preferredEntries, ...lastResults];
    return {
      results: dedupeResults(merged, MAX_RESULTS),
      sources: list,
    };
  }

  /**
   * 按对外 ID 下载歌词。
   * @param {string} id 千千数字 ID 或 ids.js 编码后的备用源 ID
   * @returns {Promise<{id:string, source:string, lrc:string, title:string, artist:string}>}
   */
  async function fetchLyrics(id) {
    const normalizedId = String(id ?? '').trim();
    const decoded = decodeId(normalizedId);
    if (!decoded) {
      throw new LyricsServiceError(400, '无效的歌词 ID');
    }
    const provider = providers[decoded.provider];
    let raw;
    try {
      raw = await provider.fetchLyrics(decoded.raw, { title: decoded.title, artist: decoded.artist });
    } catch (error) {
      const wrapped = new LyricsServiceError(502, `${decoded.provider} 歌词源暂时不可用`);
      wrapped.cause = error;
      throw wrapped;
    }
    if (!raw || !String(raw).trim()) {
      throw new LyricsServiceError(404, '未找到歌词');
    }
    const lrc = filterAttribution(raw);
    if (!isValidLrc(lrc)) {
      throw new LyricsServiceError(404, '歌词内容无效（缺少时间轴）');
    }
    if (!hasActualLyrics(lrc)) {
      throw new LyricsServiceError(404, '该歌词只有制作信息或纯音乐提示，没有实际歌词');
    }
    const tags = extractLrcTags(lrc);
    return {
      id: normalizedId,
      source: decoded.provider,
      lrc,
      title: tags.title,
      artist: tags.artist,
    };
  }

  return {
    search,
    fetchLyrics,
    providers: ALL_PROVIDERS,
  };
}
