// 对外 ID：直接使用各源原始 ID，前置源前缀避免跨源冲突。
//  - 千千（lyrics.qianqian.plus，末位兜底源）：上游原始数字 ID，保持与千千接口完全一致（如 541335）。
//  - 网易云：`netease:<数字歌曲 ID>`（如 netease:2740534753）。
//  - QQ 音乐：`qq:<songmid>`（如 qq:0042QMDR1VzSsx）。
//  - 酷狗：`kugou:<32 位文件 hash>`（如 kugou:892b7ad62499c97a1a994454423e30f6）。
// 均为可读短字符串，Android 端 fetchLyrics 已放宽为接受字符串 ID。

const PREFIXED_ID_RE = /^(netease|qq|kugou):(.+)$/;
const RAW_ID_PATTERNS = {
  netease: /^[1-9]\d*$/,
  qq: /^[A-Za-z0-9_-]{4,64}$/,
  kugou: /^[0-9a-f]{32}$/,
};

/**
 * @param {'netease'|'qq'|'kugou'} provider
 * @param {string} rawId
 * @param {{title?:string, artist?:string}} [hint] 已不再使用，保留签名兼容旧调用
 */
export function encodeId(provider, rawId, hint = {}) {
  void hint;
  const pattern = RAW_ID_PATTERNS[provider];
  if (!pattern) throw new Error(`unsupported provider: ${provider}`);
  let id = String(rawId ?? '').trim();
  if (provider === 'kugou') id = id.toLowerCase();
  if (!pattern.test(id)) throw new Error(`invalid ${provider} id`);
  return `${provider}:${id}`;
}

/**
 * 解码对外 ID。
 * @returns {{ provider: 'netease'|'qq'|'kugou'|'qianqian', raw: string, title: string, artist: string } | null}
 */
export function decodeId(id) {
  const value = String(id ?? '').trim();
  if (!value) return null;
  if (/^[1-9]\d*$/.test(value)) {
    return { provider: 'qianqian', raw: value, title: '', artist: '' };
  }
  const match = PREFIXED_ID_RE.exec(value);
  if (!match) return null;
  const provider = match[1];
  const raw = match[2];
  if (!RAW_ID_PATTERNS[provider].test(raw)) return null;
  return { provider, raw, title: '', artist: '' };
}

export function isExternalId(id) {
  const decoded = decodeId(id);
  return Boolean(decoded && decoded.provider !== 'qianqian');
}
