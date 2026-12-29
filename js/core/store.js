/* Doc Hub · js/store.js
 * 共享权威状态层：工作空间 (Workspace -> Books) 存储、旧书架自动迁移、
 * IndexedDB 本地目录句柄共享、URL/窗口路由与跨标签页主题/Token 同步。
 */
(function (root) {
  'use strict';

  var STORAGE_WORKSPACES = 'dochub_workspaces_v2';
  var STORAGE_LEGACY_SOURCES = 'dochub_sources_v1';
  var STORAGE_ACTIVE_WS = 'dochub_active_workspace_v2';
  var STORAGE_ACTIVE_SHELVES = 'dochub_active_shelves_v1';
  var STORAGE_TOKEN = 'dochub_token_v1';
  var STORAGE_THEME = 'dochub_theme_v1';
  var STORAGE_LAST_ROUTE = 'dochub_last_routes_v1';

  var IDB_HANDLE_DB = 'dochub_fs_handles_v1';
  var IDB_HANDLE_STORE = 'handles';
  var HOME_WINDOW_NAME = 'dochub_home';

  var GH = root.DocHubGitHub;
  var Parser = root.DocHubParser;

  /* ---------------- 基础存储与字符串工具 ---------------- */

  function hash32Hex(str) {
    var h = 0x811c9dc5;
    var s = String(str || '');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function safeSlug(str) {
    return String(str || 'root')
      .toLowerCase()
      .replace(/[^\w\-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'item';
  }

  function makeWorkspaceId(kind, seed) {
    return 'ws_' + kind + '_' + hash32Hex(seed) + '_' + Date.now().toString(36).slice(-4);
  }

  function makeStableBookId(wsId, subpath) {
    var clean = Parser ? Parser.normalizePath(subpath) : String(subpath || '').replace(/^\/+|\/+$/g, '');
    var key = (wsId || '') + '::' + (clean || 'root');
    return 'bk_' + hash32Hex(key) + '_' + safeSlug(clean || 'root').slice(0, 18);
  }

  function getStoredTheme() {
    return GH.safeGetStorage(STORAGE_THEME, 'dark') !== 'light' ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    var isDark = theme !== 'light';
    if (isDark) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#0b0c0e' : '#ffffff');
    return isDark;
  }

  function setStoredTheme(isDark) {
    var val = isDark ? 'dark' : 'light';
    GH.safeSetStorage(STORAGE_THEME, val);
    applyTheme(val);
  }

  function getGlobalToken() {
    var saved = GH.safeGetStorage(STORAGE_TOKEN, '').trim();
    if (saved) return saved;
    var sibling = GH.detectSiblingIdeaPoolAuth();
    return sibling && sibling.token ? sibling.token : '';
  }

  function setGlobalToken(token) {
    GH.safeSetStorage(STORAGE_TOKEN, String(token || '').trim());
  }

  function loadLastRoutesMap() {
    try {
      return JSON.parse(GH.safeGetStorage(STORAGE_LAST_ROUTE, '{}')) || {};
    } catch (_) {
      return {};
    }
  }

  function saveLastRoute(bookId, route) {
    if (!bookId || !route) return;
    var map = loadLastRoutesMap();
    map[bookId] = route;
    GH.safeSetStorage(STORAGE_LAST_ROUTE, JSON.stringify(map));
  }

  function getLastWorkspaceId() {
    return GH.safeGetStorage(STORAGE_ACTIVE_WS, '');
  }

  function setLastWorkspaceId(wsId) {
    GH.safeSetStorage(STORAGE_ACTIVE_WS, wsId || '');
  }

  function loadActiveShelvesMap() {
    try {
      return JSON.parse(GH.safeGetStorage(STORAGE_ACTIVE_SHELVES, '{}')) || {};
    } catch (_) {
      return {};
    }
  }

  function saveActiveShelfForWorkspace(wsId, shelfKey) {
    if (!wsId) return;
    var map = loadActiveShelvesMap();
    if (shelfKey) map[wsId] = shelfKey;
    else delete map[wsId];
    GH.safeSetStorage(STORAGE_ACTIVE_SHELVES, JSON.stringify(map));
  }

  /* ---------------- URL 与智能窗口复用路由 ---------------- */

  function getUrlParams() {
    try {
      return new URLSearchParams(location.search || '');
    } catch (_) {
      return { get: function () { return ''; } };
    }
  }

  function buildHomeUrl(wsId) {
    return wsId ? ('./index.html?ws=' + encodeURIComponent(wsId)) : './index.html';
  }

  function buildBookUrl(wsId, bookId, route) {
    var params = new URLSearchParams();
    if (wsId) params.set('ws', wsId);
    if (bookId) params.set('book', bookId);
    if (route) params.set('route', route);
    return './book.html?' + params.toString();
  }

  function getBookWindowName(wsId, bookId) {
    return 'dochub_book_' + hash32Hex((wsId || '') + '::' + (bookId || ''));
  }

  /* ---------------- IndexedDB 本地目录句柄共享 ---------------- */

  function openHandleDb() {
    return new Promise(function (resolve) {
      if (!root.indexedDB) { resolve(null); return; }
      try {
        var req = root.indexedDB.open(IDB_HANDLE_DB, 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(IDB_HANDLE_STORE)) {
            db.createObjectStore(IDB_HANDLE_STORE);
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbPutHandle(key, handle) {
    if (!key || !handle) return;
    try {
      var db = await openHandleDb();
      if (!db) return;
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_HANDLE_STORE, 'readwrite');
        tx.objectStore(IDB_HANDLE_STORE).put(handle, key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    } catch (_) {}
  }

  async function idbGetHandle(key) {
    if (!key) return null;
    try {
      var db = await openHandleDb();
      if (!db) return null;
      return await new Promise(function (resolve) {
        var tx = db.transaction(IDB_HANDLE_STORE, 'readonly');
        var req = tx.objectStore(IDB_HANDLE_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    } catch (_) {
      return null;
    }
  }

  async function idbDeleteHandle(key) {
    if (!key) return;
    try {
      var db = await openHandleDb();
      if (!db) return;
      await new Promise(function (resolve) {
        var tx = db.transaction(IDB_HANDLE_STORE, 'readwrite');
        tx.objectStore(IDB_HANDLE_STORE).delete(key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    } catch (_) {}
  }

  async function idbLoadAllHandles() {
    var map = {};
    try {
      var db = await openHandleDb();
      if (!db) return map;
      await new Promise(function (resolve) {
        var tx = db.transaction(IDB_HANDLE_STORE, 'readonly');
        var req = tx.objectStore(IDB_HANDLE_STORE).openCursor();
        req.onsuccess = function (e) {
          var cursor = e.target.result;
          if (cursor) {
            map[cursor.key] = cursor.value;
            cursor.continue();
          } else {
            resolve();
          }
        };
        req.onerror = function () { resolve(); };
      });
    } catch (_) {}
    return map;
  }

  async function resolveWorkspaceFsHandle(ws, fallbackBookId) {
    if (!ws) return null;
    var h = await idbGetHandle(ws.id);
    if (h) return h;
    if (fallbackBookId) {
      h = await idbGetHandle(fallbackBookId);
      if (h) {
        await idbPutHandle(ws.id, h);
        return h;
      }
    }
    var books = ws.books || [];
    for (var i = 0; i < books.length; i++) {
      h = await idbGetHandle(books[i].id);
      if (h) {
        await idbPutHandle(ws.id, h);
        return h;
      }
    }
    return null;
  }

  async function queryDirReadPermission(dirHandle) {
    if (!dirHandle) return 'missing';
    if (typeof dirHandle.queryPermission !== 'function') return 'granted';
    try {
      return await dirHandle.queryPermission({ mode: 'read' });
    } catch (_) {
      return 'prompt';
    }
  }

  async function requestDirReadPermission(dirHandle) {
    if (!dirHandle) return false;
    var cur = await queryDirReadPermission(dirHandle);
    if (cur === 'granted') return true;
    if (typeof dirHandle.requestPermission === 'function') {
      try {
        var res = await dirHandle.requestPermission({ mode: 'read' });
        return res === 'granted';
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  /* ---------------- 工作空间序列化与旧书架迁移 ---------------- */

  function normalizeBookEntry(raw, wsId) {
    var sub = Parser ? Parser.normalizePath(raw.subpath) : String(raw.subpath || '');
    return {
      id: raw.id || makeStableBookId(wsId, sub),
      name: String(raw.name || (sub ? sub.split('/').pop() : '未命名书籍')).trim(),
      description: String(raw.description || '').trim(),
      docCount: Math.max(0, Number(raw.docCount) || 0),
      audioCount: Math.max(0, Number(raw.audioCount) || 0),
      subpath: sub,
      accent: raw.accent || 'emerald'
    };
  }

  function normalizeWorkspace(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var kind = raw.kind || (raw.isFsHandle ? 'fs' : (raw.isLocal ? 'local-server' : 'github'));
    var id = raw.id || makeWorkspaceId(kind, (raw.owner || '') + '_' + (raw.repo || raw.name || 'ws'));
    var books = Array.isArray(raw.books)
      ? raw.books.map(function (b) { return normalizeBookEntry(b, id); })
      : [];
    return {
      id: id,
      kind: kind,
      name: String(raw.name || raw.repo || '未命名工作空间').trim(),
      owner: String(raw.owner || (kind === 'github' ? '' : 'local')).trim(),
      repo: String(raw.repo || raw.name || '').trim(),
      branch: String(raw.branch || (kind === 'github' ? 'main' : 'local')).trim(),
      rootSubpath: Parser ? Parser.normalizePath(raw.rootSubpath) : String(raw.rootSubpath || ''),
      accent: raw.accent || (books[0] && books[0].accent) || 'emerald',
      token: String(raw.token || '').trim(),
      localRootId: String(raw.localRootId || '').trim(),
      books: books,
      updatedAt: Number(raw.updatedAt || Date.now())
    };
  }

  /* 将旧版扁平 sources 数组按「仓库/本地目录」归并成工作空间（保留原 book.id 以延续阅读进度） */
  function migrateLegacySourcesArray(legacyList) {
    if (!Array.isArray(legacyList) || !legacyList.length) return [];
    var wsMap = {};
    var order = [];

    legacyList.forEach(function (src) {
      if (!src || src.isDemo) return;
      // serve-local 挂载书由本地服务端实时发现，不迁入持久化工作空间
      if (src.isLocal && !src.isFsHandle) return;

      var isFs = Boolean(src.isFsHandle);
      var key = isFs
        ? ('fs::' + String(src.repo || src.group || src.id))
        : ('gh::' + String(src.owner || '').toLowerCase() + '/' + String(src.repo || '').toLowerCase() + '@' + String(src.branch || 'main'));

      if (!wsMap[key]) {
        var wsName = isFs
          ? String(src.repo || (src.group || '').replace(/^本地\s*·\s*/, '') || '本地目录')
          : String(src.repo || src.group || 'GitHub 仓库');
        var wsId = 'ws_' + (isFs ? 'fs_' : 'gh_') + hash32Hex(key) + '_' + safeSlug(wsName).slice(0, 16);
        wsMap[key] = {
          id: wsId,
          kind: isFs ? 'fs' : 'github',
          name: wsName,
          owner: isFs ? 'local' : String(src.owner || '').trim(),
          repo: String(src.repo || wsName).trim(),
          branch: isFs ? 'local' : String(src.branch || 'main').trim(),
          rootSubpath: '',
          accent: src.accent || 'emerald',
          token: String(src.token || '').trim(),
          localRootId: '',
          books: [],
          updatedAt: Date.now()
        };
        order.push(key);
      }

      var ws = wsMap[key];
      if (!ws.token && src.token) ws.token = String(src.token).trim();

      var sub = Parser ? Parser.normalizePath(src.subpath) : String(src.subpath || '');
      var dup = ws.books.some(function (b) { return b.subpath === sub; });
      if (!dup) {
        ws.books.push({
          id: src.id || makeStableBookId(ws.id, sub),
          name: String(src.name || (sub ? sub.split('/').pop() : ws.name)).trim(),
          subpath: sub,
          accent: src.accent || ws.accent || 'emerald'
        });
      }
    });

    return order.map(function (k) { return wsMap[k]; });
  }

  function loadPersistedWorkspaces() {
    try {
      var rawV2 = GH.safeGetStorage(STORAGE_WORKSPACES, '');
      if (rawV2) {
        var parsedV2 = JSON.parse(rawV2);
        if (Array.isArray(parsedV2)) {
          return parsedV2.map(normalizeWorkspace).filter(Boolean);
        }
      }
    } catch (_) {}

    // 自动迁移旧版 dochub_sources_v1（不删旧键，回退零风险）
    try {
      var rawLegacy = GH.safeGetStorage(STORAGE_LEGACY_SOURCES, '');
      if (rawLegacy) {
        var legacyArr = JSON.parse(rawLegacy);
        var migrated = migrateLegacySourcesArray(legacyArr);
        if (migrated.length) {
          savePersistedWorkspaces(migrated);
          return migrated;
        }
      }
    } catch (_) {}

    return [];
  }

  function savePersistedWorkspaces(list) {
    var clean = (list || [])
      .filter(function (w) { return w && w.kind !== 'local-server'; })
      .map(normalizeWorkspace)
      .filter(Boolean);
    GH.safeSetStorage(STORAGE_WORKSPACES, JSON.stringify(clean));
  }

  /* 迁移旧版以 book.id 为键存下的 FileSystemDirectoryHandle 到对应 ws.id */
  async function syncLegacyHandlesForWorkspaces(workspaces) {
    var allHandles = await idbLoadAllHandles();
    for (var i = 0; i < workspaces.length; i++) {
      var ws = workspaces[i];
      if (ws.kind !== 'fs' || allHandles[ws.id]) continue;
      for (var j = 0; j < (ws.books || []).length; j++) {
        var h = allHandles[ws.books[j].id];
        if (h) {
          await idbPutHandle(ws.id, h);
          allHandles[ws.id] = h;
          break;
        }
      }
    }
    return allHandles;
  }

  /* 合并扫描结果到已有工作空间：优先按 subpath 复用已有 book.id，目录归档迁移时按空间内唯一书名回退继承 book.id，确保续读进度不丢 */
  function mergeDiscoveredBooks(wsId, existingBooks, discoveredBooks) {
    var oldBySub = {};
    var oldByLeaf = {};
    var oldLeafCount = {};
    var newLeafCount = {};

    function leafOf(sub, fallbackName) {
      var clean = Parser.normalizePath(sub);
      return clean ? clean.split('/').pop() : String(fallbackName || '').trim();
    }

    (existingBooks || []).forEach(function (b) {
      var sub = Parser.normalizePath(b.subpath);
      oldBySub[sub] = b;
      var lf = leafOf(sub, b.name);
      if (lf) {
        oldLeafCount[lf] = (oldLeafCount[lf] || 0) + 1;
        oldByLeaf[lf] = b;
      }
    });

    (discoveredBooks || []).forEach(function (d) {
      var lf = leafOf(d.subpath, d.name);
      if (lf) newLeafCount[lf] = (newLeafCount[lf] || 0) + 1;
    });

    return (discoveredBooks || []).map(function (d) {
      var sub = Parser.normalizePath(d.subpath);
      var prev = oldBySub[sub];
      var movedShelf = false;
      if (!prev) {
        var lf = leafOf(sub, d.name);
        if (lf && oldLeafCount[lf] === 1 && newLeafCount[lf] === 1) {
          prev = oldByLeaf[lf];
          movedShelf = true;
        }
      }
      if (prev) {
        var prevLeaf = leafOf(prev.subpath, '');
        var curLeaf = leafOf(sub, '');
        var prevIsDefaultFolderTitle = !prev.name || prev.name === prevLeaf || prev.name === curLeaf;
        return {
          id: prev.id,
          name: (prevIsDefaultFolderTitle ? (d.name || prev.name) : prev.name) || d.name,
          description: String(d.description || prev.description || '').trim(),
          docCount: Math.max(0, Number(d.docCount != null ? d.docCount : prev.docCount) || 0),
          audioCount: Math.max(0, Number(d.audioCount != null ? d.audioCount : prev.audioCount) || 0),
          subpath: sub,
          accent: (movedShelf ? d.accent : prev.accent) || d.accent || 'emerald'
        };
      }
      return {
        id: makeStableBookId(wsId, sub),
        name: d.name,
        description: String(d.description || '').trim(),
        docCount: Math.max(0, Number(d.docCount) || 0),
        audioCount: Math.max(0, Number(d.audioCount) || 0),
        subpath: sub,
        accent: d.accent || 'emerald'
      };
    });
  }

  /* 并行读取已发现子书的 config.mts（命中 IndexedDB Blob SHA 缓存），提取正式排版书名 title 与一句话简介 description */
  async function enrichDiscoveredBooks(ws, discoveredBooks, globalToken, fsHandle) {
    var list = discoveredBooks || [];
    var tasks = list.filter(function (b) { return b && b.configNode; });
    if (!tasks.length) return list;

    var batchSize = 6;
    for (var i = 0; i < tasks.length; i += batchSize) {
      var slice = tasks.slice(i, i + batchSize);
      await Promise.all(slice.map(async function (item) {
        try {
          var cfgText = await fetchWorkspaceFileText(ws, item.configNode, globalToken, fsHandle, false);
          var meta = Parser.extractVitePressMeta(cfgText);
          if (meta.title) item.name = meta.title;
          if (meta.description) item.description = meta.description;
        } catch (_) {}
      }));
    }
    return list;
  }

  /* ---------------- 统一数据源读取（GitHub / 本地 FS / serve-local） ---------------- */

  async function walkDirHandle(dirHandle, curRel, out) {
    var ignore = { 'node_modules': 1, '.git': 1, '_archive': 1, 'cache': 1, 'dist': 1 };
    for await (var entry of dirHandle.values()) {
      if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
      if (entry.name.endsWith('~') && !/^(?:docs|documentation)~$/i.test(entry.name)) continue;
      var nextRel = curRel ? (curRel + '/' + entry.name) : entry.name;
      if (entry.kind === 'directory') {
        if (ignore[entry.name]) continue;
        if (entry.name.charAt(0) === '.' && entry.name !== '.vitepress') continue;
        await walkDirHandle(entry, nextRel, out);
      } else if (entry.kind === 'file') {
        if (entry.name.charAt(0) === '.') continue;
        if (!/\.(md|mts|ts|mjs|js|vue|css|json|mp3|wav|m4a|ogg|png|jpg|jpeg|webp|svg)$/i.test(entry.name)) continue;
        out.push({ path: nextRel, type: 'blob', sha: nextRel, handle: entry });
      }
    }
  }

  async function readHandleText(rootHandle, relPath) {
    var parts = String(relPath || '').split('/').filter(Boolean);
    var cur = rootHandle;
    for (var i = 0; i < parts.length - 1; i++) {
      cur = await cur.getDirectoryHandle(parts[i]);
    }
    var fh = await cur.getFileHandle(parts[parts.length - 1]);
    var file = await fh.getFile();
    return await file.text();
  }

  async function readHandleBytes(rootHandle, relPath) {
    var parts = String(relPath || '').split('/').filter(Boolean);
    var cur = rootHandle;
    for (var i = 0; i < parts.length - 1; i++) {
      cur = await cur.getDirectoryHandle(parts[i]);
    }
    var fh = await cur.getFileHandle(parts[parts.length - 1]);
    var file = await fh.getFile();
    var buf = await file.arrayBuffer();
    return new Uint8Array(buf);
  }

  async function fetchWorkspaceTree(ws, globalToken, fsHandle) {
    if (!ws) throw new Error('工作空间不存在');
    if (ws.kind === 'fs') {
      if (!fsHandle) {
        var missingErr = new Error('本地目录授权已失效，请返回主页重新打开本地目录');
        missingErr.code = 'FS_HANDLE_MISSING';
        throw missingErr;
      }
      var perm = await queryDirReadPermission(fsHandle);
      if (perm !== 'granted') {
        var permErr = new Error('浏览器需要一次点击授权才能读取该本地目录');
        permErr.code = 'FS_PERMISSION_REQUIRED';
        throw permErr;
      }
      var tree = [];
      await walkDirHandle(fsHandle, '', tree);
      return tree;
    }
    if (ws.kind === 'local-server') {
      var res = await fetch('/api/local/tree?root=' + encodeURIComponent(ws.localRootId), { cache: 'no-store' });
      if (!res.ok) throw new Error('本地目录读取失败 (' + res.status + ')');
      var data = await res.json();
      return Array.isArray(data.tree) ? data.tree : [];
    }
    return GH.fetchRepoTree(ws, globalToken);
  }

  async function fetchWorkspaceFileText(ws, node, globalToken, fsHandle, bypassCache) {
    if (ws.kind === 'fs') {
      if (!fsHandle) throw new Error('本地目录授权已失效');
      return await readHandleText(fsHandle, node.path);
    }
    if (ws.kind === 'local-server') {
      var res = await fetch('/api/local/file?root=' + encodeURIComponent(ws.localRootId) + '&path=' + encodeURIComponent(node.path), { cache: 'no-store' });
      if (!res.ok) throw new Error('本地文件读取失败: ' + node.path);
      return await res.text();
    }
    return GH.fetchBlobText(ws, globalToken, node.sha, Boolean(bypassCache));
  }

  async function fetchWorkspaceAudioBytes(ws, node, globalToken, fsHandle) {
    if (ws.kind === 'fs') {
      if (!fsHandle) throw new Error('本地目录授权已失效');
      return await readHandleBytes(fsHandle, node.path);
    }
    if (ws.kind === 'local-server') {
      var res = await fetch('/api/local/file?root=' + encodeURIComponent(ws.localRootId) + '&path=' + encodeURIComponent(node.path), { cache: 'no-store' });
      if (!res.ok) throw new Error('本地音频读取失败: ' + node.path);
      return new Uint8Array(await res.arrayBuffer());
    }
    return GH.fetchBlobAudioBytes(ws, globalToken, node.sha);
  }

  /* 探测 serve-local.mjs 挂载的本地根目录，每个挂载根生成一个独立工作空间 */
  async function discoverLocalServerWorkspaces() {
    if (location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') return [];
    try {
      var res = await fetch('/api/local/roots', { cache: 'no-store' });
      if (!res.ok) return [];
      var payload = await res.json();
      if (!payload || !Array.isArray(payload.roots) || !payload.roots.length) return [];

      var result = [];
      for (var i = 0; i < payload.roots.length; i++) {
        var rootInfo = payload.roots[i];
        var treeRes = await fetch('/api/local/tree?root=' + encodeURIComponent(rootInfo.id), { cache: 'no-store' });
        if (!treeRes.ok) continue;
        var treeData = await treeRes.json();
        var wsId = 'ws_local_' + rootInfo.id;
        var discovered = Parser.discoverSubBooksInTree(treeData.tree || [], 'local', rootInfo.label, 'local', '');
        if (!discovered.length) {
          discovered = [{ name: rootInfo.label, subpath: '', accent: 'emerald' }];
        }
        var localWsProbe = { id: wsId, kind: 'local-server', localRootId: rootInfo.id };
        await enrichDiscoveredBooks(localWsProbe, discovered, '', null);
        var books = discovered.map(function (b) {
          var sub = Parser.normalizePath(b.subpath);
          return {
            id: makeStableBookId(wsId, sub),
            name: b.name,
            description: String(b.description || '').trim(),
            docCount: Math.max(0, Number(b.docCount) || 0),
            audioCount: Math.max(0, Number(b.audioCount) || 0),
            subpath: sub,
            accent: b.accent || 'emerald'
          };
        });
        result.push({
          id: wsId,
          kind: 'local-server',
          name: rootInfo.label,
          owner: 'local',
          repo: rootInfo.label,
          branch: 'local',
          rootSubpath: '',
          accent: (books[0] && books[0].accent) || 'emerald',
          token: '',
          localRootId: rootInfo.id,
          books: books,
          updatedAt: Date.now()
        });
      }
      return result;
    } catch (_) {
      return [];
    }
  }

  /* 合并运行时工作空间（本地服务挂载置顶，其后为持久化工作空间） */
  async function loadAllWorkspaces() {
    var persisted = loadPersistedWorkspaces();
    var localServerList = await discoverLocalServerWorkspaces();
    return localServerList.concat(persisted);
  }

  /* 跨标签页同步：主题、Token、工作空间变更 */
  function subscribeCrossTabSync(handlers) {
    function onStorage(e) {
      if (!e || !e.key) return;
      if (e.key === STORAGE_THEME && handlers.onThemeChange) {
        handlers.onThemeChange(getStoredTheme() === 'dark');
      } else if (e.key === STORAGE_TOKEN && handlers.onTokenChange) {
        handlers.onTokenChange(getGlobalToken());
      } else if (e.key === STORAGE_WORKSPACES && handlers.onWorkspacesChange) {
        handlers.onWorkspacesChange(loadPersistedWorkspaces());
      }
    }
    window.addEventListener('storage', onStorage);
    return function () {
      window.removeEventListener('storage', onStorage);
    };
  }

  function copyTextWithFallback(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () {
        fallbackExecCopy(text);
      });
    } else {
      fallbackExecCopy(text);
    }
  }

  function fallbackExecCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
  }

  root.DocHubStore = {
    STORAGE_WORKSPACES: STORAGE_WORKSPACES,
    STORAGE_TOKEN: STORAGE_TOKEN,
    STORAGE_THEME: STORAGE_THEME,
    HOME_WINDOW_NAME: HOME_WINDOW_NAME,
    safeSlug: safeSlug,
    makeWorkspaceId: makeWorkspaceId,
    makeStableBookId: makeStableBookId,
    getStoredTheme: getStoredTheme,
    applyTheme: applyTheme,
    setStoredTheme: setStoredTheme,
    getGlobalToken: getGlobalToken,
    setGlobalToken: setGlobalToken,
    loadLastRoutesMap: loadLastRoutesMap,
    saveLastRoute: saveLastRoute,
    getLastWorkspaceId: getLastWorkspaceId,
    setLastWorkspaceId: setLastWorkspaceId,
    loadActiveShelvesMap: loadActiveShelvesMap,
    saveActiveShelfForWorkspace: saveActiveShelfForWorkspace,
    getUrlParams: getUrlParams,
    buildHomeUrl: buildHomeUrl,
    buildBookUrl: buildBookUrl,
    getBookWindowName: getBookWindowName,
    idbPutHandle: idbPutHandle,
    idbGetHandle: idbGetHandle,
    idbDeleteHandle: idbDeleteHandle,
    resolveWorkspaceFsHandle: resolveWorkspaceFsHandle,
    queryDirReadPermission: queryDirReadPermission,
    requestDirReadPermission: requestDirReadPermission,
    normalizeWorkspace: normalizeWorkspace,
    migrateLegacySourcesArray: migrateLegacySourcesArray,
    loadPersistedWorkspaces: loadPersistedWorkspaces,
    savePersistedWorkspaces: savePersistedWorkspaces,
    syncLegacyHandlesForWorkspaces: syncLegacyHandlesForWorkspaces,
    mergeDiscoveredBooks: mergeDiscoveredBooks,
    enrichDiscoveredBooks: enrichDiscoveredBooks,
    walkDirHandle: walkDirHandle,
    fetchWorkspaceTree: fetchWorkspaceTree,
    fetchWorkspaceFileText: fetchWorkspaceFileText,
    fetchWorkspaceAudioBytes: fetchWorkspaceAudioBytes,
    discoverLocalServerWorkspaces: discoverLocalServerWorkspaces,
    loadAllWorkspaces: loadAllWorkspaces,
    subscribeCrossTabSync: subscribeCrossTabSync,
    copyTextWithFallback: copyTextWithFallback
  };
})(window);
