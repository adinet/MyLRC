// 测试辅助：构造响应与可记录调用的 mock fetch。

export function textResponse(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...headers },
  });
}

export function jsonResponse(payload, status = 200) {
  return new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export function xmlResponse(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/xml; charset=utf-8' },
  });
}

/**
 * @param {(url:string, init:RequestInit, callIndex:number) => Response|Promise<Response>} handler
 */
export function createMockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const record = {
      url: String(url),
      method: init.method || 'GET',
      headers: { ...(init.headers || {}) },
    };
    calls.push(record);
    const response = await handler(record.url, init, calls.length);
    if (!response) throw new Error(`unexpected fetch: ${record.url}`);
    return response;
  };
  return { fetchImpl, calls };
}

export function base64(text) {
  return Buffer.from(text, 'utf8').toString('base64');
}
