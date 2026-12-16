// 运行时无关的 HTTP 入口：把 Web 标准 Request 转成歌词服务响应。
// 本地 Node 服务器、Cloudflare Pages Functions、Vercel Functions 共用。
import { createLyricsService } from './core/search.js';
import { formatSearchXml } from './core/format.js';

export const SERVICE_NAME = 'lrcservice';
export const SERVICE_VERSION = '1.0.0';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
  'Access-Control-Max-Age': '86400',
};

function withCors(headers = {}) {
  return { ...CORS_HEADERS, ...headers };
}

function textResponse(status, body, headers = {}) {
  return new Response(String(body ?? ''), {
    status,
    headers: withCors({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    }),
  });
}

function jsonResponse(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: withCors({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    }),
  });
}

function xmlResponse(body) {
  return new Response(body, {
    status: 200,
    headers: withCors({
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'no-store',
    }),
  });
}

function normalizePath(pathname) {
  const trimmed = String(pathname || '/').replace(/\/+$/, '');
  return trimmed || '/';
}

function firstParam(params, names) {
  for (const name of names) {
    const value = params.get(name);
    if (value !== null) return value;
  }
  return null;
}

/**
 * @param {object} [options]
 * @param {ReturnType<typeof createLyricsService>} [options.service]
 * @param {string} [options.version]
 */
export function createApp(options = {}) {
  const service = options.service || createLyricsService();
  const version = options.version || SERVICE_VERSION;

  return async function handleRequest(request) {
    const method = String(request.method || 'GET').toUpperCase();
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return textResponse(400, 'bad request');
    }
    const path = normalizePath(url.pathname);
    const isHead = method === 'HEAD';

    if (path === '/api/health' || path === '/healthz' || path === '/api') {
      const response = jsonResponse(200, {
        ok: true,
        service: SERVICE_NAME,
        version,
        endpoints: {
          searchXml: '/api/search/?Title=<歌名>&Artist=<歌手>',
          lyricsRaw: '/api/search/?id=<id>',
          json: 'append &format=json',
        },
      });
      return isHead ? new Response(null, { status: response.status, headers: response.headers }) : response;
    }

    if (path !== '/api/search') {
      return jsonResponse(404, { code: 404, error: 'not found' });
    }

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: withCors() });
    }
    if (method !== 'GET' && !isHead) {
      return jsonResponse(405, { code: 405, error: 'method not allowed' }, { Allow: 'GET, HEAD, OPTIONS' });
    }

    const params = url.searchParams;
    const jsonMode = /^(json)$/i.test(String(firstParam(params, ['format', 'output', 'type']) || '').trim());
    const wrap = (response) =>
      isHead ? new Response(null, { status: response.status, headers: response.headers }) : response;

    // ---- 下载歌词：/api/search/?id=<id>
    const idParam = firstParam(params, ['id']);
    if (idParam !== null && idParam.trim() !== '') {
      try {
        const result = await service.fetchLyrics(idParam.trim());
        if (jsonMode) {
          return wrap(jsonResponse(200, { code: 0, ...result }));
        }
        return wrap(textResponse(200, result.lrc));
      } catch (error) {
        const status = Number(error && error.status) || 500;
        const message = (error && error.message) || '歌词获取失败';
        if (jsonMode) return wrap(jsonResponse(status, { code: status, error: message }));
        return wrap(textResponse(status, message));
      }
    }

    // ---- 搜索歌词：/api/search/?Title=<歌名>&Artist=<歌手>
    const title = String(firstParam(params, ['Title', 'title', 'q', 's', 'keyword']) || '').trim();
    const artist = String(firstParam(params, ['Artist', 'artist']) || '').trim();
    const source = String(firstParam(params, ['source', 'sources']) || '').trim();

    if (!title) {
      const message = '缺少 Title 参数';
      return wrap(jsonMode ? jsonResponse(400, { code: 400, error: message }) : textResponse(400, message));
    }

    try {
      const outcome = await service.search({ title, artist, source });
      const results = Array.isArray(outcome && outcome.results) ? outcome.results : [];
      if (jsonMode) {
        return wrap(
          jsonResponse(200, {
            code: 0,
            query: { title, artist },
            sources: (outcome && outcome.sources) || [],
            results,
          }),
        );
      }
      return wrap(xmlResponse(formatSearchXml(results)));
    } catch (error) {
      const status = Number(error && error.status) || 500;
      const message = (error && error.message) || '搜索失败';
      return wrap(jsonMode ? jsonResponse(status, { code: status, error: message }) : textResponse(status, message));
    }
  };
}

export const defaultService = createLyricsService();
export const defaultHandleRequest = createApp({ service: defaultService });
