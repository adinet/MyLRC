// 通用 HTTP 获取：超时、原始字节、可注入 fetchImpl（便于测试与多运行时）。
import { decodeBytes } from './charset.js';

export const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// 与 Android 端一致的移动端浏览器 UA，用于千千源。
export const MOBILE_APP_UA =
  'Mozilla/5.0 (Linux; Android 11; CarMediaPlayer) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

export function sleep(ms) {
  if (!(ms > 0)) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * GET 原始字节。超时覆盖请求与读取响应体全过程。
 * @returns {Promise<{status:number, ok:boolean, headers:Headers, bytes:Uint8Array}>}
 */
export async function fetchBytes(url, options = {}) {
  const {
    fetchImpl = (...args) => globalThis.fetch(...args),
    headers = {},
    timeoutMs = 6000,
    method = 'GET',
  } = options;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method,
      headers,
      signal: controller.signal,
      redirect: 'follow',
    });
    const buffer = await response.arrayBuffer();
    return {
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      headers: response.headers,
      bytes: new Uint8Array(buffer),
    };
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error(`请求超时（${timeoutMs}ms）`);
      timeoutError.code = 'ETIMEDOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 读取 Set-Cookie 头（兼容有/无 Headers.getSetCookie 的运行时），返回每条 Cookie 原文。 */
export function extractSetCookies(headers) {
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') {
    const list = headers.getSetCookie();
    if (Array.isArray(list) && list.length) return list;
  }
  const combined = typeof headers.get === 'function' ? headers.get('set-cookie') : null;
  if (!combined) return [];
  // 多个 Set-Cookie 被合并成一个头时按“逗号 + 下一个 name=”切分；Expires 的逗号后是星期，不会误切。
  return String(combined)
    .split(/,(?=\s*[A-Za-z0-9_\-]+=)/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** GET 并按响应编码解码为文本。 */
export async function fetchText(url, options = {}) {
  const result = await fetchBytes(url, options);
  const contentType = result.headers.get('content-type') || '';
  return {
    status: result.status,
    ok: result.ok,
    headers: result.headers,
    text: decodeBytes(result.bytes, contentType),
    bytes: result.bytes,
  };
}
