// Serverless 通用入口（Cloudflare Pages Functions / Vercel Functions 均转交这里）。
import { defaultHandleRequest } from './app.js';

export function handleRequest(request) {
  return defaultHandleRequest(request);
}
