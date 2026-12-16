# LRCService · 歌词搜索与下载服务

Node.js 实现的在线歌词搜索工具，**接口与 `CarMediaPlayer` 的在线歌词匹配能力兼容**（`lyrics.qianqian.plus/api/search/`）：

- `GET /api/search/?Title=<歌名>&Artist=<歌手>` → 与上游同构的 **XML** 结果列表
- `GET /api/search/?id=<id>` → **原始 LRC 纯文本**
- 显式 `&format=json` → JSON（供 Web 页面与命令行工具使用）

搜索优先并发查询 **网易云 / QQ 音乐 / 酷狗**；三者都无结果/不可用时才**末位回退到千千（qianqian.plus）**。千千不少条目只有“作词/作曲/编曲”制作信息或“纯音乐，请欣赏”而没有实际歌词，下载时会自动识别并作为无效歌词返回 `404`。附 Web 搜索页与目录批量下载 `.lrc` 的命令行工具，零第三方依赖，可直接部署到 **Cloudflare Pages** 或 **Vercel**。

## 特性

- **接口兼容**：XML 结构、`Title` / `Artist` 参数、纯文本 LRC 响应、UTF-8 / GB18030 编码解码、站点声明行过滤均按 `D:/projects/CarMediaPlayer/README.md` 对齐。
- **源优先级**：默认 `auto` 为 网易云 → QQ 音乐 → 酷狗（并发，按相关度排序、同分按此顺序）→ 未命中时千千兜底；千千请求带会话 Cookie、遇 403 挑战页自动重试（最多 3 次）。
- **实际歌词校验**：过滤标题标注“纯音乐/伴奏”等的版本；下载时校验正文，剔除制作信息行（作词/作曲/编曲/词/曲/制作人/混音…，含英文 `Lyrics by` / `Produced by`）、纯音乐占位提示（`纯音乐，请欣赏` 等）与站点声明行；有效歌词至少需要 2 行实际歌词内容，避免返回“只有作者/制作信息”的空壳歌词。
- **可读原始 ID**：千千沿用上游数字 ID（如 `541335`）；网易云/QQ/酷狗直接使用原始 ID 并前置源前缀（`netease:2740534753`、`qq:0042QMDR1VzSsx`、`kugou:892b7ad62499c97a1a994454423e30f6`）。Android 端 `fetchLyrics` 已放宽为接受字符串 ID。
- **多源健壮性**：酷狗按 hash 查歌词时对候选做歌名/歌手二次校验（参考仓库提到的无关候选问题）；QQ 歌词 HTML 实体还原；网易云纯音乐空歌词安全降级。
- **Web 搜索页**：搜索、来源筛选、结果列表、带时间轴的歌词预览、复制与下载 `.lrc`；支持 URL 参数 `?title=&artist=&source=` 直接检索。
- **批量下载 CLI**：递归扫描音乐目录，解析 `歌手 - 歌名` / `歌名 - 歌手` 两种命名（自动尝试多种切分），并发匹配并原子写入同名 `.lrc`，已存在默认跳过、支持 `--force` / `--dry-run`。
- **多运行时**：本地 Node 服务、Cloudflare Pages Functions、Vercel Node Functions 共用同一份 Web 标准 Handler，核心逻辑不依赖 Node 专属模块。

## 接口文档

所有接口支持跨域（`Access-Control-Allow-Origin: *`）与 `OPTIONS` 预检；仅允许 `GET` / `HEAD`。

### 1. 搜索：`GET /api/search/?Title=<歌名>&Artist=<歌手>`

```bash
curl 'http://127.0.0.1:8787/api/search/?Title=%E8%AF%B4%E5%A5%BD%E7%9A%84%E5%B9%B8%E7%A6%8F%E5%91%A2&Artist=%E5%91%A8%E6%9D%B0%E4%BC%A6'
```

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<result>
  <lrc id="qq:0042QMDR1VzSsx" artist="周杰伦" title="说好的幸福呢"></lrc>
  <lrc id="qq:0010L6S34C8cRP" artist="周杰伦" title="说好的幸福呢 (Live)"></lrc>
</result>
```

- `Content-Type: application/xml; charset=utf-8`；没有结果时返回空的 `<result>`，状态码仍为 `200`。
- 默认结果第一页是网易云/QQ/酷狗中相关度最高的条目（原 Android 端取第一条自动匹配，因此首条质量最关键）；`source=qianqian` 时才返回千千原接口列表（`id` 为如 `541335` 的短数字 ID）。
- 兼容 lowercase 参数（`title` / `artist`），并额外接受 `q` / `s` / `keyword` 作为歌名别名。
- 可选 `source` 参数：
  - `auto`（默认）：并发查询网易云/QQ/酷狗；三者均无有效结果时才查询千千（末位兜底）
  - `all`：四个源全部并发查询；千千结果始终追加在其它源之后，同名同歌手去重
  - `fallback`（或 `backup` / `preferred`）：仅网易云 / QQ 音乐 / 酷狗
  - `qianqian`（旧别名 `primary` / `main` / `last` 仍兼容）：仅千千，保持上游原始顺序
  - `netease` / `qq` / `kugou` 或逗号组合（如 `qq,qianqian`）：按指定源查询，千千排在最后
- **是否返回 JSON 只取决于 `format=json`，不看 `Accept` 头**。Android 客户端发送的 `Accept` 同时包含 `text/xml` 与 `application/json`，按 `Accept` 协商会破坏兼容。
- 缺失 `Title` 返回 `400` 纯文本 `缺少 Title 参数`（`format=json` 时为 JSON 错误体）。

JSON 模式：`GET /api/search/?Title=...&Artist=...&format=json`

```json
{
  "code": 0,
  "query": { "title": "说好的幸福呢", "artist": "周杰伦" },
  "sources": ["netease", "qq", "kugou"],
  "results": [
    { "id": "qq:0042QMDR1VzSsx", "title": "说好的幸福呢", "artist": "周杰伦", "source": "qq" }
  ]
}
```

### 2. 下载歌词：`GET /api/search/?id=<id>`

```bash
curl 'http://127.0.0.1:8787/api/search/?id=541335'
```

- 返回 `Content-Type: text/plain; charset=utf-8` 的原始 LRC 文本。
- 自动过滤开头的站点声明行（`本歌词由…`、`来源于网络…`、含 `QianQian.Plus` 且时间 ≤ 1.5s 的行）；`[ti:]` / `[ar:]` / `[by:]` 等标签保留。
- 内容校验：无时间轴、只有制作信息（作词/作曲/编曲等）、只有纯音乐占位提示、或实际歌词少于 2 行时，视为没有可用歌词并返回 `404`（如千千的 `该歌词只有制作信息或纯音乐提示，没有实际歌词`）。合法歌词中的制作信息行不会被删除。
- `id` 为千千数字 ID 或 `source:rawId`（`netease:` / `qq:` / `kugou:`）；非法格式 `400`，不存在/无有效歌词 `404`，源站异常 `502`。
- `&format=json` 返回 `{ "code": 0, "id", "source", "title", "artist", "lrc" }`。
- 千千 ID 为上游原始数字 ID；网易云/QQ/酷狗 ID 为 `source:原始ID` 可读字符串，原样回传即可自动路由到对应源。

### 3. 健康检查：`GET /api/health`

```json
{ "ok": true, "service": "lrcservice", "version": "1.0.0", "endpoints": { "...": "..." } }
```

`/api` 与 `/healthz` 同样返回健康信息。

## 数据源与降级策略

| 优先级 | 来源 | 标识 | 搜索 | 歌词 |
| --- | --- | --- | --- | --- |
| 1 | 网易云音乐 | `netease:<歌曲ID>` | `music.163.com/api/cloudsearch/pc` | `music.163.com/api/song/lyric` |
| 2 | QQ 音乐 | `qq:<songmid>` | `c.y.qq.com/soso/fcgi-bin/client_search_cp` | `c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg` |
| 3 | 酷狗音乐 | `kugou:<hash>` | `mobilecdn.kugou.com/api/v3/search/song` | `krcs.kugou.com/search` → `lyrics.kugou.com/download` |
| 末位兜底 | 千千 `lyrics.qianqian.plus` | 原始数字 ID | `/api/search/?Title=&Artist=` XML | `/api/search/?id=` 纯文本 |

- 默认 `auto` 流程：并发查询 1~3（网易云、QQ、酷狗），跳过标题明确标注“纯音乐 / 伴奏 / Instrumental / Karaoke / 消音版”的无歌词版本，按 `0.8 × 歌名相似度 + 0.2 × 歌手相似度` 过滤（歌名相似度 < 0.5 丢弃）并排序，同分按源优先级（网易云 > QQ > 酷狗），跨源按“规范化歌名 + 歌手”去重，最多返回 30 条；**有结果时完全不请求千千**。只有三者都没有相关结果或全部失败时，才查询千千并原样返回其列表顺序。
- 千千请求行为：浏览器 UA、`Accept-Encoding: identity`、`Accept-Language: zh-CN`、保存 `Set-Cookie` 会话、单次超时 4.5s、遇 403 挑战页/可重试状态最多 3 次（重试间隔 350ms、700ms）。
- 优先源请求超时 5s；任何单个源失败都不影响其他源。
- 编码探测优先级：BOM → XML 声明 `encoding` → `Content-Type` charset → UTF-8；`gb2312/gbk` 统一按 `GB18030` 解码。

### 对外 ID 编码

千千 ID 直接透传上游数字 ID；网易云/QQ/酷狗直接使用原始 ID 并前置源前缀：

```text
千千：   原始数字 ID，如 541335
网易云： netease:<数字歌曲 ID>，如 netease:2740534753
QQ：    qq:<songmid>，如 qq:0042QMDR1VzSsx
酷狗：  kugou:<32 位文件 hash>，如 kugou:892b7ad62499c97a1a994454423e30f6
```

按前缀路由到对应源；格式非法的 ID 直接返回 `400`。酷狗按 hash 查询 krcs 候选时取首个候选，不再在 ID 中携带歌名/歌手提示。

## 快速开始

要求 Node.js ≥ 20（使用内置 `fetch`、`node:test`，无 npm 依赖）。

```bash
cd LRCService
npm start          # http://127.0.0.1:8787 ，Web 搜索页即根路径
npm test           # 62 个单元/集成测试（全部使用 mock 上游，不联网）
npm run live       # 联网冒烟测试：真实访问优先源、千千兜底全链路
```

环境变量：`PORT`（默认 `8787`）、`HOST`（默认 `127.0.0.1`）。

浏览器访问 `http://127.0.0.1:8787/` 使用 Web 搜索页；或直接带参数打开：

```text
http://127.0.0.1:8787/?title=说好的幸福呢&artist=周杰伦
```

## 命令行批量下载

先启动本地服务（或用 `--base-url` 指向已部署地址），然后：

```bash
# 递归扫描目录，匹配并写入同名 .lrc
node src/cli.js "D:\Music" -r

# 覆盖已有歌词、并发 5
node src/cli.js "D:\Music" -r --force --concurrency 5

# 只预览不写文件
node src/cli.js "D:\Music" -r --dry-run

# 使用已部署的服务
node src/cli.js "D:\Music" -r --base-url https://your-lrc.pages.dev
```

| 选项 | 说明 |
| --- | --- |
| `-r, --recursive` | 递归处理子目录（跳过隐藏目录、`Android`、`LOST.DIR`、回收站等） |
| `-f, --force` | 覆盖已存在的同名 `.lrc`，默认跳过 |
| `--dry-run` | 只搜索匹配，不写入文件 |
| `--base-url <url>` | 歌词服务地址，默认 `http://127.0.0.1:8787` 或 `LRC_API_BASE` |
| `--source <name>` | 透传服务的 `source` 参数 |
| `--threshold <0-1>` | 最低匹配分数，默认 `0.6` |
| `--concurrency <n>` | 并发文件数，默认 `3` |
| `--timeout <ms>` | 单次接口请求超时，默认 `20000` |

行为说明：

- 文件名解析支持 `歌手 - 歌名`、`歌名 - 歌手`、带曲目号（`03. 晴天`）、括号标注（`(Live)` / `[HQ]`）；对每条音频自动尝试多种切分，取相关度最高的候选。
- 每个文件最多尝试前 3 个高分候选下载歌词；写入使用临时文件 + 重命名，中断不会留下损坏的 `.lrc`。
- 支持 `mp3 flac wav ape ogg oga m4a aac opus wma wv dsf`；退出码在有失败（网络/写入）时为 `1`，仅“未找到”时为 `0`。
- 服务端已拒绝只有制作信息/纯音乐提示的歌词，CLI 不会为这类结果生成占位 `.lrc`；参考仓库中的“哼唱/AI 字幕”启发式识别未照搬。

## 部署

### Cloudflare Workers（Git 集成 / `wrangler deploy`）

仓库的 `wrangler.toml` 已按 Workers + 静态资源配置：`main = "src/worker.js"`，`[assets] directory = "./public"`，且 `/api` 与 `/api/*` 优先交给 Worker 处理。

```bash
npx wrangler login
npx wrangler deploy
```

- Cloudflare 控制台 Git 集成的默认部署命令 `npx wrangler deploy` 可直接使用，不需要填写构建命令/输出目录。
- `src/worker.js` 对 `/api`、`/api/*` 统一交给 `src/app.js`；其它路径由 `ASSETS` 绑定返回 `public/` 静态文件。
- 核心代码只用 Web 标准 API（`fetch` / `TextDecoder` / `AbortController` / `atob`），不需要 `nodejs_compat` 标记。
- 若 `Headers.getSetCookie` 不可用，Cookie 解析会自动回退到合并头拆分。
- `functions/api/[[path]].js` 仍保留，供 Cloudflare Pages Functions 方式部署时复用同一 Handler（Pages 方式需在项目设置中把部署命令改为 `npx wrangler pages deploy`，或改用 Classic Pages Git 集成）。

### Vercel

仓库已包含 `vercel.json` 与 `api/search.js`。

```bash
npx vercel          # 预览部署
npx vercel --prod   # 生产部署
```

- `api/search.js` 是 Node Serverless Function，把请求转为 Web `Request` 交给统一入口；`public/` 由 Vercel 静态托管。
- `vercel.json` 将 `/api/search/` 重写到 `/api/search`（保留查询串），并把函数 `maxDuration` 设为 30s。
- 项目设置中 Node.js 版本选择 20 或更高。

### 作为 Android 应用的后端

在 Android 端原来请求 `https://lyrics.qianqian.plus/api/search/` 的地方，将基址替换为部署后的 `https://<你的域名>/api/search/` 即可，参数与响应格式保持一致。现在搜索默认返回网易云/QQ/酷狗结果，千千仅在其它源都无结果时兜底。

## 目录结构

```text
LRCService/
├─ src/
│  ├─ server.js                 # 本地/自托管 Node HTTP 服务（静态页 + API）
│  ├─ app.js                    # 运行时无关的 Web Request → Response 路由
│  ├─ worker.js                 # Cloudflare Workers 入口（/api 处理 + ASSETS 静态资源）
│  ├─ cli.js                    # 批量扫描下载 .lrc 命令行工具
│  └─ core/
│     ├─ charset.js             # BOM / XML 声明 / 响应头编码探测与解码
│     ├─ http.js                # 超时 fetch、文本解码、Set-Cookie 解析
│     ├─ text.js                # XML 转义、LRC 解析、制作信息/占位提示识别、声明行过滤
│     ├─ xml.js                 # 千千 XML 解析（规则对齐 Android 端）
│     ├─ ids.js                 # 网易云/QQ/酷狗 原始 ID 编解码（source:rawId）
│     ├─ match.js               # 相似度、相关度、文件名解析
│     ├─ format.js              # XML 响应格式
│     ├─ search.js              # 优先源并发 + 千千末位兜底编排
│     └─ providers/             # qianqian / netease / qq / kugou
├─ public/index.html            # Web 搜索与歌词预览页（无外部资源）
├─ functions/api/[[path]].js    # Cloudflare Pages Functions 适配（备用）
├─ api/search.js                # Vercel Functions 适配
├─ vercel.json / wrangler.toml  # 部署配置
├─ scripts/live-check.mjs       # 真实联网冒烟测试
└─ test/                        # node:test 测试（helpers + 7 个测试文件）
```

## 测试与验证

- `npm test`：**62 个测试全部通过**，覆盖编码探测（UTF-8 BOM / GB2312 声明 / UTF-16LE）、XML 解析、声明行过滤、制作信息/纯音乐占位识别、ID 前缀编解码与非法格式校验、相似度与文件名解析、各源响应解析、403 Cookie 重试、默认优先源不请求千千、优先源无结果/报错时才走千千兜底、`source=all` 千千排最后、各源按原始 ID 下载、HTTP 语义（`Accept` 不影响格式、`format=json`、CORS、`HEAD/OPTIONS/405`）、Node 服务静态页与 API、CLI 扫描/跳过/覆盖/原子写入/失败提示、Cloudflare 与 Vercel 适配层。
- `npm run live`：真实联网检查通过 —— 默认搜索 21 条（首条来自 QQ 音乐，`说好的幸福呢 / 周杰伦`），首条 LRC 下载含实际歌词；默认结果不含千千；`source=qianqian` 返回原接口 12 条且首条 `id=541335` 可下载；`source=all` 26 条中千千 5 条全部排在末尾；网易云/QQ/酷狗均可按原始 ID 取到有效 LRC。
- 本地实测 `node src/cli.js <临时音乐目录> -r`：批量生成同名 `.lrc`，已存在歌词跳过，虚构歌名自动落到备用源，无残留 `.tmp` 文件。
- 使用 headless Chrome 对 Web 搜索页做了首屏与搜索结果（含歌词预览）截图检查，布局与交互正常。

## 参考与借鉴

- [leehom66/lrc-downloader](https://github.com/leehom66/lrc-downloader)：多接口自动切换、精确+模糊匹配、Kugou 候选二次校验思路（其纯音乐/哼唱识别未照搬，见 CLI 行为说明）。
- [huwotop/lrc_download](https://github.com/huwotop/lrc_download)：QQ / 网易云接口用法、文件名解析与多策略搜索、原子写入与命令行批量体验。
- 本项目在其基础上做了取舍：保留与车机应用兼容的千千协议（XML / 数字 ID / 编码 / 重试）但降为末位兜底；网易云/QQ/酷狗结果以相关度过滤并去重；新增制作信息/占位歌词识别、Web 预览与 Serverless 部署能力。

## 已知限制与免责声明

- 所有上游均为第三方公开网页接口，可能变更、限流或按 IP 风控；网易云/QQ/酷狗任一不可用不影响其它源，但三者全部不可用时搜索会落到千千，而千千在部分云厂商出口 IP 上可能持续返回 403 挑战页，以实际部署环境为准。
- 各源结果随源站内容变化；无歌词的翻唱/纯音乐条目仍可能出现在搜索列表中，点击或下载时会返回 `404`（如 `该歌词只有制作信息或纯音乐提示，没有实际歌词`）。
- 千千源不少条目只有制作信息，服务端已做校验拦截，但其结果列表在 `auto` 模式下默认不会被查询；只有显式 `source=qianqian` 或其它源全部无结果时才会出现。
- 歌词内容版权归各平台及版权方所有；本项目仅供学习与技术交流，请勿用于商业用途。
