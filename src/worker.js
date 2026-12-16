// Serverless 统一入口：Cloudflare Workers（含静态资源）与 Pages Functions 共用。
import { defaultHandleRequest } from './app.js';

export function handleRequest(request) {
  return defaultHandleRequest(request);
}

function isApiPath(pathname) {
  const path = String(pathname || '');
  return path === '/api' || path.startsWith('/api/');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (isApiPath(url.pathname)) return handleRequest(request);
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not Found', { status: 404 });
  },
};
