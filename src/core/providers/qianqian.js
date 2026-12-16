// 千千源（末位兜底）：lyrics.qianqian.plus（与 Android 端在线歌词匹配直接对接的原接口）
//   GET /api/search/?Title=<歌名>&Artist=<歌手> -> XML 列表
//   GET /api/search/?id=<id>                   -> 原始 LRC 文本
// 行为对齐 README：浏览器 UA、Accept-Encoding: identity、保存会话 Cookie、
// 遇到 403 挑战页自动重试（默认最多 3 次）、按 XML 声明/响应头探测编码。
import { extractSetCookies, fetchText, sleep, MOBILE_APP_UA } from '../http.js';
import { parseLrcListXml } from '../xml.js';

export const UPSTREAM_BASE = 'https://lyrics.qianqian.plus/api/search/';

const RETRYABLE_STATUS = new Set([403, 408, 425, 429, 500, 502, 503, 504]);

function isChallengePage(text) {
  const head = String(text ?? '').slice(0, 700).trim().toLowerCase();
  return (
    head.includes('window.location.href') ||
    head.startsWith('<html') ||
    head.startsWith('<!doctype html') ||
    head.startsWith('<script')
  );
}

function absorbCookies(headers, jar) {
  for (const raw of extractSetCookies(headers)) {
    const pair = String(raw).split(';')[0];
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (name) jar.set(name, value);
  }
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

/**
 * @param {object} [options]
 * @param {Function} [options.fetchImpl]
 * @param {number} [options.maxAttempts=3] 总尝试次数（含首次）
 * @param {number} [options.timeoutMs=4500] 单次请求超时
 * @param {number} [options.retryDelayMs=350] 首次重试等待；之后线性递增
 * @param {Map<string,string>} [options.cookieJar] 会话 Cookie 存储（跨请求复用）
 */
export function createQianqianProvider(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
  const maxAttempts = options.maxAttempts ?? 3;
  const timeoutMs = options.timeoutMs ?? 4500;
  const retryDelayMs = options.retryDelayMs ?? 350;
  const jar = options.cookieJar || new Map();

  async function request(url, kind) {
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const headers = {
        'User-Agent': options.userAgent || MOBILE_APP_UA,
        Accept: 'text/xml,text/plain,application/json,*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Accept-Encoding': 'identity',
      };
      if (jar.size) headers.Cookie = cookieHeader(jar);

      let result;
      try {
        result = await fetchText(url, { fetchImpl, headers, timeoutMs });
      } catch (error) {
        lastError = error;
        if (attempt < maxAttempts - 1) {
          await sleep(retryDelayMs * (attempt + 1));
          continue;
        }
        break;
      }

      absorbCookies(result.headers, jar);

      if (result.ok && !isChallengePage(result.text)) {
        return result.text;
      }

      if (result.ok) {
        lastError = new Error(`${kind}: 返回了挑战/错误页面`);
      } else {
        lastError = new Error(`${kind}: HTTP ${result.status}`);
        lastError.status = result.status;
        if (!RETRYABLE_STATUS.has(result.status)) break;
      }

      if (attempt < maxAttempts - 1) {
        await sleep(retryDelayMs * (attempt + 1));
      }
    }
    throw lastError || new Error(`${kind}: 请求失败`);
  }

  return {
    name: 'qianqian',

    /** @returns {Promise<Array<{rawId:string,title:string,artist:string}>>} */
    async search({ title, artist = '' }) {
      const url = `${UPSTREAM_BASE}?Title=${encodeURIComponent(title)}&Artist=${encodeURIComponent(artist)}`;
      const text = await request(url, 'search');
      return parseQianqianSearch(text);
    },

    /** @returns {Promise<string|null>} 原始 LRC 文本；无歌词返回 null */
    async fetchLyrics(rawId) {
      const id = String(rawId ?? '').trim();
      if (!/^\d+$/.test(id)) return null;
      let text;
      try {
        text = await request(`${UPSTREAM_BASE}?id=${id}`, 'lyrics');
      } catch (error) {
        if (error && (error.status === 404 || error.status === 400)) return null;
        throw error;
      }
      if (!text || isChallengePage(text)) return null;
      return text;
    },

    clearCookies() {
      jar.clear();
    },
  };
}

export function parseQianqianSearch(xml) {
  return parseLrcListXml(xml).map((item) => ({
    rawId: item.id,
    title: item.title,
    artist: item.artist,
  }));
}
