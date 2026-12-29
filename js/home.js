/* Doc Hub · js/home.js
 * 网页 1：工作空间门户与书籍主页（左侧仅列工作空间，右侧展示当前工作空间全部书籍，点击书在新标签页打开 book.html）
 */
(function (root) {
  'use strict';

  var GH = root.DocHubGitHub;
  var Parser = root.DocHubParser;
  var Store = root.DocHubStore;

  function startHomeApp() {
    var bootEl = document.getElementById('dh-boot-fallback');
    if (!root.Vue) {
      if (bootEl) bootEl.textContent = '未能加载 Vue 3 运行时，请检查网络连接后刷新页面。';
      return;
    }
    if (bootEl) bootEl.style.display = 'none';

    // 固定主页窗口名，使阅读页点击「主页」(target="dochub_home") 时可精准复用当前标签页
    try { window.name = Store.HOME_WINDOW_NAME; } catch (_) {}

    var app = Vue.createApp({
      setup: function () {
        var isDark = Vue.ref(Store.applyTheme(Store.getStoredTheme()));
        function toggleTheme() {
          isDark.value = !isDark.value;
          Store.setStoredTheme(isDark.value);
        }

        var siblingAuth = GH.detectSiblingIdeaPoolAuth();
        var supportsDirectoryPicker = typeof root.showDirectoryPicker === 'function';
        var globalToken = Vue.ref(Store.getGlobalToken());
        var hasSiblingToken = Vue.ref(Boolean(siblingAuth && siblingAuth.token));

        var localServerWorkspaces = Vue.ref([]);
        var persistedWorkspaces = Vue.ref(Store.loadPersistedWorkspaces());
        var workspaces = Vue.computed(function () {
          return localServerWorkspaces.value.concat(persistedWorkspaces.value);
        });

        var activeWorkspaceId = Vue.ref('');
        var activeWorkspace = Vue.computed(function () {
          return workspaces.value.find(function (w) { return w.id === activeWorkspaceId.value; }) || workspaces.value[0] || null;
        });

        var activeShelfMap = Vue.ref(Store.loadActiveShelvesMap());
        var collapsedShelves = Vue.reactive({});
        var lastRoutesMap = Vue.ref(Store.loadLastRoutesMap());
        var bookFilterQuery = Vue.ref('');
        var mobileWsOpen = Vue.ref(false);
        var addWsModalOpen = Vue.ref(false);
        var settingsModalOpen = Vue.ref(false);
        var showTokenPlain = Vue.ref(false);
        var showManualBookForm = Vue.ref(false);
        var showImportBox = Vue.ref(false);
        var importExportJson = Vue.ref('');
        var addingWorkspace = Vue.ref(false);
        var scanningWsId = Vue.ref('');
        var pendingDeleteWsId = Vue.ref('');
        var pendingDeleteBookId = Vue.ref('');

        var toastText = Vue.ref('');
        var toastTone = Vue.ref('good');
        var toastTimer = null;
        function notify(msg, tone) {
          toastText.value = msg;
          toastTone.value = tone || 'good';
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(function () { toastText.value = ''; }, 3200);
        }

        var wsForm = Vue.reactive({
          owner: (siblingAuth && siblingAuth.owner) || '',
          repo: '',
          branch: 'main',
          rootSubpath: '',
          name: '',
          accent: 'emerald',
          token: ''
        });

        var manualBookForm = Vue.reactive({
          name: '',
          subpath: '',
          accent: 'emerald'
        });

        var workspaceShelves = Vue.computed(function () {
          var ws = activeWorkspace.value;
          if (!ws || !Array.isArray(ws.books) || !ws.books.length) return [];
          var map = {};
          var keys = [];
          ws.books.forEach(function (b) {
            var raw = Parser.extractShelfRaw(b.subpath, ws.rootSubpath);
            var key = raw || '__root__';
            if (!map[key]) {
              map[key] = {
                key: key,
                raw: raw,
                label: raw ? Parser.formatShelfLabel(raw) : '根目录书籍',
                accent: b.accent || ws.accent || 'emerald',
                books: []
              };
              keys.push(key);
            }
            map[key].books.push(b);
          });
          keys.sort(function (a, b) {
            if (a === '__root__') return 1;
            if (b === '__root__') return -1;
            return a.localeCompare(b, 'zh-CN', { numeric: true });
          });
          return keys.map(function (k) { return map[k]; });
        });

        var hasShelves = Vue.computed(function () {
          return workspaceShelves.value.some(function (s) { return s.raw !== ''; });
        });

        var activeShelfKey = Vue.computed(function () {
          var ws = activeWorkspace.value;
          if (!ws || !hasShelves.value) return '';
          var saved = activeShelfMap.value[ws.id] || '';
          if (saved && workspaceShelves.value.some(function (s) { return s.key === saved; })) {
            return saved;
          }
          return '';
        });

        var activeShelf = Vue.computed(function () {
          var key = activeShelfKey.value;
          if (!key) return null;
          return workspaceShelves.value.find(function (s) { return s.key === key; }) || null;
        });

        var isSearching = Vue.computed(function () {
          return Boolean(bookFilterQuery.value.trim());
        });

        function bookShelfLabel(ws, book) {
          if (!book) return '';
          var raw = Parser.extractShelfRaw(book.subpath, ws ? ws.rootSubpath : '');
          return raw ? Parser.formatShelfLabel(raw) : '';
        }

        function normalizeNameCompare(s) {
          return String(s || '').replace(/[\s·\-_:：/\\]/g, '').toLowerCase();
        }

        function bookCardPathFallback(ws, book) {
          if (!book || !book.subpath || book.description || hasShelves.value) return '';
          var leaf = book.subpath.split('/').pop() || '';
          if (!leaf || normalizeNameCompare(leaf) === normalizeNameCompare(book.name)) {
            return '';
          }
          return '/' + book.subpath;
        }

        var filteredBooks = Vue.computed(function () {
          var ws = activeWorkspace.value;
          if (!ws || !Array.isArray(ws.books)) return [];
          var q = bookFilterQuery.value.trim().toLowerCase();
          if (!q) {
            return activeShelf.value ? activeShelf.value.books : ws.books;
          }
          return ws.books.filter(function (b) {
            var sl = bookShelfLabel(ws, b).toLowerCase();
            return (b.name || '').toLowerCase().indexOf(q) !== -1 ||
              (b.description || '').toLowerCase().indexOf(q) !== -1 ||
              (b.subpath || '').toLowerCase().indexOf(q) !== -1 ||
              sl.indexOf(q) !== -1;
          });
        });

        function selectShelf(shelfKey) {
          var ws = activeWorkspace.value;
          if (!ws) return;
          var nextKey = shelfKey || '';
          var nextMap = Object.assign({}, activeShelfMap.value);
          if (nextKey) nextMap[ws.id] = nextKey;
          else delete nextMap[ws.id];
          activeShelfMap.value = nextMap;
          Store.saveActiveShelfForWorkspace(ws.id, nextKey);
          pendingDeleteBookId.value = '';
          mobileWsOpen.value = false;
        }

        function isShelfCollapsed(shelfKey) {
          var ws = activeWorkspace.value;
          var ck = (ws ? ws.id : '') + '::' + shelfKey;
          return Boolean(collapsedShelves[ck]);
        }

        function toggleShelfCollapse(shelfKey) {
          var ws = activeWorkspace.value;
          var ck = (ws ? ws.id : '') + '::' + shelfKey;
          collapsedShelves[ck] = !collapsedShelves[ck];
        }

        function persistAndSyncTitle() {
          Store.savePersistedWorkspaces(persistedWorkspaces.value);
          updatePageMeta();
        }

        function updatePageMeta() {
          var ws = activeWorkspace.value;
          if (ws) {
            document.title = ws.name + ' · 主页 · Doc Hub';
            Store.setLastWorkspaceId(ws.id);
            try {
              history.replaceState(null, '', Store.buildHomeUrl(ws.id));
            } catch (_) {}
          } else {
            document.title = 'Doc Hub · 工作空间与书架主页';
            try {
              history.replaceState(null, '', './index.html');
            } catch (_) {}
          }
        }

        function selectWorkspace(wsId) {
          if (!wsId) return;
          var sameWs = activeWorkspaceId.value === wsId;
          activeWorkspaceId.value = wsId;
          if (sameWs && activeShelfKey.value) {
            selectShelf('');
          }
          bookFilterQuery.value = '';
          showManualBookForm.value = false;
          pendingDeleteWsId.value = '';
          pendingDeleteBookId.value = '';
          mobileWsOpen.value = false;
          updatePageMeta();
        }

        function resolveInitialWorkspaceId() {
          var list = workspaces.value;
          if (!list.length) return '';
          var urlWs = Store.getUrlParams().get('ws') || '';
          if (urlWs && list.some(function (w) { return w.id === urlWs; })) return urlWs;
          var savedWs = Store.getLastWorkspaceId();
          if (savedWs && list.some(function (w) { return w.id === savedWs; })) return savedWs;
          return list[0].id;
        }

        /* ---------------- 展示辅助 ---------------- */

        function displayWsName(ws) {
          if (!ws) return '';
          return Parser.stripAtPrefix ? Parser.stripAtPrefix(ws.name) : (ws.name || '');
        }

        function displayBookTitle(book) {
          if (!book) return '';
          return Parser.stripAtPrefix ? Parser.stripAtPrefix(book.name) : (book.name || '');
        }

        function wsIcon(ws) {
          if (!ws) return '📁';
          if (ws.kind === 'local-server') return '💻';
          if (ws.kind === 'fs') return '📁';
          return '🔒';
        }

        function wsKindLabel(ws) {
          if (!ws) return '';
          if (ws.kind === 'local-server') return '本地服务';
          if (ws.kind === 'fs') return '本地目录';
          return 'GitHub 仓库';
        }

        function wsMetaLabel(ws) {
          if (!ws) return '';
          if (ws.kind === 'local-server') return 'serve-local';
          if (ws.kind === 'fs') return '浏览器本地目录';
          return ws.owner + '/' + ws.repo + (ws.rootSubpath ? ('/' + ws.rootSubpath) : '');
        }

        function wsFullPath(ws) {
          if (!ws) return '';
          if (ws.kind === 'local-server') return '127.0.0.1 · ' + ws.repo;
          if (ws.kind === 'fs') return '本地目录 · ' + ws.repo;
          return ws.owner + '/' + ws.repo + '@' + (ws.branch || 'main') + (ws.rootSubpath ? (' · /' + ws.rootSubpath) : '');
        }

        function getBookUrl(ws, book) {
          var lastRoute = lastRoutesMap.value[book.id] || '';
          return Store.buildBookUrl(ws.id, book.id, lastRoute);
        }

        function getBookWindowName(ws, book) {
          return Store.getBookWindowName(ws.id, book.id);
        }

        function bookProgressHint(bookId) {
          var route = lastRoutesMap.value[bookId];
          if (!route) return '从头开始';
          return '续读 ' + route;
        }

        /* ---------------- 工作空间增删与扫描 ---------------- */

        function openAddWsModal() {
          mobileWsOpen.value = false;
          addWsModalOpen.value = true;
        }

        async function addGithubWorkspace(shouldScan) {
          var owner = wsForm.owner.trim();
          var repo = wsForm.repo.trim();
          var branch = wsForm.branch.trim() || 'main';
          var rootSubpath = Parser.normalizePath(wsForm.rootSubpath);
          var customToken = wsForm.token.trim();

          if (!owner || !repo) {
            notify('请填写 Owner 与 Repo', 'warn');
            return;
          }

          var effToken = (customToken || globalToken.value || '').trim();
          if (shouldScan && !effToken) {
            notify('扫描私有仓库前，请先在「设置」中保存 GitHub Token', 'warn');
            settingsModalOpen.value = true;
            return;
          }

          var wsName = wsForm.name.trim() || (rootSubpath ? (repo + '/' + rootSubpath) : repo);
          var existing = persistedWorkspaces.value.find(function (w) {
            return w.kind === 'github' &&
              w.owner.toLowerCase() === owner.toLowerCase() &&
              w.repo.toLowerCase() === repo.toLowerCase() &&
              (w.branch || 'main') === branch &&
              Parser.normalizePath(w.rootSubpath) === rootSubpath;
          });

          addingWorkspace.value = true;
          try {
            var wsId = existing ? existing.id : Store.makeWorkspaceId('gh', owner + '_' + repo + '_' + rootSubpath);
            var books = [];

            if (shouldScan) {
              var probe = { kind: 'github', owner: owner, repo: repo, branch: branch, token: customToken };
              var tree = await Store.fetchWorkspaceTree(probe, globalToken.value, null);
              var discovered = Parser.discoverSubBooksInTree(tree, owner, repo, branch, rootSubpath);
              if (!discovered.length) {
                discovered = [{ name: wsName, subpath: rootSubpath, accent: wsForm.accent || 'emerald' }];
              }
              await Store.enrichDiscoveredBooks(probe, discovered, globalToken.value, null);
              books = Store.mergeDiscoveredBooks(wsId, existing ? existing.books : [], discovered);
            } else {
              var fallbackBook = { name: wsName, subpath: rootSubpath, accent: wsForm.accent || 'emerald' };
              books = Store.mergeDiscoveredBooks(wsId, existing ? existing.books : [], [fallbackBook]);
            }

            if (existing) {
              existing.name = wsName;
              existing.accent = wsForm.accent || existing.accent;
              if (customToken) existing.token = customToken;
              existing.books = books;
              existing.updatedAt = Date.now();
            } else {
              persistedWorkspaces.value.push({
                id: wsId,
                kind: 'github',
                name: wsName,
                owner: owner,
                repo: repo,
                branch: branch,
                rootSubpath: rootSubpath,
                accent: wsForm.accent || 'emerald',
                token: customToken,
                localRootId: '',
                books: books,
                updatedAt: Date.now()
              });
            }

            wsForm.repo = '';
            wsForm.rootSubpath = '';
            wsForm.name = '';
            wsForm.token = '';
            addWsModalOpen.value = false;
            selectWorkspace(wsId);
            persistAndSyncTitle();
            notify((existing ? '已更新工作空间：' : '已添加工作空间：') + wsName + '（' + books.length + ' 本书）');
          } catch (err) {
            notify(err && err.message ? err.message : '添加工作空间失败', 'warn');
          } finally {
            addingWorkspace.value = false;
          }
        }

        async function pickLocalDirectory() {
          if (typeof window.showDirectoryPicker !== 'function') {
            notify('当前浏览器不支持选择本地目录（请使用 Chrome / Edge）', 'warn');
            return;
          }
          try {
            var dirHandle = await window.showDirectoryPicker({ mode: 'read' });
            var existing = persistedWorkspaces.value.find(function (w) {
              return w.kind === 'fs' && w.repo === dirHandle.name;
            });
            var wsId = existing ? existing.id : Store.makeWorkspaceId('fs', dirHandle.name);
            await Store.idbPutHandle(wsId, dirHandle);

            var tree = [];
            await Store.walkDirHandle(dirHandle, '', tree);
            var discovered = Parser.discoverSubBooksInTree(tree, 'local', dirHandle.name, 'local', '');
            if (!discovered.length) {
              discovered = [{ name: dirHandle.name, subpath: '', accent: 'emerald' }];
            }
            await Store.enrichDiscoveredBooks({ id: wsId, kind: 'fs' }, discovered, '', dirHandle);
            var books = Store.mergeDiscoveredBooks(wsId, existing ? existing.books : [], discovered);

            if (existing) {
              existing.books = books;
              existing.updatedAt = Date.now();
            } else {
              persistedWorkspaces.value.push({
                id: wsId,
                kind: 'fs',
                name: dirHandle.name,
                owner: 'local',
                repo: dirHandle.name,
                branch: 'local',
                rootSubpath: '',
                accent: (books[0] && books[0].accent) || 'emerald',
                token: '',
                localRootId: '',
                books: books,
                updatedAt: Date.now()
              });
            }

            mobileWsOpen.value = false;
            selectWorkspace(wsId);
            persistAndSyncTitle();
            notify('已挂载本地工作空间：' + dirHandle.name + '（' + books.length + ' 本书）');
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            notify(err && err.message ? err.message : '打开本地目录失败', 'warn');
          }
        }

        async function rescanActiveWorkspace() {
          var ws = activeWorkspace.value;
          if (!ws) return;
          scanningWsId.value = ws.id;
          try {
            if (ws.kind === 'local-server') {
              localServerWorkspaces.value = await Store.discoverLocalServerWorkspaces();
              notify('已刷新本地服务工作空间书籍列表');
              return;
            }

            var fsHandle = null;
            if (ws.kind === 'fs') {
              fsHandle = await Store.resolveWorkspaceFsHandle(ws);
              if (!fsHandle) {
                notify('本地目录授权已失效，请重新点击「📁 本地目录」选择该文件夹', 'warn');
                return;
              }
              var granted = await Store.requestDirReadPermission(fsHandle);
              if (!granted) {
                notify('未授予本地目录读取权限', 'warn');
                return;
              }
            } else {
              var effToken = (ws.token || globalToken.value || '').trim();
              if (!effToken) {
                notify('请先在「设置」中填入 GitHub Token', 'warn');
                settingsModalOpen.value = true;
                return;
              }
            }

            var tree = await Store.fetchWorkspaceTree(ws, globalToken.value, fsHandle);
            var discovered = Parser.discoverSubBooksInTree(tree, ws.owner, ws.repo, ws.branch, ws.rootSubpath);
            if (!discovered.length) {
              discovered = [{ name: ws.name, subpath: ws.rootSubpath || '', accent: ws.accent || 'emerald' }];
            }
            await Store.enrichDiscoveredBooks(ws, discovered, globalToken.value, fsHandle);
            ws.books = Store.mergeDiscoveredBooks(ws.id, ws.books, discovered);
            ws.updatedAt = Date.now();
            persistAndSyncTitle();
            notify('扫描完成：共发现 ' + ws.books.length + ' 本书');
          } catch (err) {
            notify(err && err.message ? err.message : '扫描失败', 'warn');
          } finally {
            scanningWsId.value = '';
          }
        }

        function addManualBookToWorkspace() {
          var ws = activeWorkspace.value;
          if (!ws || ws.kind === 'local-server') return;
          var sub = Parser.normalizePath(manualBookForm.subpath);
          var name = manualBookForm.name.trim() || (sub ? sub.split('/').pop() : ws.name);
          var dup = (ws.books || []).some(function (b) { return Parser.normalizePath(b.subpath) === sub; });
          if (dup) {
            notify('该子路径对应的书籍已存在', 'warn');
            return;
          }
          ws.books.push({
            id: Store.makeStableBookId(ws.id, sub),
            name: name,
            subpath: sub,
            accent: manualBookForm.accent || ws.accent || 'emerald'
          });
          ws.updatedAt = Date.now();
          manualBookForm.name = '';
          manualBookForm.subpath = '';
          showManualBookForm.value = false;
          persistAndSyncTitle();
          notify('已添加书籍：' + name);
        }

        function requestRemoveBook(bookId) {
          var ws = activeWorkspace.value;
          if (!ws || ws.kind === 'local-server') return;
          if (pendingDeleteBookId.value === bookId) {
            var idx = ws.books.findIndex(function (b) { return b.id === bookId; });
            if (idx !== -1) {
              var removed = ws.books.splice(idx, 1)[0];
              ws.updatedAt = Date.now();
              persistAndSyncTitle();
              notify('已移除书籍：' + removed.name);
            }
            pendingDeleteBookId.value = '';
          } else {
            pendingDeleteBookId.value = bookId;
            setTimeout(function () {
              if (pendingDeleteBookId.value === bookId) pendingDeleteBookId.value = '';
            }, 3200);
          }
        }

        function requestRemoveWorkspace(wsId) {
          if (pendingDeleteWsId.value === wsId) {
            var idx = persistedWorkspaces.value.findIndex(function (w) { return w.id === wsId; });
            if (idx !== -1) {
              var removed = persistedWorkspaces.value.splice(idx, 1)[0];
              if (removed.kind === 'fs') {
                Store.idbDeleteHandle(removed.id);
              }
              activeWorkspaceId.value = workspaces.value[0] ? workspaces.value[0].id : '';
              persistAndSyncTitle();
              notify('已移除工作空间：' + removed.name);
            }
            pendingDeleteWsId.value = '';
          } else {
            pendingDeleteWsId.value = wsId;
            setTimeout(function () {
              if (pendingDeleteWsId.value === wsId) pendingDeleteWsId.value = '';
            }, 3500);
          }
        }

        /* ---------------- Token 与导入/导出 ---------------- */

        function saveGlobalToken() {
          Store.setGlobalToken(globalToken.value);
          notify('GitHub Token 已保存至当前浏览器');
        }

        function reuseSiblingToken() {
          var detected = GH.detectSiblingIdeaPoolAuth();
          if (!detected || !detected.token) {
            notify('当前域名下未检测到可复用的 Token', 'warn');
            return;
          }
          globalToken.value = detected.token;
          wsForm.owner = detected.owner || wsForm.owner;
          Store.setGlobalToken(detected.token);
          notify('已复用同源 GitHub Token');
        }

        function exportConfig() {
          var clean = persistedWorkspaces.value
            .filter(function (w) { return w.kind === 'github'; })
            .map(function (w) {
              var copy = Object.assign({}, w);
              delete copy.token;
              return copy;
            });
          importExportJson.value = JSON.stringify({ version: 2, workspaces: clean }, null, 2);
          showImportBox.value = true;
          Store.copyTextWithFallback(importExportJson.value);
          notify('已导出 ' + clean.length + ' 个 GitHub 工作空间并复制到剪贴板（不含密钥）');
        }

        function importConfig() {
          try {
            var raw = JSON.parse(importExportJson.value);
            var incoming = [];
            if (raw && Array.isArray(raw.workspaces)) {
              incoming = raw.workspaces.map(Store.normalizeWorkspace).filter(Boolean);
            } else if (Array.isArray(raw) && raw.length) {
              var isV2Arr = raw.some(function (item) { return item && Array.isArray(item.books); });
              incoming = isV2Arr
                ? raw.map(Store.normalizeWorkspace).filter(Boolean)
                : Store.migrateLegacySourcesArray(raw);
            }
            if (!incoming.length) {
              notify('未识别到有效的工作空间或书架数据', 'warn');
              return;
            }
            persistedWorkspaces.value = incoming;
            activeWorkspaceId.value = workspaces.value[0] ? workspaces.value[0].id : '';
            persistAndSyncTitle();
            showImportBox.value = false;
            notify('已导入 ' + incoming.length + ' 个工作空间');
          } catch (_) {
            notify('JSON 解析失败，请检查内容格式', 'warn');
          }
        }

        /* ---------------- 生命周期、已授权本地目录静默重扫与跨标签页同步 ---------------- */

        var unsubscribeSync = null;
        var silentScanBusy = false;
        var lastSilentScanAt = 0;

        function bookListSignature(books) {
          return (books || []).map(function (b) {
            return (b.name || '') + ':' + Parser.normalizePath(b.subpath) + ':' + (b.docCount || 0) + ':' + (b.audioCount || 0) + ':' + (b.description || '');
          }).join('|');
        }

        async function silentRefreshGrantedFsWorkspaces() {
          if (silentScanBusy || scanningWsId.value) return;
          var now = Date.now();
          if (now - lastSilentScanAt < 1200) return;
          silentScanBusy = true;
          lastSilentScanAt = now;
          try {
            var changed = false;
            for (var i = 0; i < persistedWorkspaces.value.length; i++) {
              var ws = persistedWorkspaces.value[i];
              if (!ws || ws.kind !== 'fs') continue;
              try {
                var fsHandle = await Store.resolveWorkspaceFsHandle(ws);
                if (!fsHandle) continue;
                var perm = await Store.queryDirReadPermission(fsHandle);
                if (perm !== 'granted') continue;
                var tree = [];
                await Store.walkDirHandle(fsHandle, '', tree);
                var discovered = Parser.discoverSubBooksInTree(tree, ws.owner, ws.repo, ws.branch, ws.rootSubpath);
                if (!discovered.length) {
                  discovered = [{ name: ws.name, subpath: ws.rootSubpath || '', accent: ws.accent || 'emerald' }];
                }
                await Store.enrichDiscoveredBooks(ws, discovered, '', fsHandle);
                var merged = Store.mergeDiscoveredBooks(ws.id, ws.books, discovered);
                if (bookListSignature(merged) !== bookListSignature(ws.books)) {
                  ws.books = merged;
                  ws.updatedAt = Date.now();
                  changed = true;
                }
              } catch (_) {}
            }
            if (changed) {
              persistAndSyncTitle();
            }
          } finally {
            silentScanBusy = false;
          }
        }

        /* 对旧缓存中尚无篇数与简介元数据的 GitHub 工作空间执行一次性后台静默补全，无需用户手动重扫 */
        async function silentHydrateMissingGithubMeta() {
          var changed = false;
          for (var i = 0; i < persistedWorkspaces.value.length; i++) {
            var ws = persistedWorkspaces.value[i];
            if (!ws || ws.kind !== 'github' || !Array.isArray(ws.books) || !ws.books.length) continue;
            var needsHydrate = ws.books.every(function (b) { return !b.docCount && !b.description; });
            if (!needsHydrate) continue;
            var effToken = (ws.token || globalToken.value || '').trim();
            if (!effToken) continue;
            try {
              var tree = await Store.fetchWorkspaceTree(ws, globalToken.value, null);
              var discovered = Parser.discoverSubBooksInTree(tree, ws.owner, ws.repo, ws.branch, ws.rootSubpath);
              if (!discovered.length) continue;
              await Store.enrichDiscoveredBooks(ws, discovered, globalToken.value, null);
              ws.books = Store.mergeDiscoveredBooks(ws.id, ws.books, discovered);
              ws.updatedAt = Date.now();
              changed = true;
            } catch (_) {}
          }
          if (changed) {
            persistAndSyncTitle();
          }
        }

        function onVisibilityChange() {
          if (document.visibilityState === 'visible') {
            silentRefreshGrantedFsWorkspaces();
          }
        }

        function onKeydown(e) {
          if (e.key === 'Escape') {
            addWsModalOpen.value = false;
            settingsModalOpen.value = false;
            mobileWsOpen.value = false;
          }
        }

        function onStorageForRoutes(e) {
          if (e && e.key === 'dochub_last_routes_v1') {
            lastRoutesMap.value = Store.loadLastRoutesMap();
          }
        }

        Vue.onMounted(async function () {
          window.addEventListener('keydown', onKeydown);
          window.addEventListener('storage', onStorageForRoutes);
          document.addEventListener('visibilitychange', onVisibilityChange);
          unsubscribeSync = Store.subscribeCrossTabSync({
            onThemeChange: function (dark) {
              isDark.value = dark;
              Store.applyTheme(dark ? 'dark' : 'light');
            },
            onTokenChange: function (tok) {
              globalToken.value = tok;
            },
            onWorkspacesChange: function (nextList) {
              persistedWorkspaces.value = nextList;
              if (!workspaces.value.some(function (w) { return w.id === activeWorkspaceId.value; })) {
                activeWorkspaceId.value = workspaces.value[0] ? workspaces.value[0].id : '';
              }
            }
          });

          await Store.syncLegacyHandlesForWorkspaces(persistedWorkspaces.value);
          await silentRefreshGrantedFsWorkspaces();
          localServerWorkspaces.value = await Store.discoverLocalServerWorkspaces();
          activeWorkspaceId.value = resolveInitialWorkspaceId();
          updatePageMeta();
          silentHydrateMissingGithubMeta();
        });

        Vue.onUnmounted(function () {
          window.removeEventListener('keydown', onKeydown);
          window.removeEventListener('storage', onStorageForRoutes);
          document.removeEventListener('visibilitychange', onVisibilityChange);
          if (unsubscribeSync) unsubscribeSync();
        });

        return {
          isDark: isDark,
          toggleTheme: toggleTheme,
          supportsDirectoryPicker: supportsDirectoryPicker,
          globalToken: globalToken,
          hasSiblingToken: hasSiblingToken,
          workspaces: workspaces,
          activeWorkspaceId: activeWorkspaceId,
          activeWorkspace: activeWorkspace,
          workspaceShelves: workspaceShelves,
          hasShelves: hasShelves,
          activeShelfKey: activeShelfKey,
          activeShelf: activeShelf,
          isSearching: isSearching,
          bookFilterQuery: bookFilterQuery,
          filteredBooks: filteredBooks,
          mobileWsOpen: mobileWsOpen,
          addWsModalOpen: addWsModalOpen,
          settingsModalOpen: settingsModalOpen,
          showTokenPlain: showTokenPlain,
          showManualBookForm: showManualBookForm,
          showImportBox: showImportBox,
          importExportJson: importExportJson,
          addingWorkspace: addingWorkspace,
          scanningWsId: scanningWsId,
          pendingDeleteWsId: pendingDeleteWsId,
          pendingDeleteBookId: pendingDeleteBookId,
          toastText: toastText,
          toastTone: toastTone,
          wsForm: wsForm,
          manualBookForm: manualBookForm,
          selectWorkspace: selectWorkspace,
          selectShelf: selectShelf,
          isShelfCollapsed: isShelfCollapsed,
          toggleShelfCollapse: toggleShelfCollapse,
          bookShelfLabel: bookShelfLabel,
          bookCardPathFallback: bookCardPathFallback,
          displayWsName: displayWsName,
          displayBookTitle: displayBookTitle,
          wsIcon: wsIcon,
          wsKindLabel: wsKindLabel,
          wsMetaLabel: wsMetaLabel,
          wsFullPath: wsFullPath,
          getBookUrl: getBookUrl,
          getBookWindowName: getBookWindowName,
          bookProgressHint: bookProgressHint,
          openAddWsModal: openAddWsModal,
          addGithubWorkspace: addGithubWorkspace,
          pickLocalDirectory: pickLocalDirectory,
          rescanActiveWorkspace: rescanActiveWorkspace,
          addManualBookToWorkspace: addManualBookToWorkspace,
          requestRemoveBook: requestRemoveBook,
          requestRemoveWorkspace: requestRemoveWorkspace,
          saveGlobalToken: saveGlobalToken,
          reuseSiblingToken: reuseSiblingToken,
          exportConfig: exportConfig,
          importConfig: importConfig
        };
      }
    });

    app.mount('#app');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startHomeApp);
  } else {
    startHomeApp();
  }
})(window);
