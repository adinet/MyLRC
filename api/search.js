// Vercel Node Functions：/api/search（含 /api/search/ 由 vercel.json 重写）→ 统一入口。
import { handleRequest } from '../src/worker.js';

export default async function handler(req, res) {
  try {
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
    const url = new URL(req.url || '/api/search', `${proto}://${host}`).toString();

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers || {})) {
      if (value === undefined) continue;
      headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
    }

    const request = new Request(url, { method: req.method || 'GET', headers });
    const response = await handleRequest(request);

    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    const body = Buffer.from(await response.arrayBuffer());
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ code: 500, error: 'internal error' }));
  }
}
