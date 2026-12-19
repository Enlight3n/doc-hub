# Doc Hub

> **零构建、多仓库 Markdown / VitePress 静态阅读外壳（0 字节私人笔记）**

- **隐私物理隔离**：本仓库仅包含前端排版样式、目录解析器、运行时 Vue 组件编译器、本地/GitHub 只读适配器与两本通用公开样板书，**不包含任何私人笔记或私有仓库信息**。
- **双源同壳**：
  - **线上**：直连 GitHub API 按 Blob SHA 缓存到 IndexedDB，离线秒开私有仓库文档。
  - **本地**：运行 `node serve-local.mjs --mount "name=C:\path\to\docs"` 或在设置中点击 `+ 本地目录`，使用同一套外壳预览本地目录。
- **双轨听书**：优先播放 `<书目录>/_audio/` 下的预生成音频，无音频章节自动清洗 Markdown 后实时朗读。
