// 备用源：QQ 音乐（搜索 + 歌词歌词接口，参考 lrc_download / lrc-downloader）
import { DESKTOP_UA, fetchText } from '../http.js';
import { parseJsonLoose, xmlUnescape } from '../text.js';

export const QQ_SEARCH_URL = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp';
export const QQ_LYRIC_URL = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg';

const HEADERS = {
  'User-Agent': DESKTOP_UA,
  Referer: 'https://y.qq.com/',
  Cookie: 'uin=',
  Accept: 'application/json, text/plain, */*',
};

export function parseQQSearch(data) {
  const list = data && data.data && data.data.song && Array.isArray(data.data.song.list)
    ? data.data.song.list
    : [];
  const out = [];
  for (const song of list) {
    if (!song) continue;
    const rawId = String(song.songmid || song.mid || '').trim();
    if (!rawId) continue;
    const title = String(song.songname || song.title || song.name || '').trim();
    if (!title) continue;
    const artist = (song.singer || [])
      .map((item) => (item && item.name) || '')
      .filter(Boolean)
      .join(' / ');
    out.push({ rawId, title, artist });
  }
  return out;
}

export function parseQQLyric(data) {
  if (!data) return null;
  if (typeof data.retcode === 'number' && data.retcode !== 0) return null;
  const raw = data.lyric;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  // nobase64=1 时接口有时仍返回 HTML 实体（如 &#58;），统一还原。
  const text = xmlUnescape(raw).trim();
  return text || null;
}

export function createQQProvider(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
  const timeoutMs = options.timeoutMs ?? 5000;

  async function getJson(url) {
    const result = await fetchText(url, { fetchImpl, headers: HEADERS, timeoutMs });
    if (!result.ok) {
      const error = new Error(`qq: HTTP ${result.status}`);
      error.status = result.status;
      throw error;
    }
    const data = parseJsonLoose(result.text);
    if (!data) throw new Error('qq: 响应不是有效 JSON');
    return data;
  }

  return {
    name: 'qq',

    async search({ title, artist = '' }) {
      const keyword = [title, artist].filter(Boolean).join(' ');
      const url =
        `${QQ_SEARCH_URL}?w=${encodeURIComponent(keyword)}&n=20&p=1&format=json&inCharset=utf-8&outCharset=utf-8`;
      return parseQQSearch(await getJson(url));
    },

    async fetchLyrics(rawId) {
      const mid = String(rawId ?? '').trim();
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(mid)) return null;
      const url = `${QQ_LYRIC_URL}?songmid=${encodeURIComponent(mid)}&format=json&nobase64=1&g_tk=5381`;
      try {
        return parseQQLyric(await getJson(url));
      } catch (error) {
        if (error && error.status === 404) return null;
        throw error;
      }
    },
  };
}
