# FreeMikuFans — Codebase Guide

## 项目概览

- **基于**: [FreeTube](https://github.com/FreeTubeApp/FreeTube) v0.26.1（AGPL-3.0）
- **定位**: 1:1 将 FreeTube 的全部 YouTube 体验替换为纯 **Bilibili** 桌面客户端（已彻底移除 YouTube / Invidious / SABR / DeArrow / PO-Token / BotGuard / sigFrame 等依赖与代码）
- **技术栈**: Electron 45 (`45.6.1`) + Vue 3 (`3.5.47`) + Vuex 4 + Vue Router 5 + vue-i18n 11（Composition API）+ Shaka Player 5 (`5.3.7`) + Webpack 5 (`5.113.0`)
- **包管理**: pnpm workspace（`pnpm-workspace.yaml` 中已配置 `allowBuilds.electron: true` 与 `lefthook: true`；环境若无全局 `pnpm`，使用 `corepack pnpm`）
- **构建与分发**: Webpack 打包（`dist/`）→ `electron-builder` 26（`build/`）

## 与上游 FreeTube 的完全隔离

FreeMikuFans 严禁读写上游 FreeTube 的状态、数据库或系统协议注册：

- **`package.json`**: `"name": "freemikufans"`, `"productName": "FreeMikuFans"`
- **`_scripts/ebuilder.config.mjs`**: `appId: "io.freemikufans.app"`, 协议 `freemikufans://`（Windows / Linux / macOS `CFBundleURLSchemes`）
- **用户数据目录 (`userData`)**:
  - Windows: `%APPDATA%\FreeMikuFans`（绝不触碰 `%APPDATA%\FreeTube`）
  - macOS: `~/Library/Application Support/FreeMikuFans`
  - Linux: `~/.config/FreeMikuFans`
  - 启动早期在 `src/main/index.js` 设置 `app.setName('FreeMikuFans')`、Windows `app.setAppUserModelId('io.freemikufans.app')`、并保留 `--user-data-dir` 命令行覆盖（供隔离 E2E 测试使用）；若未传入 `--user-data-dir` 且检测到 `userData` 指向 `FreeTube`，强制重定向至 `FreeMikuFans`。
  - 当传入 `--user-data-dir` 时自动跳过 `setAsDefaultProtocolClient('freemikufans')`，避免污染宿主机注册表。
- **懒加载数据库 (`src/datastores/index.js`)**: `initDatastores()` 在 `src/main/index.js` 完成身份与 `userData` 保护后再初始化 6 个 NeDB 文件（`settings.db`, `profiles.db`, `playlists.db`, `history.db`, `search-history.db`, `subscription-cache.db`），消除 ES Module 静态导入提前解析 `userData` 的竞态。
- **导入/导出格式**: 导出文件名前缀 `freemikufans-*.db`，MIME 类型 `application/x-freemikufans-db`；`settings.js` 中 `bilibiliSessdata` 列入 `NON_TRANSFERABLE_SETTINGS`（不随设置导出泄露）。

## 目录结构

```
src/
  constants.js                      IpcChannels (含 BILI_FETCH / BILI_RESOLVE_REDIRECT)、DBActions、SyncEvents、KeyboardShortcuts (含 DANMAKU: 'd')、PlayerIcons
  index.ejs                         HTML 模板（已移除 YouTube sigFrame）
  datastores/
    index.js                        懒加载 NeDB Datastore 工厂
    handlers/
      base.js                       主进程/Web 通用 NeDB 读写与迁移
      electron.js                   渲染进程通过 ftElectron IPC 代理 DB
      web.js                        Web 本地 localForage 包装

  main/
    index.js                        窗口管理、协议处理、代理、performBiliNetRequest (bili-fetch / bili-resolve-redirect)、webRequest 头注入与 set-cookie 剥离
    externalPlayer.js               外部播放器（mpv/VLC 等），支持 BV/AV 与 ?p= 参数
    ImageCache.js                   可选内存图片缓存（仅缓存 2xx 响应，自动附加 Bilibili Referer）
    utils.js                        isFreeTubeUrl (app://bundle)、parseAllowedBiliUrl、parseAllowedBiliRedirectUrl、isBilibiliWebRequestUrl

  preload/
    main.js                         contextBridge 暴露 window.ftElectron
    interface.js                    所有 IPC 方法封装（含 biliFetch / biliResolveRedirect）

  renderer/
    helpers/
      api/
        bilibili.js                 Bilibili 完整提取器（RFC 1321 MD5、WBI、AppSign、SPI/GenWebTicket、DASH MPD、搜索、评论、频道、合集、弹幕、字幕、章节、雪碧图、URL 解析）
        danmakuDecoder.js           零依赖 Protobuf (DmSegMobileReply / DmWebViewReply) 与 XML 弹幕解码器
      player/utils.js               字幕排序、Shaka 错误格式化与快捷键映射
      sponsorblock.js               BilibiliSponsorBlock（https://bsbsb.top，支持 cid）
      subscriptions.js              分块限流拉取已订阅 UP 主最新投稿
      channels.js / playlists.js / utils.js
    store/
      index.js                      Vuex 4 Store（无 invidious 模块）
      modules/
        settings.js                 全部设置项（defaultQuality: '1080'、bilibiliSessdata、10 项弹幕设置、sponsorBlockUrl: 'https://bsbsb.top'）
        history.js / playlists.js / profiles.js / search-history.js / subscription-cache.js / utils.js / player.js
    components/
      FtShakaVideoPlayer/           Shaka Player 5 单文件 <script setup> 组件 + player-components/DanmakuToggle.js（showVideoCodec: true、异步字幕/章节/雪碧图挂载）
      FtDanmakuOverlay/             HTML5 Canvas 弹幕引擎（挂载在 .shaka-video-container 内，全屏可用）
      TopNav/                       主题自适应 FreeMikuFans 顶栏（纯文本 wordmark，无 FreeTube SVG）
      CommentSection/ & FtComment/  Bilibili 评论区（排序、游标分页、楼中楼回复、图片/置顶/UP主/点赞徽章）
      FtListVideo/ & FtListChannel/ & FtListPlaylist/  统一 Bilibili 封面与头像渲染
      *Settings/                    GeneralSettings (含 SESSDATA)、PlayerSettings (含弹幕控制)、SponsorBlockSettings、DataSettings (freemikufans-*.db) 等
    views/
      Watch/                        视频播放视图（DASH + durl 降级、attemptedFormats 防循环降级、bili_pages / bili_season 虚拟列表、分段弹幕按需加载）
      Popular/                      热门（分页）+ 首页推荐（WBI 递增游标刷新）
      Trending/                     全站及分区排行榜
      SearchPage/                   视频 / UP 主 / 番剧 / 影视搜索 + 排序/时长筛选 + 分页
      Channel/                      UP 主空间（视频 / 合集系列 / 关于 / 空间内搜索）
      Playlist/ & UserPlaylists/    本地播放列表 + 远程 Bilibili 合集 (`season:mid:sid`) 与系列 (`series:mid:sid`)
      Subscriptions/ & SubscribedChannels/ & History/ & Hashtag/ & Settings/ & About/

_scripts/
  build.mjs                         electron-builder 分平台构建入口
  ebuilder.config.mjs               打包配置（io.freemikufans.app / freemikufans://）
  dev-runner.js                     开发服务器（自动 delete env.ELECTRON_RUN_AS_NODE）
  injectAllowedPaths.mjs            向 dist/main.js 注入生产环境 ALLOWED_RENDERER_FILES 白名单
  webpack.{main,preload,renderer,web}.config.js
```

## 核心技术架构（Bilibili + PipePipe 实践）

### 1. 主进程混合网络层

- **API / 评论 / 弹幕 / 重定向（IPC `bili-fetch` & `bili-resolve-redirect`）**:
  - 使用 Electron `net.request({ session: session.defaultSession, useSessionCookies: false, redirect: 'manual', referrerPolicy: 'unsafe-url' })`：
    1. 完整继承 `session.defaultSession.setProxy(...)` 代理配置与认证。
    2. `useSessionCookies: false` 严格隔离 Chromium Cookie Jar（既不泄露也不写入）。
    3. `referrerPolicy: 'unsafe-url'` 允许跨站携带带路径的 `Referer`（如 `https://www.bilibili.com/video/BV...`、`https://space.bilibili.com/{mid}`），避免 Electron 45 默认 `strict-origin-when-cross-origin` 触发 `net::ERR_BLOCKED_BY_CLIENT`。
    4. `bili-fetch` 手动跟踪最多 3 跳 3xx 重定向并逐跳以 `parseAllowedBiliUrl()` 校验主机白名单（防 SSRF），跨主机跳转剥离 `Cookie`，响应头剥离 `set-cookie`。
    5. `bili-resolve-redirect` 仅允许 `b23.tv` / `bili2233.cn`，单跳解析 `Location` 返回目标链接。
- **Shaka 音视频流与图片（Chromium `webRequest`）**:
  - `onBeforeSendHeaders` 为 `*.bilibili.com`、`*.hdslb.com`、`*.bilivideo.com`、`*.bilivideo.cn`、`*.akamaized.net`（`/upos-`、`/upgcxcode/`）等 CDN 注入 `Referer: https://www.bilibili.com/` 与 `Origin: https://www.bilibili.com`。
  - `onHeadersReceived` 剥离 `*.bilibili.com` 响应中的 `set-cookie` 等追踪/限制头。

### 2. 免登录 1080p DASH 播放与凭证策略

- **真实访客凭证**：`GET /x/frontend/finger/spi` 获取 `buvid3`/`buvid4`/`b_nut` + `POST /bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket`（HMAC-SHA256 `key="XgwSnGZ1p"`）获取 `bili_ticket`，配合 `_uuid`、`b_lsid`、`buvid_fp`；遇到 `412`/`-352`/`v_voucher` 自动刷新重试一次。
- **PlayURL 与 MPD 生成**：`GET /x/player/wbi/playurl` 携带 `qn=120`, `fnver=0`, `fnval=4048`, `fourk=1`, `web_location=1315873`, 去尾 `dm_img_*` 与 **`try_look=1`**（若用户配置了 `SESSDATA` 则省略 `try_look=1` 改用用户态）。过滤 M-CDN 节点（`mcdn.bilivideo` / `mountaintoys` / `os=mcdn`），保留备用 `<BaseURL>`，使用唯一 `<Representation id="v_${id}_${codecid}">` 并以 `MediaSource.isTypeSupported()` 过滤编码器，解析 `?deadline=` 作为流过期时间。

### 3. 关键 API 端点与反爬注意点

| 功能 | 端点与策略 |
|------|------------|
| 视频信息 / 多 P / 合集 | `GET /x/web-interface/wbi/view?bvid=`（含 `pages[]`、`ugc_season`） |
| 音视频流 | `GET /x/player/wbi/playurl`（WBI + `try_look=1` / `SESSDATA`） |
| 弹幕 | 主：`GET /x/v2/dm/web/seg.so?type=1&oid={cid}&pid={aid}&segment_index={n}`（每段 6 分钟，Protobuf）；备：`wbi/web/seg.so` → `/x/v1/dm/list.so`（raw deflate XML） |
| 字幕 & 章节 & 雪碧图 | `GET /x/player/wbi/v2`（`view_points` 格式化为 `M:SS` + BCC→WebVTT）；当匿名返回 `need_login_subtitle: true` 时自动回退 `GET /x/v2/dm/view?type=1&oid={cid}&pid={aid}` 免登录获取带签名 `aisubtitle.hdslb.com` 人工/AI 字幕；`GET /x/player/videoshot?index=1&bvid=` |
| 评论 & 回复 | `GET /x/v2/reply/wbi/main`（**匿名必须零 Cookie**，否则被截断为 3 条）；`GET /x/v2/reply/reply`（`pn` 须在最后） |
| 热门 & 推荐 | `GET /x/web-interface/popular`；`GET /x/web-interface/wbi/index/top/feed/rcmd`（递增 `fresh_idx`/`fresh_idx_1h`/`brush`/`fetch_row`，过滤 `goto === 'av' && bvid`） |
| 排行榜 | `GET /x/web-interface/ranking/v2?rid={rid}&type=all` |
| 搜索 & 联想 | 主：`GET /x/web-interface/search/type`（`video` / `bili_user` / `media_bangumi` / `media_ft`）+ WBI 降级；联想：`https://s.search.bilibili.com/main/suggest?term=` |
| UP 主空间 & 合集 | 资料：`GET /x/web-interface/card?photo=true&mid=`；投稿优先 Android `https://app.bilibili.com/x/v2/space/archive/cursor`（AppSign 规避 412）；合集/系列：`seasons_series_list` / `seasons_archives_list` / `series/archives`；空间内搜索：零 Cookie `/x/series/recArchivesByKeywords` |
| BilibiliSponsorBlock | `https://bsbsb.top/api/skipSegments`（支持 `cid`） |

### 4. 封面图持久化不变量

Bilibili 封面 URL 无法像 YouTube 那样由 `videoId` 拼出，因此所有写入 `history.db`、`playlists.db`、`subscription-cache.db` 的路径均完整保留 `videoThumbnails: [{ url }]`，所有卡片/历史/播放列表组件均通过 `fixUrl(video.videoThumbnails?.[0]?.url) || thumbnailPlaceholder` 渲染。

## 开发、检查与打包命令

```bash
# 依赖安装（若无全局 pnpm，统一使用 corepack pnpm）
corepack pnpm install

# 开发模式（_scripts/dev-runner.js 会自动删除 ELECTRON_RUN_AS_NODE）
corepack pnpm run dev

# 代码与样式检查（要求 0 errors, 0 warnings；注意严格规则 @intlify/vue-i18n/no-raw-text）
corepack pnpm run eslint-lint
corepack pnpm run lint-style

# Electron 生产打包至 dist/
corepack pnpm run clean
corepack pnpm run pack:main
corepack pnpm run pack:preload
corepack pnpm run pack:renderer
node _scripts/injectAllowedPaths.mjs

# 打包可分发安装包至 build/（或使用 electron-builder --dir 仅做目录冒烟打包）
corepack pnpm run build        # x64
corepack pnpm run build:arm64  # arm64
```

- **Windows / Electron 终端注意**：若父进程环境注入了 `ELECTRON_RUN_AS_NODE=1`，直接运行 `node_modules/electron/dist/electron.exe` 会退化为普通 Node 进程；启动脚本与 E2E 测试必须先从子进程 `env` 中删除 `ELECTRON_RUN_AS_NODE`。
- **Git 提交钩子**：`lefthook` 的 `pre-commit` 默认调用 `pnpm exec eslint`；若环境仅有 `corepack pnpm` 而无 `pnpm` shim，请在手动跑完 `eslint-lint` / `lint-style` 后使用 `LEFTHOOK=0 git commit ...`。
