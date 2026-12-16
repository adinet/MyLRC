// 响应格式化：XML 与 lyrics.qianqian.plus 的接口结构保持逐字段兼容。
import { xmlEscapeAttr } from './text.js';

/**
 * 生成与上游一致的 XML：
 * <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
 * <result>
 *   <lrc id="541335" artist="周杰伦" title="说好的幸福呢"></lrc>
 * </result>
 */
export function formatSearchXml(results = []) {
  const rows = results
    .map(
      (item) =>
        `  <lrc id="${xmlEscapeAttr(item.id)}" artist="${xmlEscapeAttr(item.artist)}" title="${xmlEscapeAttr(item.title)}"></lrc>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<result>\n${rows ? `${rows}\n` : ''}</result>\n`;
}
