// 歌名/歌手匹配与文件名解析：供备用源结果过滤、Web/CLI 打分使用。

export const AUDIO_EXTS = new Set([
  '.mp3', '.flac', '.wav', '.ape', '.ogg', '.oga', '.m4a', '.aac', '.opus', '.wma', '.wv', '.dsf',
]);

/** 归一化：全半角统一、小写、去除标点/空白，仅保留文字与数字。 */
export function normalizeText(input) {
  return String(input ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[\s\-–—_·•・.,，。:：;；!！?？"'“”‘’()（）[\]【】《》<>/\\|&＆+~]+/g, '');
}

/** 未知歌手按空处理（与 Android 端一致）。 */
export function cleanArtist(artist) {
  const value = String(artist ?? '').trim();
  if (!value || value === '未知歌手' || value.toLowerCase() === 'unknown') return '';
  return value;
}

function bigrams(text) {
  const chars = Array.from(text);
  if (chars.length <= 1) return chars;
  const out = [];
  for (let i = 0; i < chars.length - 1; i += 1) {
    out.push(chars[i] + chars[i + 1]);
  }
  return out;
}

/** 标题明显标注为无歌词版本（纯音乐/伴奏/消音/卡拉OK 等），歌词搜索时直接跳过。 */
const NO_LYRICS_TITLE_RE =
  /纯音乐|instrumental|karaoke|卡拉\s*ok|消音版?|去人声|[（(\[【]\s*伴奏(?:版)?[）)\]】]|伴奏版/i;

export function isNoLyricsTitle(title) {
  return NO_LYRICS_TITLE_RE.test(String(title ?? ''));
}

/** 0~1 相似度：规范化后相等为 1，包含关系给高分，否则按字符二元组 Dice 系数。 */
export function similarity(a, b) {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const shorter = x.length <= y.length ? x : y;
  const longer = x.length <= y.length ? y : x;
  if (shorter.length === 1) {
    return longer.includes(shorter) ? 0.6 : 0;
  }
  if (longer.includes(shorter)) {
    return 0.8 + 0.2 * (shorter.length / longer.length);
  }
  const ga = bigrams(x);
  const gb = bigrams(y);
  if (!ga.length || !gb.length) return 0;
  const counts = new Map();
  for (const gram of ga) counts.set(gram, (counts.get(gram) || 0) + 1);
  let common = 0;
  for (const gram of gb) {
    const left = counts.get(gram) || 0;
    if (left > 0) {
      common += 1;
      counts.set(gram, left - 1);
    }
  }
  return (2 * common) / (ga.length + gb.length);
}

function artistTokens(value) {
  return String(value ?? '')
    .split(/\s*(?:\/|\\|,|，|、|&|＆|;|；|\||\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)
    .map((part) => normalizeText(part))
    .filter(Boolean);
}

/** 歌手匹配度：多方歌手取最佳匹配。 */
export function artistScore(queryArtist, candidateArtist) {
  const expected = artistTokens(queryArtist);
  if (!expected.length) return 0;
  const found = artistTokens(candidateArtist);
  if (!found.length) return 0;
  let best = 0;
  for (const left of expected) {
    for (const right of found) {
      let score = similarity(left, right);
      if (left.length >= 2 && (right.includes(left) || left.includes(right))) {
        score = Math.max(score, 0.92);
      }
      if (score > best) best = score;
    }
  }
  return best;
}

/** 综合相关度：歌名 80% + 歌手 20%；无歌手时只看歌名。 */
export function relevance(queryTitle, queryArtist, candidate = {}) {
  const title = candidate.title ?? candidate.name ?? candidate.songname ?? '';
  const artist = candidate.artist ?? candidate.singer ?? candidate.singername ?? '';
  const titleScore = similarity(queryTitle, title);
  if (!normalizeText(cleanArtist(queryArtist))) return titleScore;
  return titleScore * 0.8 + artistScore(queryArtist, artist) * 0.2;
}

// ---------------------------------------------------------------- 文件名解析

const BRACKET_RE = /\[[^\]]*\]|\([^)]*\)|（[^）]*）/g;
// 去掉曲目号：如 "03. 晴天"、"03、晴天"、"12 晴天"。
const TRACK_NO_RE = /^(?:\d{1,3}\s*[.、]\s*|\d{2,3}\s+)/;

export function cleanStem(stem) {
  let value = String(stem ?? '').replace(BRACKET_RE, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  value = value.replace(TRACK_NO_RE, '');
  return value.trim();
}

function splitBySeparator(name) {
  for (const sep of [' - ', ' – ', ' — ', ' _ ', '｜', '|']) {
    const idx = name.indexOf(sep);
    if (idx > 0) {
      const left = name.slice(0, idx).trim();
      const right = name.slice(idx + sep.length).trim();
      if (left && right) return [left, right];
    }
  }
  const match = /^([^-]+)-(.+)$/.exec(name);
  if (match) {
    const left = match[1].trim();
    const right = match[2].trim();
    if (left && right && /[\u4e00-\u9fff]/.test(left) && /[\u4e00-\u9fff]/.test(right)) {
      return [left, right];
    }
  }
  return null;
}

/**
 * 从文件名（不含扩展名）生成搜索变体，按优先级排列：
 * 1) “歌手 - 歌名”  2) “歌名 - 歌手”  3) 单独用后半段/前半段当作歌名。
 */
export function parseTrackNameVariants(stem) {
  const cleaned = cleanStem(stem);
  const variants = [];
  const seen = new Set();
  const add = (title, artist = '') => {
    const cleanTitle = String(title ?? '').trim();
    const cleanArtistValue = String(artist ?? '').trim();
    if (!cleanTitle) return;
    const key = `${cleanTitle}\u0001${cleanArtistValue}`;
    if (seen.has(key)) return;
    seen.add(key);
    variants.push({ title: cleanTitle, artist: cleanArtistValue });
  };
  const parts = splitBySeparator(cleaned);
  if (parts) {
    const [left, right] = parts;
    add(right, left); // 歌手 - 歌名
    add(left, right); // 歌名 - 歌手
    add(right, '');
    add(left, '');
  } else {
    add(cleaned, '');
  }
  return variants;
}
