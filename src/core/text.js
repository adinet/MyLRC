// 文本工具：XML 转义/反转义、LRC 校验、站点声明行过滤、标签解析、Base64 解码。
import { stripBom } from './charset.js';

export { stripBom };

const NAMED_ENTITIES = {
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  amp: '&',
  nbsp: ' ',
};

/** XML/HTML 反转义，支持命名实体与 &#123; / &#x1F; 数字实体。 */
export function xmlUnescape(value) {
  const input = String(value ?? '');
  if (!input.includes('&')) return input;
  const numeric = /&#(x[0-9a-f]+|\d+);/gi;
  let out = input.replace(numeric, (match, raw) => {
    const code = raw[0].toLowerCase() === 'x' ? parseInt(raw.slice(1), 16) : parseInt(raw, 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
    try {
      return String.fromCodePoint(code);
    } catch {
      return match;
    }
  });
  out = out.replace(/&([a-z]+);/gi, (match, name) => {
    const key = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : match;
  });
  return out;
}

/** 转义为双引号 XML 属性值。 */
export function xmlEscapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const TIMESTAMP_ANY_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const TIMESTAMP_PREFIX_RE = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*/;

/** 是否为包含时间轴的 LRC 文本。 */
export function isValidLrc(text) {
  const raw = String(text ?? '');
  if (!raw || raw.length < 8) return false;
  const stripped = raw.replace(/\[[^\]]*\]/g, ' ').trim();
  if (!stripped) return false;
  TIMESTAMP_ANY_RE.lastIndex = 0;
  return TIMESTAMP_ANY_RE.test(raw);
}

// 制作信息行：如“作词 : 方文山”“作曲：周杰伦”“词：方文山”“编曲/混音：xxx”。
const CREDIT_CJK_RE =
  /^(?:作词|作曲|编曲|填词|词曲|制作人|监制|出品人?|发行人?|混音|母带|录音师?|录音棚|和声|和音|吉他|贝斯|鼓手?|键盘|弦乐|管乐|原唱|翻唱|演唱|策划|统筹|封面|文案|美术|设计|特别鸣谢|版权|未经许可|未经授权|OP|SP|ISRC|词|曲)\s*(?:[\/／&、]\s*(?:作词|作曲|编曲|填词|词曲|词|曲)\s*)*[:：]/i;

// 英文制作信息行：如“Lyrics by: ...”“Produced by ...”“Composed by: ...”。
const CREDIT_EN_RE =
  /^(?:lyrics?|music|composer|composed|lyricist|arranger|arranged|producer|produced|mixed|mixing|mastered|mastering|recorded|recording|written|performed|vocals?|guitars?|bass|drums?|keyboards?|strings|publisher|copyright)\b\s*(?:by\b|at\b|[:：])/i;

// 平台占位提示（无实际歌词）。
const PLACEHOLDER_RE =
  /没有填词的?纯音乐|纯音乐[\s，,、:：]*请欣赏|请您?欣赏|暂无歌词|没有歌词|该歌曲[为是]?纯音乐|instrumental/i;

export function isCreditLine(text) {
  const line = String(text ?? '').trim();
  if (!line) return false;
  return CREDIT_CJK_RE.test(line) || CREDIT_EN_RE.test(line);
}

export const MIN_LYRIC_CONTENT_LINES = 2;

/**
 * 分析 LRC 内容：区分“真实歌词行”与制作信息行、纯音乐占位提示、站点声明行。
 * 千千源不少条目只有作词/作曲/编曲等制作信息（或“纯音乐，请欣赏”），没有可用歌词。
 */
export function analyzeLyrics(raw) {
  const stats = {
    timestampLines: 0,
    creditLines: 0,
    placeholderLines: 0,
    contentLines: 0,
    hasTimestamps: false,
  };
  const text = stripBom(String(raw ?? ''));
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let rest = trimmed;
    let hadTime = false;
    let match = TIMESTAMP_PREFIX_RE.exec(rest);
    while (match) {
      hadTime = true;
      rest = rest.slice(match[0].length);
      match = TIMESTAMP_PREFIX_RE.exec(rest);
    }
    if (!hadTime) continue;
    // 去掉歌词正文前可能残留的标签（如 [ti:] 或其它 [xx]）。
    rest = rest.replace(/^(?:\[[^\]]*\]\s*)+/, '').trim();
    if (!rest) continue;
    stats.timestampLines += 1;
    const content = rest.replace(/\s+/g, ' ');
    if (ATTRIBUTION_RE.test(content) || isCreditLine(content)) {
      stats.creditLines += 1;
      continue;
    }
    if (PLACEHOLDER_RE.test(content)) {
      stats.placeholderLines += 1;
      continue;
    }
    if (!/[\u3400-\u9fffA-Za-z0-9]/.test(content)) continue;
    stats.contentLines += 1;
  }
  stats.hasTimestamps = stats.timestampLines > 0;
  return stats;
}

/** 是否为有实际歌词内容的可用 LRC（而非仅有制作信息/纯音乐提示/单行残片）。 */
export function hasActualLyrics(raw) {
  const stats = analyzeLyrics(raw);
  return stats.hasTimestamps && stats.contentLines >= MIN_LYRIC_CONTENT_LINES;
}

/** 提取 LRC 的 [ti:] / [ar:] / [al:] 元数据标签。 */
export function extractLrcTags(lrc) {
  const text = String(lrc ?? '');
  const pick = (tag) => {
    const match = new RegExp(`^\\[${tag}:(.*?)\\]`, 'im').exec(text);
    return match ? match[1].trim() : '';
  };
  return { title: pick('ti'), artist: pick('ar'), album: pick('al') };
}

const ATTRIBUTION_RE = /QianQian\.Plus|本歌词由|来源于网络/i;

/**
 * 过滤接口返回的站点声明行（如“本歌词由 QianQian.Plus 提供。”“来源于网络，版权归…所有。”）。
 * 规则与 Android 端 LyricsRepository.isAttribution 对齐：仅当行内文本命中声明词且
 * 时间戳不晚于 1.5s（或没有时间戳）时才剔除；[ti:]/[by:] 等标签行原样保留。
 */
export function filterAttribution(raw) {
  const lines = String(raw ?? '').split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      kept.push(line);
      continue;
    }
    let rest = trimmed;
    let minMs = Infinity;
    let hadTime = false;
    let match = TIMESTAMP_PREFIX_RE.exec(rest);
    while (match) {
      hadTime = true;
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const frac = match[3] ? Number(match[3].padEnd(3, '0')) : 0;
      const ms = min * 60000 + sec * 1000 + frac;
      if (ms < minMs) minMs = ms;
      rest = rest.slice(match[0].length);
      match = TIMESTAMP_PREFIX_RE.exec(rest);
    }
    if (!rest) {
      kept.push(line);
      continue;
    }
    // 形如 [by:QianQian.Plus] 的元数据标签不是歌词行，原样保留。
    if (!hadTime && /^\[[^\]]+\]$/.test(rest)) {
      kept.push(line);
      continue;
    }
    if (ATTRIBUTION_RE.test(rest) && (!hadTime || minMs <= 1500)) {
      continue;
    }
    kept.push(line);
  }
  return stripBom(kept.join('\n'));
}

/** 运行环境通用的 Base64 → 字节（不依赖 Buffer）。 */
export function base64ToBytes(input) {
  const clean = String(input ?? '').replace(/\s+/g, '');
  if (!clean) return null;
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** 宽松 JSON 解析：去掉 BOM，兼容 QQ 接口偶发的 JSONP（callback({...})）。 */
export function parseJsonLoose(text) {
  const raw = stripBom(String(text ?? '')).trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const jsonp = /^[\w$.]+\s*\(([\s\S]*)\)\s*;?$/.exec(raw);
    if (jsonp) {
      try {
        return JSON.parse(jsonp[1]);
      } catch {
        return null;
      }
    }
    return null;
  }
}
