<p align="center">
 <img alt="" src="/_icons/logoColor.svg" width=500 align="center">
</p>

# FreeMikuFans — 隐私优先的开源桌面 Bilibili 客户端

FreeMikuFans 是基于 [FreeTube](https://github.com/FreeTubeApp/FreeTube) v0.26.1（AGPL-3.0）构建的独立开源桌面 **Bilibili 客户端**，采用 Electron 45 + Vue 3 + Shaka Player 5 + Webpack 5。项目将 FreeTube 的全部核心体验 **1:1 替换为纯 Bilibili 后端**（彻底移除 YouTube / Invidious / SABR / DeArrow / PO-Token 运行时代码），并在数据目录、协议、打包标识与导入导出格式上与原版 FreeTube **100% 隔离**。

<p align="center">
  <a href="https://www.gnu.org/licenses/agpl-3.0.html">
    <img alt="License: AGPLv3" src="https://img.shields.io/badge/License-AGPL%20v3-blue.svg" />
  </a>
</p>

---

## 核心特性

- **纯 Bilibili 原生体验**：免登录默认即可观看 **1080p / 720p** DASH 视频（`try_look=1` + 实时生成标准 DASH MPD，Shaka Player 原生硬解播放，可选 `SESSDATA` 解锁大会员 4K/高帧率与 AI 字幕）
- **原生 Canvas 弹幕引擎**：支持 Protobuf 分段弹幕（`/x/v2/dm/web/seg.so`，超 6 分钟自动分段预加载）与 XML 降级，滚动/顶部/底部弹幕碰撞避免、快捷键 `D` 与播放器开关、不透明度/字号/速度/显示区域/关键词（支持正则）屏蔽
- **隐私优先 & 100% 独立隔离**：
  - 订阅、历史记录、本地播放列表、搜索历史与设置均本地存储在 NeDB 数据库中，无追踪 Cookie 持久化
  - 独立应用标识 `io.freemikufans.app`、`freemikufans://` 协议、独立用户数据目录（绝不读写原版 FreeTube 的数据目录或注册表）
- **完整 Bilibili 功能矩阵**：热门/首页推荐（支持真刷新不重复）、全站与分区排行榜、搜索（视频/UP 主/番剧/影视 + 实时联想 + 排序/时长筛选）、多 P 分集与合集（`ugc_season`）虚拟播放列表、UP 主空间（视频/合集系列/关于/空间内搜索）、本地订阅源与多配置 Profile、无截断匿名评论与嵌套回复、章节与雪碧图预览、BilibiliSponsorBlock（`https://bsbsb.top`）、外部播放器（mpv/VLC 等）与 `b23.tv` / BV / AV 链接直达

## 功能状态

| 功能 | 状态 | 说明 |
|------|------|------|
| 免登录 1080p / 720p DASH 播放 | ✅ 完成 | WBI 签名 + SPI/`GenWebTicket` + `try_look=1` + `durl` 降级 |
| 可选 `SESSDATA` Cookie | ✅ 完成 | 常规设置中配置，用于解锁 4K / 1080P+ / 大会员视频与 AI 字幕 |
| 弹幕渲染与控制 | ✅ 完成 | Protobuf 分段拉取 + XML 降级 + Canvas 渲染 + 完整弹幕设置与快捷键 `D` |
| 热门 & 首页推荐（可刷新） | ✅ 完成 | `/x/web-interface/popular` + WBI `top/feed/rcmd` 递增游标刷新 |
| 全站 / 分区排行榜 | ✅ 完成 | 全站、动画、音乐、舞蹈、游戏、知识、科技、鬼畜等分区 |
| 全站搜索 + 实时联想 + 筛选 | ✅ 完成 | 支持视频/UP 主/番剧/影视、排序/时长筛选与分页 |
| 多 P 分集 & 合集播放列表 | ✅ 完成 | 自动构建 `bili_pages` / `bili_season` 虚拟播放列表与自动连播 |
| 评论 & 嵌套回复 | ✅ 完成 | 匿名无 Cookie 规避 3 条截断限制，支持最热/最新排序、分页与楼中楼 |
| UP 主空间 & 合集/系列 | ✅ 完成 | Android 游标 API 规避 412，支持空间视频、合集/系列、关于与空间内搜索 |
| 本地订阅源 / 历史 / 收藏夹 | ✅ 完成 | 完整保留 Bilibili 封面图（NeDB 持久化），支持 `freemikufans-*.db` 导入导出 |
| 字幕（BCC→WebVTT）& 章节 & 雪碧图 | ✅ 完成 | `/x/player/wbi/v2` + `/x/player/videoshot` |
| BilibiliSponsorBlock | ✅ 完成 | 接入 `https://bsbsb.top`（支持 `cid` 与 UP 主白名单） |
| 链接路由与外部播放器 | ✅ 完成 | 支持 `bilibili.com` / `BV` / `av` / `space.bilibili.com` / `b23.tv` |

## 与原版 FreeTube 的隔离说明

FreeMikuFans 与上游 FreeTube 可以安全共存于同一台设备，互不干扰：

| 项目 | FreeMikuFans | 上游 FreeTube |
|------|--------------|---------------|
| `productName` / `name` | `FreeMikuFans` / `freemikufans` | `FreeTube` / `freetube` |
| `appId` / AUMID | `io.freemikufans.app` | `io.freetubeapp.freetube` |
| Windows 数据目录 | `%APPDATA%\FreeMikuFans` | `%APPDATA%\FreeTube` |
| macOS 数据目录 | `~/Library/Application Support/FreeMikuFans` | `~/Library/Application Support/FreeTube` |
| Linux 数据目录 | `~/.config/FreeMikuFans` | `~/.config/FreeTube` |
| 自定义协议 | `freemikufans://` | `freetube://` |
| 数据导出前缀 / MIME | `freemikufans-*.db` / `application/x-freemikufans-db` | `freetube-*.db` / `application/x-freetube-db` |

## 快速开始

需要 Node.js 24+ 与 pnpm（支持通过 `corepack pnpm` 调用）：

```bash
# 安装依赖（pnpm-workspace.yaml 已开启 electron 构建许可）
corepack pnpm install

# 开发模式（Webpack Dev Server :9080 + Electron，dev-runner 会自动清理 ELECTRON_RUN_AS_NODE）
corepack pnpm run dev

# 静态检查
corepack pnpm run eslint-lint
corepack pnpm run lint-style
corepack pnpm run lint-json
corepack pnpm run lint-yml
corepack pnpm run checkforbadtemplates

# 扩展回归与上游在线检查
corepack pnpm run test:sprint
node _scripts/check-upstream.mjs --strict --diff --probe-ota

# 仅打包 Electron 资源到 ./dist/
corepack pnpm run pack:main
corepack pnpm run pack:preload
corepack pnpm run pack:renderer
node _scripts/injectAllowedPaths.mjs

# 生产分发构建（输出到 ./build/）
corepack pnpm run build          # x64
corepack pnpm run build:arm64    # arm64 (Apple Silicon 等)
```

> **提示**：若终端环境未将 `pnpm` 加入 `PATH`，请使用 `corepack pnpm` 运行子命令；若在 Electron 衍生终端内手动启动 `node_modules/electron/dist/electron.exe`，请先清除环境变量 `ELECTRON_RUN_AS_NODE`。

### 扩展验证

`test:sprint` 在 Node.js 24 下运行 Shaka 网络、空降与播放控制、SSN 扫描、模型安装、Framegen 调度和上游检查的回归用例。默认会下载项目锁定的官方 Framegen ZIP。离线时可设置环境变量 `FRAMEGEN_TEST_ZIP` 指向同一版本的本地 ZIP。两种方式均先核对 SHA-256。视频、网络故障、GPU 和媒体时钟使用测试数据，实际播放和硬件表现需要另做桌面端验收。

上游检查开启 `--strict` 时，退出码 `0` 表示检查完整且没有待处理更新，`1` 表示检查不完整，`2` 表示存在待处理更新。检查不完整时优先返回 `1`。

### 扩展数据与更新

- 启用 SponsorBlock 后，客户端按需刷新镜像。若同时启用带货评论折叠，还会同步商业链接规则。两项缓存有效期均为 24 小时。评论匹配在本地 Worker 中执行。
- CDN 目录自动同步默认关闭。启用后，启动时会检查本地目录，超过 7 天再同步。设置页可以随时手动刷新。
- 开启观看历史时，SSN 扫描结果在应用本地保存 7 天。删除视频历史会清除对应扫描结果，清空历史或关闭历史记录会清除全部扫描缓存。
- 自定义模型镜像下载必须匹配内置或官方发布的 SHA-256。旧版镜像安装若无法核实，文件会保留，需重新下载安装才能加载。手动导入本地模型时请自行确认来源可信。

## 架构概览

```
src/
  constants.js                       IPC 通道、快捷键（含 D 弹幕开关）、图标与数据库动作常量
  datastores/
    index.js                         懒加载 NeDB 初始化（在 app.setName / userData 隔离保护之后打开）
    handlers/{base,electron,web}.js  6 个本地数据库（settings/profiles/playlists/history/search-history/subscription-cache）
  main/
    index.js                         Electron 主进程：身份隔离、freemikufans://、代理、bili-fetch/bili-resolve-redirect IPC、CDN Referer/Origin 注入
    externalPlayer.js                外部播放器启动（支持 BV/AV 与 ?p= 分P）
    ImageCache.js                    可选内存图片缓存（仅缓存 2xx 响应，附带 Bilibili Referer）
    utils.js                         app:// URL 校验、bili-fetch 主机白名单与 b23.tv 重定向白名单
  preload/
    main.js & interface.js           contextBridge 暴露 ftElectron（含 biliFetch / biliResolveRedirect）
  renderer/
    helpers/
      api/
        bilibili.js                  完整 Bilibili 提取器（RFC 1321 MD5、WBI、Android AppSign、SPI/GenWebTicket、DASH MPD、搜索、评论、频道、弹幕、字幕、章节、雪碧图、URL 解析）
        danmakuDecoder.js            零依赖 Protobuf（DmSegMobileReply）+ XML 弹幕解码器
      sponsorblock.js                BilibiliSponsorBlock（bsbsb.top + cid 支持）
      subscriptions.js               限流批量拉取已订阅 UP 主最新投稿
    components/
      FtShakaVideoPlayer/            Shaka Player 5 封装（含 DanmakuToggle 控件、编解码器标签、异步字幕/章节/雪碧图挂载）
      FtDanmakuOverlay/              HTML5 Canvas 弹幕覆盖层（DPR、碰撞避免、分段预加载与失败重试）
      CommentSection/ & FtComment/   Bilibili 评论与楼中楼回复
      TopNav/ & SideNav/             FreeMikuFans 主题自适应顶栏与导航
      *Settings/                     常规（含 SESSDATA）、播放器（含完整弹幕设置）、SponsorBlock、数据导入导出等
    views/
      Watch/                         视频播放页（DASH 播放、分P/合集虚拟列表、防死循环格式降级）
      Popular/ & Trending/           热门/首页推荐（递增刷新）与分区排行榜
      SearchPage/                    视频/UP主/番剧/影视搜索与筛选
      Channel/ & Playlist/           UP 主主页（视频/合集系列/关于/空间搜索）与远程/本地播放列表
      Subscriptions/ & History/      本地订阅流、已订阅 UP 主与观看历史
```

## 技术要点（参考 PipePipeExtractor 设计）

- **主进程 `net.request` IPC（`bili-fetch` / `bili-resolve-redirect`）**：通过 `session.defaultSession` 发起请求以完整遵守应用代理设置，启用 `useSessionCookies: false` 与 `referrerPolicy: 'unsafe-url'` 精确控制 `Cookie`/`User-Agent`/`Referer`/`Origin` 而不泄露或污染 Chromium Cookie Jar；使用 `redirect: 'manual'` 最多 3 跳并逐跳校验主机白名单防 SSRF，返回前剥离 `set-cookie`。
- **真实访客凭证与免登录 1080p**：启动时请求 `/x/frontend/finger/spi`（`buvid3`/`buvid4`/`b_nut`）与 `GenWebTicket`（HMAC-SHA256 生成 `bili_ticket`），在 `/x/player/wbi/playurl` 中携带 `try_look=1`、`fnval=4048`、`fourk=1` 与去尾 `dm_img` 参数，免登录即可获取 1080p/720p `avc1`/`hev1`/`av01` + `mp4a` 流；过滤 M-CDN 节点并保留多 `<BaseURL>` 容灾。
- **匿名评论无截断**：匿名访问 `/x/v2/reply/wbi/main` 时不附带任何 Cookie（规避携带 `buvid3` 被限制为 3 条的问题），楼中楼请求 `/x/v2/reply/reply` 保持 `pn` 位于最后参数。
- **频道防 412 三层策略**：UP 主空间资料使用 `/x/web-interface/card?photo=true`，投稿列表优先使用 Android 端游标接口 `app.bilibili.com/x/v2/space/archive/cursor`（AppSign 签名），自动降级至 Web WBI 接口。

## License

[![GNU AGPLv3](https://www.gnu.org/graphics/agplv3-155x51.png)](https://www.gnu.org/licenses/agpl-3.0.html)

FreeMikuFans 基于 [FreeTube](https://github.com/FreeTubeApp/FreeTube)（AGPL-3.0）修改而来，并参考了 [PipePipeExtractor](https://github.com/InfinityLoop1308/PipePipeExtractor) 的 Bilibili API 实践。  
由于深度修改了 FreeTube 核心源码，整个项目继续遵循 **GNU Affero General Public License v3.0** 开源。

> 简而言之：你可以自由使用、学习、分享和改进本软件，但任何公开部署或分发都必须提供完整的源代码。
