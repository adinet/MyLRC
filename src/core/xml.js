// 解析 lyrics.qianqian.plus 风格的搜索结果 XML：
//   <result><lrc id="541335" artist="周杰伦" title="说好的幸福呢"></lrc>...</result>
// 语义与 Android 端 OnlineLyricsApi.parseSearchResults 保持一致：
// 属性单双引号均可，忽略无 id 项，按 id 去重（保留首次出现），还原 XML 实体。
import { stripBom, xmlUnescape } from './text.js';

export function parseLrcListXml(xml) {
  const clean = stripBom(String(xml ?? '')).trim();
  if (!clean) return [];
  const tagRe = /<lrc\b([^>]*)>/gi;
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const results = [];
  const seenIds = new Set();
  let tag;
  while ((tag = tagRe.exec(clean))) {
    const attrs = Object.create(null);
    attrRe.lastIndex = 0;
    let attr;
    while ((attr = attrRe.exec(tag[1]))) {
      attrs[attr[1].toLowerCase()] = attr[2] !== undefined ? attr[2] : attr[3] ?? '';
    }
    const id = xmlUnescape(attrs.id ?? '').trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    results.push({
      id,
      title: xmlUnescape(attrs.title ?? '').trim(),
      artist: xmlUnescape(attrs.artist ?? '').trim(),
    });
  }
  return results;
}
