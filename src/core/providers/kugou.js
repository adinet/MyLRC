// 备用源：酷狗音乐（mobilecdn 搜索 → krcs 候选 → lyrics.kugou.com 下载 base64 LRC）
// 注：mobilecdn.kugou.com 的 HTTPS 证书与域名不匹配，搜索接口使用 http（与参考仓库一致）。
import { DESKTOP_UA, fetchText } from '../http.js';
import { base64ToBytes, parseJsonLoose, stripBom } from '../text.js';
import { decodeBytes } from '../charset.js';
import { relevance } from '../match.js';

export const KUGOU_SEARCH_URL = 'http://mobilecdn.kugou.com/api/v3/search/song';
export const KUGOU_KRCS_URL = 'https://krcs.kugou.com/search';
export const KUGOU_DOWNLOAD_URL = 'https://lyrics.kugou.com/download';

const HEADERS = {
  'User-Agent': DESKTOP_UA,
  Referer: 'https://www.kugou.com/',
  Accept: 'application/json, text/plain, */*',
};

export function parseKugouSearch(data) {
  const info = data && data.data && Array.isArray(data.data.info) ? data.data.info : [];
  const out = [];
  for (const song of info) {
    if (!song) continue;
    const rawId = String(song.hash || '').trim();
    if (!rawId) continue;
    const title = String(song.songname || song.filename || '').trim();
    if (!title) continue;
    const artist = String(song.singername || '').trim();
    out.push({ rawId, title, artist });
  }
  return out;
}

/**
 * 从 krcs 候选里挑选歌词候选。
 * 酷狗按 hash 查询时可能混入无关候选（参考仓库实测如“June - Barcarole”），
 * 因此带歌名/歌手提示时用相似度二次校验，全部不像则返回 null（宁缺毋滥）。
 */
export function pickKugouCandidate(data, hint = {}) {
  const candidates = (data && Array.isArray(data.candidates) ? data.candidates : []).filter(
    (item) => item && item.id && item.accesskey,
  );
  if (!candidates.length) return null;
  const hintTitle = String(hint.title ?? '').trim();
  const hintArtist = String(hint.artist ?? '').trim();
  let chosen = candidates[0];
  if (hintTitle || hintArtist) {
    let best = null;
    candidates.forEach((item) => {
      const base = { title: String(item.song || ''), artist: String(item.singer || '') };
      const combined = hintTitle
        ? Math.max(relevance(hintTitle, hintArtist, base), relevance(hintTitle, '', base))
        : relevance(hintArtist, '', { title: base.artist, artist: '' });
      if (!best || combined > best.score) best = { item, score: combined };
    });
    if (!best || best.score < 0.3) return null;
    chosen = best.item;
  }
  return { id: String(chosen.id), accesskey: String(chosen.accesskey) };
}

/** 解码 lyrics.kugou.com/download 的响应（content 为 base64 的 UTF-8 LRC）。 */
export function parseKugouDownload(data) {
  if (!data) return null;
  if (typeof data.status === 'number' && data.status !== 200) return null;
  const content = data.content;
  if (typeof content !== 'string' || !content.trim()) return null;
  const bytes = base64ToBytes(content);
  if (!bytes || !bytes.length) return null;
  const text = stripBom(decodeBytes(bytes, 'text/plain; charset=utf-8'))
    .replace(/\r\n?/g, '\n')
    .trim();
  return text || null;
}

export function createKugouProvider(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
  const timeoutMs = options.timeoutMs ?? 5000;

  async function getJson(url) {
    const result = await fetchText(url, { fetchImpl, headers: HEADERS, timeoutMs });
    if (!result.ok) {
      const error = new Error(`kugou: HTTP ${result.status}`);
      error.status = result.status;
      throw error;
    }
    const data = parseJsonLoose(result.text);
    if (!data) throw new Error('kugou: 响应不是有效 JSON');
    return data;
  }

  return {
    name: 'kugou',

    async search({ title, artist = '' }) {
      const keyword = [title, artist].filter(Boolean).join(' ');
      const url = `${KUGOU_SEARCH_URL}?format=json&keyword=${encodeURIComponent(keyword)}&page=1&pagesize=20&showtype=1`;
      return parseKugouSearch(await getJson(url));
    },

    async fetchLyrics(rawId, hint = {}) {
      const hash = String(rawId ?? '').trim();
      if (!/^[0-9a-fA-F]{32}$/.test(hash)) return null;
      const krcsUrl = `${KUGOU_KRCS_URL}?ver=1&man=yes&client=mobi&keyword=&duration=&hash=${encodeURIComponent(hash)}`;
      let krcs;
      try {
        krcs = await getJson(krcsUrl);
      } catch (error) {
        if (error && error.status === 404) return null;
        throw error;
      }
      const candidate = pickKugouCandidate(krcs, hint);
      if (!candidate) return null;
      const downloadUrl =
        `${KUGOU_DOWNLOAD_URL}?ver=1&client=pc&fmt=lrc&charset=utf8` +
        `&id=${encodeURIComponent(candidate.id)}&accesskey=${encodeURIComponent(candidate.accesskey)}`;
      try {
        return parseKugouDownload(await getJson(downloadUrl));
      } catch (error) {
        if (error && error.status === 404) return null;
        throw error;
      }
    },
  };
}
