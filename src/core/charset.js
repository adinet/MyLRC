// 字符集探测与解码：兼容 UTF-8 / GB18030(GBK/GB2312) / UTF-16 BOM。
// 纯 Web 标准 API（TextDecoder），可在 Node、Cloudflare Workers、Vercel 中运行。

/** 只对前 N 字节做拉丁 1 解码，用于嗅探声明。 */
function latin1(bytes, maxLen = 512) {
  const len = Math.min(bytes.length, maxLen);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

export function normalizeCharsetLabel(label) {
  const value = String(label || '').trim().toLowerCase();
  if (!value) return 'utf-8';
  if (
    value === 'gb2312' ||
    value === 'gbk' ||
    value === 'gb18030' ||
    value === 'x-gbk' ||
    value === 'gb_2312-80' ||
    value === 'csgb2312' ||
    value === 'gb2312-80' ||
    value === 'chinese'
  ) {
    return 'gb18030';
  }
  if (value === 'utf8' || value === 'utf-8') return 'utf-8';
  if (value === 'utf16' || value === 'utf-16' || value === 'unicode') return 'utf-16le';
  return value;
}

/**
 * 探测编码：BOM > XML 声明 > Content-Type 响应头 > UTF-8。
 * 对应 Android 端 detectCharset：接口可能在 XML 声明里写 GB2312/GBK，而响应头却是 UTF-8。
 */
export function detectCharset(bytes, contentType = '') {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    return 'utf-8';
  }
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) return 'utf-16le';
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) return 'utf-16be';

  const head = latin1(data, 256);
  const xmlDecl = /<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(head);
  const metaCharset = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head);
  const headerCharset = /charset\s*=\s*["']?([\w.:-]+)/i.exec(String(contentType || ''));
  const name = (xmlDecl && xmlDecl[1]) || headerCharset && headerCharset[1] || metaCharset && metaCharset[1] || 'utf-8';
  return normalizeCharsetLabel(name);
}

export function stripBom(text) {
  return String(text ?? '').replace(/^\uFEFF/, '');
}

/**
 * 按探测出的编码解码字节。若运行环境不支持该编码（极少数 Worker 环境），
 * 逐级回退到 gb18030 → utf-8 → latin1，尽量不抛错。
 */
export function decodeBytes(bytes, contentType = '') {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!data.length) return '';
  const label = detectCharset(data, contentType);
  const candidates = [label];
  if (label === 'gb18030') candidates.push('gbk');
  candidates.push('utf-8');
  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      return stripBom(new TextDecoder(candidate, { fatal: false }).decode(data));
    } catch {
      // 当前运行时可能不支持该编码，尝试下一个。
    }
  }
  try {
    return stripBom(new TextDecoder().decode(data));
  } catch {
    return latin1(data, data.length);
  }
}
