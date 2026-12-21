# Doc Hub

> **零构建、多仓库 Markdown / VitePress 静态阅读与听书外壳（0 字节私人笔记）**

## 核心特性

- **隐私物理隔离**：本仓库仅包含前端排版样式、目录解析器、运行时 Vue 组件编译器、听书引擎与本地/GitHub 只读适配器，**不包含任何私人笔记或私有仓库路径**。
- **双源同壳**：
  - **线上**：直连 GitHub API 按 Blob SHA 缓存到 IndexedDB，离线秒开私有仓库文档。
  - **本地**：运行 `node serve-local.mjs --mount "name=E:\path\to\docs"` 或在设置中点击 `📁 本地目录`，共用同一套外壳实时预览。
- **双轨有声书**：
  - **离线精准音频（首选）**：自动匹配 `<书目录>/_audio/<相对路径>.mp3`（支持 `mp3/m4a/ogg/wav`，同名优先 `.mp3`）及配套句级时间戳 `.meta.json`（含 `cues` 与 `chapters`），支持按字精确高亮当前句、B 站式小节分段进度条与锁屏 MediaSession 控制。
  - **浏览器实时朗读（兜底）**：无音频章节自动剥离代码块、表格与模拟组件，保留正文、`<RefTip>` 与 `<FormulaCard>` 释义实时朗读。
  - **多形态交互**：支持 `|▶ 拖定点` 拖到正文任意字缝插入竖线后开播、双击任意字起播、桌面端 `◧` 左侧独立停靠（不挡正文）与 `⧉` 系统级置顶悬浮窗（Document Picture-in-Picture，Chrome/Edge 116+），以及移动端单行顶栏与迷你折叠胶囊条。

## 模块架构

```text
doc-hub/
├── index.html                  # 工作空间与书架主页
├── book.html                   # 单书三栏阅读与听书页
├── sw.js                       # 静态外壳 Service Worker 缓存
├── serve-local.mjs             # 零依赖本地只读预览服务
├── js/
│   ├── core/                   # L0 底层：github.js / parser.js / store.js
│   ├── tts/                    # L1 听书：cleaner / dom-mapper / timeline / pip-window / player-controller
│   ├── reader/                 # L2 阅读：builtin-components / sfc-loader / reader
│   └── home.js                 # 主页书架逻辑
└── styles/
    ├── base.css                # 主题 Token、顶栏、按钮、弹窗与通用响应式
    ├── home.css                # 主页工作空间侧栏与书架卡片
    ├── reader.css              # 三栏阅读区与 .vp-doc 排版
    └── tts.css                 # 听书播放器、句级高亮、拖标插竖线、左侧停靠与 PiP
```
