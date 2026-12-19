/* Doc Hub · js/demo.js
 * 公开外壳默认演示书架（0 字节私人笔记！内置 2 本样板书，完整展示书架切换、多级目录、表格、提示块与交互组件）
 */
(function (root) {
  'use strict';

  var DEMO_BOOKS = [
    {
      id: 'demo_public_showcase',
      isDemo: true,
      group: '公开样板',
      name: 'Doc Hub · 阅读器指南',
      owner: 'Enlight3n',
      repo: 'doc-hub',
      branch: 'main',
      subpath: '',
      accent: 'cobalt',
      sidebar: [
        {
          text: '开始使用',
          items: [
            { text: '首页与核心定位', link: '/index' },
            { text: '书架与仓库结构', link: '/guide/shelf-model' }
          ],
          subGroups: []
        },
        {
          text: '排版能力',
          items: [
            { text: '交互组件与二进制布局', link: '/guide/widgets-demo' },
            { text: '表格、提示块与代码', link: '/guide/markdown-elements' }
          ],
          subGroups: []
        }
      ],
      pages: {
        '/index': [
          '---',
          'layout: home',
          'hero:',
          '  name: "Doc Hub"',
          '  text: "公开阅读外壳 × 多私有 GitHub 书架"',
          '  tagline: "本公开仓库只包含排版主题、目录解析器与运行时 Vue 组件编译器，0 字节私人笔记。在右上角「设置」中填入 GitHub 只读 Token，即可挂载并切换你自己的仓库文档。"',
          '  actions:',
          '    - theme: brand',
          '      text: "查看交互组件示例 →"',
          '      link: /guide/widgets-demo',
          '    - theme: alt',
          '      text: "了解书架与仓库结构"',
          '      link: /guide/shelf-model',
          'features:',
          '  - icon: "📚"',
          '    title: "左上角按仓库切换书籍"',
          '    details: "同一仓库里的多本书按仓库分组呈现，切换后目录与配色同步更新。"',
          '  - icon: "⚡"',
          '    title: "IndexedDB 按 SHA 本地缓存"',
          '    details: "按 Git Blob SHA 持久缓存已读章节，再次打开秒出；点击「书架设置 → 同步当前书」即可拉取远端最新提交。"',
          '  - icon: "🧩"',
          '    title: "运行时编译 .vue 交互组件"',
          '    details: "浏览器端直接加载私有仓 .vitepress/theme/components/*.vue，无需提前打包构建静态站。"',
          '  - icon: "🔒"',
          '    title: "公开空壳与私有笔记物理隔离"',
          '    details: "公开站点永远只有阅读外壳与这两本通用样板书；所有私人笔记与工程文档只通过浏览器直连私有仓库读取。"',
          '---',
          '',
          '## 快速体验公开样板',
          '',
          '> 左上角下拉框目前内置了 **2 本公开样板书**，可以直接切换感受「跨书切换 + 不同强调色 + 多级目录」。',
          '',
          '1. **本册《Doc Hub · 阅读器指南》（钴蓝）**：展示首页、书架模型、表格、提示块、代码块与内置组件。',
          '2. **第二册《示例项目 · 107 版本》（翡翠绿）**：模拟一个真实开发版本的文档书——左侧栏包含 `概览 / 需求文档 / 技术方案` 及嵌套子目录，右侧大纲展示多级 `H2 / H3` 锚点。'
        ].join('\n'),

        '/guide/shelf-model': [
          '# 书架与仓库结构',
          '',
          'Doc Hub 只保留最直白的两层概念：**仓库 / 书**。',
          '',
          '## 核心概念对照',
          '',
          '| 层级 | 说明 | 典型例子 | 界面位置 |',
          '| :--- | :--- | :--- | :--- |',
          '| **仓库** | 存放文档的 GitHub 仓库 | `my-notes`、某个业务工程仓 | 左上角下拉分组标题 |',
          '| **书** | 一个独立的阅读单位（整仓或某个子目录） | `GPU 渲染`、`107 版本` | 左上角下拉选项 |',
          '| **书的目录** | 这本书里的文件夹与章节 | `需求文档 → 就绪系统 → 01-概述` | 左侧边栏 |',
          '| **本页大纲** | 当前打开文档里的小节标题 | `H2 / H3` 锚点 | 右侧大纲栏 |',
          '',
          '## 什么时候合为一本书，什么时候拆开？',
          '',
          '### 合为一本书（默认推荐）',
          '',
          '像一个迭代版本（如 `107 版本`），下面有十几到几十篇需求和技术文档。合为一本书后，`Ctrl+K` 可以在整个版本内一次搜完所有文档，左侧栏按文件夹层级展开即可。',
          '',
          '### 拆成多本书',
          '',
          '当同一个仓库里存在彼此独立的长期专题（例如 `my-notes` 里的 `graphics/`、`architecture/`、`archive/`），把每个专题目录拆成一本书，可以各自拥有独立的配色、目录树和搜索范围。',
          '',
          '## 同步与配置入口',
          '',
          '所有管理操作统一收口在右上角的 **`⚙️ 书架设置`**：',
          '',
          '- **同步当前书**：强制跳过本地缓存，重新拉取远端 Git 目录树与当前章节。',
          '- **GitHub Token**：仅保存于当前浏览器 `localStorage`，不会上传到任何第三方服务器。',
          '- **添加或扫描仓库**：支持填单本书路径，也支持填入 `docs` 等根目录一键扫描其下所有子书。'
        ].join('\n'),

        '/guide/widgets-demo': [
          '# 交互组件与二进制布局',
          '',
          '> 不经过 Node.js 预打包，直接在浏览器里实时编译并挂载带动态属性绑定的 Vue 组件。',
          '',
          '## 1. 悬浮跨页引用胶囊',
          '',
          '正文中遇到前置概念时，无需跳走打断阅读流——悬停或轻触 <RefTip label="20B 间接绘制参数包" source="示例引用 · 硬件间接绘制" summary="每条索引间接绘制命令固定占 5 × uint32 = 20 Bytes，其中仅第 [1] 号 instanceCount 由 GPU 在显存内原地回填。" to="/guide/shelf-model" /> 即可原地查看摘要，并支持一键跳回原章节。',
          '',
          '## 2. 二进制字节对齐条',
          '',
          '<ByteLayoutBar',
          '  kicker="PUBLIC DEMO · Hardware Indirect Arguments (20 Bytes)"',
          '  title="标准 5 × uint32 索引间接绘制参数包显存布局"',
          '  subtitle="演示动态 :rows 数组绑定在浏览器运行时 Vue 编译管线中的渲染效果"',
          '  :rows="[',
          '    {',
          '      header: \'单条子网格命令固定 20 Bytes 步幅\',',
          '      hlsl: \'uint args[5]\',',
          '      fields: [',
          '        { name: \'[0] indexCount\', meta: \'单实例索引数（静态）\', span: 4, tone: \'muted\', badge: \'4B\' },',
          '        { name: \'[1] instanceCount ★\', meta: \'GPU 筛选核原地回填\', span: 5, tone: \'accent\', badge: \'4B 动态\' },',
          '        { name: \'[2] startIndex\', meta: \'索引起点（静态）\', span: 3, tone: \'cool\', badge: \'4B\' },',
          '        { name: \'[3] baseVertex\', meta: \'顶点基址（静态）\', span: 3, tone: \'good\', badge: \'4B\' },',
          '        { name: \'[4] startInst\', meta: \'恒为 0\', span: 3, tone: \'muted\', badge: \'4B\' }',
          '      ]',
          '    }',
          '  ]"',
          '  footnote="接入私有仓后，仓库内自定义的 .vue 交互模拟器也会自动拉取并现场编译。"',
          '/>',
          '',
          '## 3. 核心公式卡片',
          '',
          '<FormulaCard',
          '  kicker="BANDWIDTH EQUATION · 增量脏页同步模型"',
          '  title="64 元素分页下的单帧跨总线传输字节数"',
          '  :lines="[',
          '    \'Bytes<sub>PCIe</sub> = DirtyPages × 64 × Stride   (静止帧恒为 0 Byte)\'',
          '  ]"',
          '  :notes="[',
          '    { sym: \'64 元素/页\', desc: \'恰好对应单个 64-bit ulong 的一位，13.1 万实例仅需 32 个 ulong 监控\' },',
          '    { sym: \'跨字合并\', desc: \'相邻脏页自动拼接为单次连续 DMA 上传，最小化调度开销\' }',
          '  ]"',
          '/>'
        ].join('\n'),

        '/guide/markdown-elements': [
          '# 表格、提示块与代码',
          '',
          '用于核对标准 Markdown 排版元素在浅色 / 深色主题与不同强调色下的表现。',
          '',
          '## 1. VitePress 容器提示块',
          '',
          '::: tip 提示',
          '点击右上角的 `☀️ / 🌙` 可即时切换浅色与深色阅读主题，配色会自动跟随当前书籍的强调色。',
          ':::',
          '',
          '::: warning 注意',
          '在私有仓库里更新文档后，如需立刻跳过本地 SHA 缓存，请打开 **`⚙️ 书架设置` → `同步当前书`**。',
          ':::',
          '',
          '## 2. 对比表格',
          '',
          '| 模式 | 需要构建 | 支持私有仓 | 离线秒开 |',
          '| :--- | :--- | :--- | :--- |',
          '| **Doc Hub（本外壳）** | 不需要（纯静态） | 是（直连 GitHub API） | 是（IndexedDB SHA 缓存） |',
          '| **传统静态博客** | 每次改动需 CI 构建 | 需额外鉴权网关 | 依赖 CDN / SW |',
          '',
          '## 3. 代码高亮与泛型保护',
          '',
          '```csharp',
          '// 代码块自动注入 v-pre，防止 C# 泛型 <T> 被 Vue 误解析为组件标签',
          'public sealed class RingBuffer<T> where T : unmanaged',
          '{',
          '    private readonly T[] _items;',
          '    public int Capacity => _items.Length;',
          '}',
          '```'
        ].join('\n')
      }
    },

    {
      id: 'demo_sample_project',
      isDemo: true,
      group: '公开样板',
      name: '示例项目 · 107 版本',
      owner: 'Enlight3n',
      repo: 'doc-hub',
      branch: 'main',
      subpath: 'demo-107',
      accent: 'emerald',
      sidebar: [
        {
          text: '版本概览',
          items: [
            { text: '107 版本说明', link: '/index' }
          ],
          subGroups: []
        },
        {
          text: '需求文档',
          items: [],
          subGroups: [
            {
              text: '就绪系统',
              items: [
                { text: '01 · 状态机与边界', link: '/features/ready/01-overview' },
                { text: '02 · 协议与数据流', link: '/features/ready/02-protocol' }
              ]
            },
            {
              text: '房间与匹配',
              items: [
                { text: '01 · 超时与重连', link: '/features/room/01-reconnect' }
              ]
            }
          ]
        },
        {
          text: '技术方案',
          items: [
            { text: '缓存失效与同步策略', link: '/tech/sync-strategy' }
          ],
          subGroups: []
        }
      ],
      pages: {
        '/index': [
          '# 107 版本 · 示例文档书',
          '',
          '> 这是一本**虚构的公开示例书**（不包含任何真实项目信息），用来演示「一个迭代版本作为一本书」时，左侧多级目录和右侧大纲的实际观感。',
          '',
          '## 本书结构示意',
          '',
          '- **版本概览**：记录版本目标、范围与里程碑。',
          '- **需求文档**（带嵌套子分组）：',
          '  - `就绪系统` → 状态机与边界、协议与数据流',
          '  - `房间与匹配` → 超时与重连',
          '- **技术方案**：跨需求共享的实现说明。',
          '',
          '## 如何把真实版本挂进来',
          '',
          '1. 在你的私有工程仓里保持 `docs/107/` 这样的目录结构。',
          '2. 打开右上角 **`⚙️ 书架设置`**，填入 `Owner`、`仓库名` 和路径 `docs/107`。',
          '3. 点击 **`+ 添加单本书`**，整个 `107 版本` 就会作为一本书出现在左上角下拉框里。'
        ].join('\n'),

        '/features/ready/01-overview': [
          '# 01 · 就绪状态机与边界',
          '',
          '## 状态定义',
          '',
          '示例角色进入等待区后，仅允许在以下三种状态之间迁移：',
          '',
          '| 状态 | 说明 | 允许操作 |',
          '| :--- | :--- | :--- |',
          '| `Idle` | 未准备 | 点击准备、退出房间 |',
          '| `Ready` | 已准备 | 取消准备 |',
          '| `Locked` | 倒计时锁定 | 仅等待跳转 |',
          '',
          '## 边界约束',
          '',
          '### 重复点击防抖',
          '',
          '本地发起请求后立即进入等待态，收到服务端回包前忽略二次点击。',
          '',
          '### 成员中途离队',
          '',
          '若在 `Locked` 阶段有成员掉线或离队，广播重置信号并全体退回 `Idle`。'
        ].join('\n'),

        '/features/ready/02-protocol': [
          '# 02 · 协议与数据流',
          '',
          '## 上行请求',
          '',
          '- `SetReadyReq { bool isReady }`：请求切换准备状态。',
          '',
          '## 下行通知',
          '',
          '- `RoomReadyStateNtf { uint64 roomId, map<uint64, int> states }`：全量广播当前房间准备态。',
          '',
          '## 客户端落库原则',
          '',
          '以服务端下发的 `RoomReadyStateNtf` 为唯一真相源，客户端本地不做乐观改写持久态。'
        ].join('\n'),

        '/features/room/01-reconnect': [
          '# 01 · 超时与重连',
          '',
          '## 断线恢复窗口',
          '',
          '客户端断线后保留座位 30 秒，期间允许携带旧会话凭证直接恢复进入当前房间。',
          '',
          '## 超时处理',
          '',
          '超过 30 秒未收到心跳则自动移出房间并清理临时状态，避免阻塞其他成员开始。'
        ].join('\n'),

        '/tech/sync-strategy': [
          '# 缓存失效与同步策略',
          '',
          '## 为什么按 Git SHA 缓存',
          '',
          '只要文件内容没变，它在 Git 对象库里的 SHA-1 就严格不变。因此 Doc Hub 只需拉一次目录树，就能精确知道哪些章节可以直接走 IndexedDB 本地缓存、哪些章节需要重新下载。',
          '',
          '## 强制同步时机',
          '',
          '当刚推送完新提交、且怀疑浏览器还留着旧目录树时，在右上角 **`⚙️ 书架设置`** 中点击 **`↻ 同步当前书`** 即可强制绕过缓存重拉。'
        ].join('\n')
      }
    }
  ];

  function getDemoBookById(id) {
    for (var i = 0; i < DEMO_BOOKS.length; i++) {
      if (DEMO_BOOKS[i].id === id) return DEMO_BOOKS[i];
    }
    return DEMO_BOOKS[0];
  }

  root.DocHubDemo = {
    DEMO_BOOK: DEMO_BOOKS[0],
    DEMO_BOOKS: DEMO_BOOKS,
    getDemoBookById: getDemoBookById
  };
})(window);
