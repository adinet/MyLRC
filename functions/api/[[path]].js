// Cloudflare Pages Functions：functions/api/[[path]] → /api 及 /api/* 全部交由统一入口处理。
import { handleRequest } from '../../src/worker.js';

export function onRequest(context) {
  return handleRequest(context.request);
}
