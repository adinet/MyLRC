// 备用源：网易云音乐（参考 lrc-downloader / lrc_download 的公开网页接口用法）
import { DESKTOP_UA, fetchText } from '../http.js';
import { parseJsonLoose } from '../text.js';

export const NETEASE_SEARCH_URL = 'https://music.163.com/api/cloudsearch/pc';
export const NETEASE_LYRIC_URL = 'https://music.163.com/api/song/lyric';

const HEADERS = {
  'User-Agent': DESKTOP_UA,
  Referer: 'https://music.163.com/',
  Accept: 'application/json, text/plain, */*',
};

export function parseNeteaseSearch(data) {
  const songs = data && data.result && Array.isArray(data.result.songs)
    ? data.result.songs
    : data && Array.isArray(data.songs)
      ? data.songs
      : [];
  const out = [];
  for (const song of songs) {
    if (!song || song.id === undefined || song.id === null) continue;
    const rawId = String(song.id).trim();
    if (!rawId) continue;
    const artists = (song.ar || song.artists || [])
      .map((item) => (item && item.name) || '')
      .filter(Boolean)
      .join(' / ');
    const title = String(song.name || song.title || '').trim();
    if (!title) continue;
    out.push({ rawId, title, artist: artists });
  }
  return out;
}

export function parseNeteaseLyric(data) {
  if (!data || data.nolyric === true) return null;
  const lrc = (data.lrc && data.lrc.lyric) || data.lyric || '';
  const text = typeof lrc === 'string' ? lrc.trim() : '';
  return text || null;
}

export function createNeteaseProvider(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
  const timeoutMs = options.timeoutMs ?? 5000;

  async function getJson(url) {
    const result = await fetchText(url, { fetchImpl, headers: HEADERS, timeoutMs });
    if (!result.ok) {
      const error = new Error(`netease: HTTP ${result.status}`);
      error.status = result.status;
      throw error;
    }
    const data = parseJsonLoose(result.text);
    if (!data) throw new Error('netease: 响应不是有效 JSON');
    return data;
  }

  return {
    name: 'netease',

    async search({ title, artist = '' }) {
      const keyword = [title, artist].filter(Boolean).join(' ');
      const url = `${NETEASE_SEARCH_URL}?s=${encodeURIComponent(keyword)}&type=1&limit=20&offset=0`;
      return parseNeteaseSearch(await getJson(url));
    },

    async fetchLyrics(rawId) {
      const id = String(rawId ?? '').trim();
      if (!/^\d+$/.test(id)) return null;
      const url = `${NETEASE_LYRIC_URL}?id=${id}&lv=-1&kv=-1&tv=-1`;
      try {
        return parseNeteaseLyric(await getJson(url));
      } catch (error) {
        if (error && error.status === 404) return null;
        throw error;
      }
    },
  };
}
