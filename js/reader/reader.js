/* Doc Hub · js/reader/reader.js
 * L2 阅读页顶层指挥：编排书籍加载、目录路由、大纲滚动与弹窗，委托 TtsController 与 SfcLoader 执行重活。
 */
(function (root) {
  'use strict';

  var GH = root.DocHubGitHub;
  var Parser = root.DocHubParser;
  var Store = root.DocHubStore;
  var Cleaner = root.DocHubTtsCleaner;
  var TtsController = root.DocHubTtsController;
  var SfcLoader = root.DocHubSfcLoader;

  var VOL_KICKER_RE = /^(第?[零一二三四五六七八九十百\d]+[卷篇部章辑回]|[卷篇部章辑]\s*[零一二三四五六七八九十百\d]+|(?:前置|先导|导论|导读|基础|进阶|核心|实战|造轮子|终)[篇卷章]|附录[零一二三四五六七八九十\dA-Za-z]*)\s*(?:[：:]|\s*·\s*)(.+)$/;
  var GROUP_TAIL_COUNT_RE = /^(.+?)\s*·\s*(\d+)\s*[篇首讲章]$/;
  var EMBEDDED_COUNT_RE = /\d+\s*[篇首讲章]/;
  var ITEM_DOT_SEP_RE = /^(\d{1,4}(?:[.-]\d{1,2})?)\s*·\s*(.+)$/;
  var ITEM_SECTION_NUM_RE = /^(\d{1,2}\.\d{1,2})\s+(.+)$/;
  var ITEM_ORDINAL_DOT_RE = /^(\d{1,3})\.\s+(.+)$/;

  function padSingleDigit(numStr) {
    return /^\d$/.test(numStr) ? ('0' + numStr) : numStr;
  }

  function splitGroupHeading(rawText) {
    var text = String(rawText || '').trim();
    var explicitCount = '';
    var tailMatch = text.match(GROUP_TAIL_COUNT_RE);
    if (tailMatch) {
      text = tailMatch[1].trim();
      explicitCount = tailMatch[2];
    }
    var m = text.match(VOL_KICKER_RE);
    if (m) {
      return {
        kicker: m[1].replace(/\s+/g, ''),
        title: m[2].trim(),
        explicitCount: explicitCount,
        hasEmbeddedCount: EMBEDDED_COUNT_RE.test(m[2])
      };
    }
    return {
      kicker: '',
      title: text,
      explicitCount: explicitCount,
      hasEmbeddedCount: EMBEDDED_COUNT_RE.test(text)
    };
  }

  function splitChapterItem(rawText, rawLink) {
    var text = String(rawText || '').trim();
    var m = text.match(ITEM_DOT_SEP_RE);
    if (m) return { displayNum: padSingleDigit(m[1]), displayLabel: m[2].trim() };
    m = text.match(ITEM_SECTION_NUM_RE);
    if (m) return { displayNum: m[1], displayLabel: m[2].trim() };
    m = text.match(ITEM_ORDINAL_DOT_RE);
    if (m) return { displayNum: padSingleDigit(m[1]), displayLabel: m[2].trim() };

    var cleanLink = String(rawLink || '').replace(/\/+$/, '');
    var leaf = cleanLink.split('/').pop() || '';
    if (leaf && !/^(?:index|readme)$/i.test(leaf)) {
      var lm = leaf.match(/^(\d{1,4})[-_]/);
      if (lm) return { displayNum: padSingleDigit(lm[1]), displayLabel: text };
    }
    return { displayNum: '', displayLabel: text };
  }

  function decorateSidebarNode(node) {
    var routeSet = {};
    var itemCount = 0;
    var items = (node.items || []).map(function (it) {
      var link = Parser.normalizeRouteLink(it.link);
      var parsed = splitChapterItem(it.text, link);
      if (link && !routeSet[link]) {
        routeSet[link] = true;
        itemCount++;
      }
      return {
        text: it.text,
        link: link,
        displayNum: parsed.displayNum,
        displayLabel: parsed.displayLabel
      };
    });
    var subGroups = (node.subGroups || []).map(function (sg) {
      var child = decorateSidebarNode(sg);
      Object.keys(child.routeSet).forEach(function (rk) {
        if (!routeSet[rk]) {
          routeSet[rk] = true;
          itemCount++;
        }
      });
      return child;
    });
    var head = splitGroupHeading(node.text);
    var displayCount = head.explicitCount || (!head.hasEmbeddedCount && itemCount > 1 ? String(itemCount) : '');
    return {
      text: node.text,
      collapsed: Boolean(node.collapsed),
      displayKicker: head.kicker,
      displayTitle: head.title,
      displayCount: displayCount,
      routeSet: routeSet,
      items: items,
      subGroups: subGroups
    };
  }

  function decorateSidebarTree(rawGroups) {
    return (rawGroups || []).map(decorateSidebarNode);
  }

  function startReaderApp() {
    var bootEl = document.getElementById('dh-boot-fallback');
    if (!root.Vue) {
      if (bootEl) bootEl.textContent = '未能加载 Vue 3 运行时，请检查网络连接后刷新页面。';
      return;
    }
    if (bootEl) bootEl.style.display = 'none';

    var Vue = root.Vue;

    var app = Vue.createApp({
      setup: function () {
        var isDark = Vue.ref(Store.applyTheme(Store.getStoredTheme()));
        var siblingAuth = GH.detectSiblingIdeaPoolAuth();
        var globalToken = Vue.ref(Store.getGlobalToken());
        var hasSiblingToken = Vue.ref(Boolean(siblingAuth && siblingAuth.token));

        var activeWorkspace = Vue.ref(null);
        var activeBook = Vue.ref(null);
        var activeFsHandle = null;
        var bookNotFound = Vue.ref(false);
        var needsFsPermission = Vue.ref(false);

        var bookTitle = Vue.ref('');
        var sidebarGroups = Vue.ref([]);
        var currentRoute = Vue.ref('/index');
        var currentFrontmatter = Vue.ref({});
        var currentOutline = Vue.ref([]);
        var activeHeadingSlug = Vue.ref('');
        var loadingBook = Vue.ref(false);
        var loadingPage = Vue.ref(false);
        var errorMessage = Vue.ref('');
        var scrollProgress = Vue.ref(0);
        var currentRawMd = Vue.ref('');

        var mobileDrawerOpen = Vue.ref(false);
        var mobileTocOpen = Vue.ref(false);
        var drawerTab = Vue.ref('chapters');
        var fabPos = Vue.ref(null);
        var fabDragging = Vue.ref(false);
        var searchModalOpen = Vue.ref(false);
        var tokenModalOpen = Vue.ref(false);
        var showTokenPlain = Vue.ref(false);
        var searchQuery = Vue.ref('');

        var toastText = Vue.ref('');
        var toastTone = Vue.ref('good');
        var toastTimer = null;
        var resizeGeoTimer = 0;
        var articleResizeObserver = null;

        var activeBookCtx = {
          treeMap: {},
          bookMdMap: {},
          bookAudioMap: {},
          bookAudioMetaMap: {},
          customComponents: {}
        };

        function notify(msg, tone) {
          toastText.value = msg;
          toastTone.value = tone || 'good';
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(function () { toastText.value = ''; }, 3200);
        }

        var displayBookName = Vue.computed(function () {
          if (bookTitle.value) return bookTitle.value;
          if (activeBook.value) return activeBook.value.name;
          return '未选择书籍';
        });

        var bookAccent = Vue.computed(function () {
          if (activeBook.value && activeBook.value.accent) return activeBook.value.accent;
          if (activeWorkspace.value && activeWorkspace.value.accent) return activeWorkspace.value.accent;
          return 'emerald';
        });

        var homeUrl = Vue.computed(function () {
          return Store.buildHomeUrl(activeWorkspace.value ? activeWorkspace.value.id : '');
        });
        var homeWindowName = Store.HOME_WINDOW_NAME;

        var hasRepoAudio = Vue.computed(function () {
          return Boolean(activeBookCtx.bookAudioMap && activeBookCtx.bookAudioMap[currentRoute.value]);
        });

        var flatChapters = Vue.computed(function () {
          var list = [];
          var seen = {};
          function walk(node, pathPrefix) {
            var prefix = pathPrefix ? (pathPrefix + ' / ' + node.text) : node.text;
            (node.items || []).forEach(function (it) {
              if (it.link && !seen[it.link]) {
                seen[it.link] = true;
                list.push({ group: prefix, text: it.text, link: it.link });
              }
            });
            (node.subGroups || []).forEach(function (sg) { walk(sg, prefix); });
          }
          (sidebarGroups.value || []).forEach(function (g) { walk(g, ''); });
          return list;
        });

        var prevNext = Vue.computed(function () {
          var list = flatChapters.value;
          var idx = list.findIndex(function (c) { return c.link === currentRoute.value; });
          return {
            prev: idx > 0 ? list[idx - 1] : null,
            next: (idx >= 0 && idx < list.length - 1) ? list[idx + 1] : null
          };
        });

        var activeChapterOrdinal = Vue.computed(function () {
          var idx = flatChapters.value.findIndex(function (c) { return c.link === currentRoute.value; });
          return idx >= 0 ? (idx + 1) : 0;
        });

        var allGroupsCollapsed = Vue.computed(function () {
          var groups = sidebarGroups.value || [];
          return groups.length > 0 && groups.every(function (g) { return Boolean(g.collapsed); });
        });

        function expandAncestorsForRoute(groups, route) {
          if (!route || !Array.isArray(groups)) return;
          groups.forEach(function (g) {
            if (g.routeSet && g.routeSet[route]) {
              g.collapsed = false;
              if (g.subGroups && g.subGroups.length) expandAncestorsForRoute(g.subGroups, route);
            }
          });
        }

        function scrollActiveNavIntoView(smooth) {
          var container = document.querySelector('.dh-sidebar-scroll');
          if (!container) return;
          var activeEl = container.querySelector('.dh-nav-tree-item.active');
          if (!activeEl) return;
          var cRect = container.getBoundingClientRect();
          if (cRect.height <= 0) return;
          var aRect = activeEl.getBoundingClientRect();
          var pad = 44;
          if (aRect.top >= cRect.top + pad && aRect.bottom <= cRect.bottom - pad) return;
          var targetTop = container.scrollTop + (aRect.top - cRect.top) - (cRect.height * 0.34);
          container.scrollTo({ top: Math.max(0, targetTop), behavior: smooth ? 'smooth' : 'auto' });
        }

        function toggleAllGroups() {
          var shouldCollapse = !allGroupsCollapsed.value;
          function applyCollapse(list) {
            (list || []).forEach(function (g) {
              g.collapsed = shouldCollapse;
              if (!shouldCollapse && g.subGroups && g.subGroups.length) applyCollapse(g.subGroups);
            });
          }
          applyCollapse(sidebarGroups.value);
          if (!shouldCollapse) {
            Vue.nextTick(function () { scrollActiveNavIntoView(true); });
          }
        }

        function locateCurrentChapter() {
          drawerTab.value = 'chapters';
          expandAncestorsForRoute(sidebarGroups.value, currentRoute.value);
          Vue.nextTick(function () { scrollActiveNavIntoView(true); });
        }

        var filteredChapters = Vue.computed(function () {
          var q = searchQuery.value.trim().toLowerCase();
          if (!q) return flatChapters.value;
          return flatChapters.value.filter(function (c) {
            return c.text.toLowerCase().indexOf(q) !== -1 ||
              c.group.toLowerCase().indexOf(q) !== -1 ||
              c.link.toLowerCase().indexOf(q) !== -1;
          });
        });

        function formatChapterTitleForMedia() {
          var hit = flatChapters.value.find(function (c) { return c.link === currentRoute.value; });
          return hit ? hit.text : displayBookName.value;
        }

        /* ---------------- 组装子指挥：听书控制器 & SFC 渲染器 ---------------- */

        var tts = TtsController.create({
          getWorkspace: function () { return activeWorkspace.value; },
          getGlobalToken: function () { return globalToken.value; },
          getFsHandle: function () { return activeFsHandle; },
          getRawMd: function () { return currentRawMd.value; },
          getAudioEntry: function () { return activeBookCtx.bookAudioMap[currentRoute.value] || null; },
          getAudioMetaNode: function () { return activeBookCtx.bookAudioMetaMap[currentRoute.value] || null; },
          getChapterTitle: formatChapterTitleForMedia,
          getBookName: function () { return displayBookName.value; },
          getIsDark: function () { return isDark.value; },
          getAccent: function () { return bookAccent.value; },
          notify: notify,
          onAutoNextChapter: function () {
            if (!prevNext.value.next) return;
            notify('本章听完，自动连播下一章：' + prevNext.value.next.text);
            loadChapter(prevNext.value.next.link, '', false).then(function () {
              tts.startForChapter();
            });
          }
        });

        var sfc = SfcLoader.create({
          isDark: isDark,
          displayBookName: displayBookName,
          currentRoute: currentRoute,
          getGlobalToken: function () { return globalToken.value; },
          getFsHandle: function () { return activeFsHandle; },
          navigateToRoute: navigateToRoute
        });

        function toggleTheme() {
          isDark.value = !isDark.value;
          Store.setStoredTheme(isDark.value);
          tts.syncPipTheme();
        }

        /* ---------------- 正文辅助注入与尺寸观察 ---------------- */

        function injectHeadingPlayButtons() {
          var host = document.getElementById('dh-article-mount');
          if (!host) return;
          var headings = host.querySelectorAll('h1, h2, h3');
          for (var i = 0; i < headings.length; i++) {
            var h = headings[i];
            if (h.querySelector('.dh-heading-play-btn')) continue;
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'dh-heading-play-btn';
            btn.title = '从这一节开始听书';
            btn.innerHTML = '▶';
            btn.dataset.ttsAnchor = Cleaner ? Cleaner.normalizeAnchorText(h.textContent || '') : '';
            h.appendChild(btn);
          }
        }

        function observeArticleHeight() {
          if (articleResizeObserver) {
            try { articleResizeObserver.disconnect(); } catch (_) {}
            articleResizeObserver = null;
          }
          if (typeof ResizeObserver === 'undefined') return;
          var host = document.getElementById('dh-article-mount');
          if (!host) return;
          articleResizeObserver = new ResizeObserver(onWindowResize);
          articleResizeObserver.observe(host);
        }

        /* ---------------- 路由、章节加载与书籍加载 ---------------- */

        function resolveInternalLink(rawHref) {
          if (!rawHref) return null;
          var parts = rawHref.split('#');
          var pathPart = parts[0];
          var hashPart = parts[1] || '';
          if (!pathPart) return { route: currentRoute.value, hash: hashPart };
          if (/^(?:https?:|mailto:|tel:)/i.test(pathPart)) return null;

          var resolved = pathPart;
          if (pathPart.charAt(0) !== '/') {
            var curSegs = currentRoute.value.split('/').filter(Boolean);
            curSegs.pop();
            pathPart.split('/').forEach(function (seg) {
              if (!seg || seg === '.') return;
              if (seg === '..') curSegs.pop();
              else curSegs.push(seg);
            });
            resolved = '/' + curSegs.join('/');
          }
          return { route: Parser.normalizeRouteLink(resolved), hash: hashPart };
        }

        function updateReaderUrlAndTitle(route) {
          var ws = activeWorkspace.value;
          var book = activeBook.value;
          if (!ws || !book) return;
          try { history.replaceState(null, '', Store.buildBookUrl(ws.id, book.id, route)); } catch (_) {}
          var hit = flatChapters.value.find(function (c) { return c.link === route; });
          document.title = (hit && hit.text)
            ? (hit.text + ' · ' + displayBookName.value + ' · Doc Hub')
            : (displayBookName.value + ' · Doc Hub');
        }

        function scrollToAnchor(slug) {
          var decoded = slug;
          try { decoded = decodeURIComponent(slug); } catch (_) {}
          var el = document.getElementById(decoded) || document.getElementById(slug);
          if (el) {
            activeHeadingSlug.value = el.id;
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }

        function selectOutlineHeading(slug) {
          mobileTocOpen.value = false;
          mobileDrawerOpen.value = false;
          scrollToAnchor(slug);
        }

        /* ---------------- 可拖拽悬浮本页目录球 ---------------- */
        var FAB_SIZE = 44;
        var FAB_MARGIN = 12;
        var FAB_STORAGE_KEY = 'dochub_toc_fab_pos_v1';

        function clampFabPos(x, y) {
          var vw = window.innerWidth || 393;
          var vh = window.innerHeight || 740;
          var minX = FAB_MARGIN;
          var maxX = Math.max(minX, vw - FAB_SIZE - FAB_MARGIN);
          var minY = 60;
          var maxY = Math.max(minY, vh - FAB_SIZE - FAB_MARGIN);
          return {
            x: Math.round(Math.min(maxX, Math.max(minX, x))),
            y: Math.round(Math.min(maxY, Math.max(minY, y)))
          };
        }

        function initFabPos() {
          var vw = window.innerWidth || 393;
          var vh = window.innerHeight || 740;
          var fallback = clampFabPos(vw - FAB_SIZE - 14, vh - FAB_SIZE - 84);
          try {
            var raw = localStorage.getItem(FAB_STORAGE_KEY);
            if (raw) {
              var parsed = JSON.parse(raw);
              if (parsed && typeof parsed.x === 'number' && typeof parsed.y === 'number') {
                fabPos.value = clampFabPos(parsed.x, parsed.y);
                return;
              }
            }
          } catch (_) {}
          fabPos.value = fallback;
        }

        var fabStyle = Vue.computed(function () {
          if (!fabPos.value) return {};
          return {
            left: fabPos.value.x + 'px',
            top: fabPos.value.y + 'px'
          };
        });

        var fabPanelPlacement = Vue.computed(function () {
          var pos = fabPos.value;
          var vw = window.innerWidth || 393;
          var vh = window.innerHeight || 740;
          var cx = pos ? (pos.x + FAB_SIZE / 2) : (vw - 36);
          var cy = pos ? (pos.y + FAB_SIZE / 2) : (vh - 106);
          return {
            'align-left': cx < vw / 2,
            'align-right': cx >= vw / 2,
            'open-down': cy < vh / 2,
            'open-up': cy >= vh / 2
          };
        });

        function onFabPointerDown(e) {
          if (e.button !== undefined && e.button !== 0) return;
          var btn = e.currentTarget;
          if (!fabPos.value) initFabPos();
          var startClientX = e.clientX;
          var startClientY = e.clientY;
          var startX = fabPos.value.x;
          var startY = fabPos.value.y;
          var moved = false;
          var pid = e.pointerId;

          try { if (btn && btn.setPointerCapture) btn.setPointerCapture(pid); } catch (_) {}

          function onMove(ev) {
            var dx = ev.clientX - startClientX;
            var dy = ev.clientY - startClientY;
            if (!moved && (dx * dx + dy * dy) > 36) {
              moved = true;
              fabDragging.value = true;
            }
            if (moved) {
              fabPos.value = clampFabPos(startX + dx, startY + dy);
            }
          }

          function onUp() {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            try { if (btn && btn.releasePointerCapture) btn.releasePointerCapture(pid); } catch (_) {}
            if (moved) {
              fabDragging.value = false;
              try { localStorage.setItem(FAB_STORAGE_KEY, JSON.stringify(fabPos.value)); } catch (_) {}
            } else {
              mobileTocOpen.value = !mobileTocOpen.value;
            }
          }

          window.addEventListener('pointermove', onMove, { passive: true });
          window.addEventListener('pointerup', onUp);
          window.addEventListener('pointercancel', onUp);
        }

        function navigateToRoute(rawTarget) {
          var parsed = resolveInternalLink(rawTarget);
          if (!parsed) return;
          if (parsed.route === currentRoute.value && parsed.hash) {
            scrollToAnchor(parsed.hash);
            return;
          }
          loadChapter(parsed.route, parsed.hash, false);
        }

        async function loadChapter(routeLink, hashAnchor, bypassCache) {
          var ws = activeWorkspace.value;
          var book = activeBook.value;
          if (!ws || !book) return;

          var normalized = Parser.normalizeRouteLink(routeLink);
          errorMessage.value = '';
          loadingPage.value = true;
          mobileDrawerOpen.value = false;
          mobileTocOpen.value = false;
          drawerTab.value = 'chapters';

          try {
            var targetNode = activeBookCtx.bookMdMap[normalized];
            if (!targetNode && normalized === '/index' && activeBookCtx.bookMdMap['/README']) {
              targetNode = activeBookCtx.bookMdMap['/README'];
            }
            if (!targetNode) {
              var firstAvail = flatChapters.value[0];
              if (firstAvail && activeBookCtx.bookMdMap[firstAvail.link]) {
                normalized = firstAvail.link;
                targetNode = activeBookCtx.bookMdMap[normalized];
              }
            }
            if (!targetNode) throw new Error('在该目录中未找到 Markdown 章节: ' + normalized + '.md');

            var rawMd = await Store.fetchWorkspaceFileText(ws, targetNode, globalToken.value, activeFsHandle, Boolean(bypassCache));
            currentRawMd.value = rawMd;
            tts.resetForChapter();

            currentRoute.value = normalized;
            expandAncestorsForRoute(sidebarGroups.value, normalized);
            Store.saveLastRoute(book.id, normalized);
            updateReaderUrlAndTitle(normalized);

            var extracted = Parser.extractFrontmatter(rawMd);
            currentFrontmatter.value = extracted.frontmatter || {};
            var compiled = Parser.compileVitePressMarkdown(extracted.body);
            currentOutline.value = compiled.outline || [];
            activeHeadingSlug.value = currentOutline.value[0] ? currentOutline.value[0].slug : '';

            sfc.mountTemplate(compiled.templateHtml, activeBookCtx.customComponents, function () {
              injectHeadingPlayButtons();
              observeArticleHeight();
              tts.rebuildTimeline();
            });

            Vue.nextTick(function () {
              scrollActiveNavIntoView(false);
              if (hashAnchor) setTimeout(function () { scrollToAnchor(hashAnchor); }, 60);
              else window.scrollTo({ top: 0, behavior: 'smooth' });
            });
          } catch (err) {
            sfc.unmount();
            errorMessage.value = err && err.message ? err.message : String(err);
          } finally {
            loadingPage.value = false;
          }
        }

        async function loadActiveBook(forceRefresh, preferredRouteOverride) {
          var ws = activeWorkspace.value;
          var book = activeBook.value;
          if (!ws || !book) return;

          errorMessage.value = '';
          needsFsPermission.value = false;
          loadingBook.value = true;
          sfc.unmount();

          try {
            if (ws.kind === 'github') {
              if (!(ws.token || globalToken.value || '').trim()) {
                bookTitle.value = book.name;
                sidebarGroups.value = [];
                currentOutline.value = [];
                throw new Error('尚未填入 GitHub Token。请点击右上角「⚙️」填入拥有私有仓 Contents 只读权限的 PAT。');
              }
            } else if (ws.kind === 'fs') {
              activeFsHandle = await Store.resolveWorkspaceFsHandle(ws, book.id);
            }

            var tree = await Store.fetchWorkspaceTree(ws, globalToken.value, activeFsHandle);
            var treeMap = {};
            tree.forEach(function (n) { if (n.type === 'blob') treeMap[n.path] = n; });
            activeBookCtx.treeMap = treeMap;

            var sub = Parser.normalizePath(book.subpath);
            var subPrefix = sub ? (sub + '/') : '';
            var mdRelPaths = [];
            var bookMdMap = {};
            var bookAudioMap = {};
            var bookAudioMetaMap = {};
            var audioPrefix = subPrefix + '_audio/';

            tree.forEach(function (n) {
              if (n.type !== 'blob') return;
              if (/\.md$/i.test(n.path) && (!subPrefix || n.path.indexOf(subPrefix) === 0)) {
                var rel = subPrefix ? n.path.slice(subPrefix.length) : n.path;
                if (Parser.isIgnoredPath ? Parser.isIgnoredPath(rel) : (rel.indexOf('.vitepress/') === 0 || rel.indexOf('node_modules/') === 0 || rel.indexOf('_archive/') === 0)) return;
                mdRelPaths.push(rel);
                bookMdMap[Parser.normalizeRouteLink('/' + rel.replace(/\.md$/i, ''))] = n;
              } else if (n.path.indexOf(audioPrefix) === 0) {
                var aRel = n.path.slice(audioPrefix.length);
                if (/\.meta\.json$/i.test(aRel)) {
                  bookAudioMetaMap[Parser.normalizeRouteLink('/' + aRel.replace(/\.meta\.json$/i, ''))] = n;
                } else if (/\.(?:mp3|wav|m4a|ogg)$/i.test(n.path)) {
                  var ext = (aRel.match(/\.(mp3|wav|m4a|ogg)$/i) || ['', 'mp3'])[1].toLowerCase();
                  var routeKey = Parser.normalizeRouteLink('/' + aRel.replace(/\.(?:mp3|wav|m4a|ogg)$/i, ''));
                  var mime = ext === 'wav' ? 'audio/wav' : (ext === 'm4a' ? 'audio/mp4' : (ext === 'ogg' ? 'audio/ogg' : 'audio/mpeg'));
                  if (!bookAudioMap[routeKey] || ext === 'mp3') bookAudioMap[routeKey] = { node: n, mime: mime, ext: ext };
                }
              }
            });
            activeBookCtx.bookMdMap = bookMdMap;
            activeBookCtx.bookAudioMap = bookAudioMap;
            activeBookCtx.bookAudioMetaMap = bookAudioMetaMap;

            var configCandidates = [
              subPrefix + '.vitepress/config.mts',
              subPrefix + '.vitepress/config.ts',
              subPrefix + '.vitepress/config.mjs',
              subPrefix + '.vitepress/config.js'
            ];
            var configNode = null;
            for (var i = 0; i < configCandidates.length; i++) {
              if (treeMap[configCandidates[i]]) { configNode = treeMap[configCandidates[i]]; break; }
            }

            if (configNode) {
              var cfgText = await Store.fetchWorkspaceFileText(ws, configNode, globalToken.value, activeFsHandle, Boolean(forceRefresh));
              var parsedCfg = Parser.parseVitePressConfig(cfgText, mdRelPaths);
              bookTitle.value = parsedCfg.title || book.name;
              sidebarGroups.value = decorateSidebarTree(parsedCfg.sidebar);
            } else {
              bookTitle.value = book.name;
              sidebarGroups.value = decorateSidebarTree(Parser.parseVitePressConfig('', mdRelPaths).sidebar);
            }

            activeBookCtx.customComponents = sfc.registerRepoComponents(ws, book, tree, treeMap);

            var savedRoutes = Store.loadLastRoutesMap();
            var preferredRoute = preferredRouteOverride ||
              savedRoutes[book.id] ||
              (bookMdMap['/index'] ? '/index' : (flatChapters.value[0] ? flatChapters.value[0].link : '/index'));

            await loadChapter(preferredRoute, '', Boolean(forceRefresh));
            if (forceRefresh) notify('已同步本书最新目录树与章节内容');
          } catch (err) {
            if (err && err.code === 'FS_PERMISSION_REQUIRED') {
              needsFsPermission.value = true;
              bookTitle.value = book.name;
            } else {
              errorMessage.value = err && err.message ? err.message : String(err);
            }
          } finally {
            loadingBook.value = false;
          }
        }

        async function grantFsPermissionAndLoad() {
          if (!activeFsHandle && activeWorkspace.value) {
            activeFsHandle = await Store.resolveWorkspaceFsHandle(activeWorkspace.value, activeBook.value && activeBook.value.id);
          }
          if (!activeFsHandle) { notify('本地目录授权已失效，请前往工作空间主页重新打开目录', 'warn'); return; }
          if (!(await Store.requestDirReadPermission(activeFsHandle))) { notify('未授予本地目录读取权限', 'warn'); return; }
          needsFsPermission.value = false;
          loadActiveBook(false, Store.getUrlParams().get('route') || '');
        }

        function syncCurrentBook() { loadActiveBook(true, currentRoute.value); }

        function saveGlobalToken() {
          Store.setGlobalToken(globalToken.value);
          tokenModalOpen.value = false;
          notify('GitHub Token 已保存');
          if (activeWorkspace.value && activeWorkspace.value.kind === 'github') loadActiveBook(true, currentRoute.value);
        }

        function reuseSiblingToken() {
          var detected = GH.detectSiblingIdeaPoolAuth();
          if (!detected || !detected.token) { notify('当前域名下未检测到可复用的 Token', 'warn'); return; }
          globalToken.value = detected.token;
          Store.setGlobalToken(detected.token);
          tokenModalOpen.value = false;
          notify('已复用同源 GitHub Token');
          if (activeWorkspace.value && activeWorkspace.value.kind === 'github') loadActiveBook(true, currentRoute.value);
        }

        /* ---------------- 正文事件与窗口监听 ---------------- */

        function onArticleClick(e) {
          var headingPlayBtn = e.target.closest ? e.target.closest('.dh-heading-play-btn') : null;
          if (headingPlayBtn) {
            e.preventDefault();
            e.stopPropagation();
            var headingEl = headingPlayBtn.closest('h1, h2, h3');
            if (headingEl) tts.playFromDomElement(headingEl);
            return;
          }
          var copyBtn = e.target.closest ? e.target.closest('.dh-copy-btn') : null;
          if (copyBtn && copyBtn.dataset.copy) {
            Store.copyTextWithFallback(decodeURIComponent(copyBtn.dataset.copy));
            var prevLabel = copyBtn.textContent;
            copyBtn.textContent = '已复制 ✓';
            setTimeout(function () { copyBtn.textContent = prevLabel; }, 1500);
            return;
          }
          var anchor = e.target.closest ? e.target.closest('a') : null;
          if (anchor) {
            var href = anchor.getAttribute('href') || '';
            if (!href) return;
            if (href.charAt(0) === '#') { e.preventDefault(); scrollToAnchor(href.slice(1)); return; }
            if (!/^(?:https?:|mailto:|tel:)/i.test(href)) { e.preventDefault(); navigateToRoute(href); }
            else { anchor.setAttribute('target', '_blank'); anchor.setAttribute('rel', 'noopener noreferrer'); }
          }
        }

        function onArticleDblClick(e) {
          if (!e.target || !e.target.closest) return;
          if (e.target.closest('pre, code, table, button, a, input, select, .dh-tts-pin-handle')) return;
          var blockEl = e.target.closest('#dh-article-mount h1, #dh-article-mount h2, #dh-article-mount h3, #dh-article-mount h4, #dh-article-mount p, #dh-article-mount li, #dh-article-mount blockquote, #dh-article-mount .dh-formula-card');
          if (!blockEl) return;
          try { window.getSelection && window.getSelection().removeAllRanges(); } catch (_) {}
          tts.playFromClientPoint(e.clientX, e.clientY, blockEl);
        }

        function onWindowResize() {
          if (fabPos.value) {
            fabPos.value = clampFabPos(fabPos.value.x, fabPos.value.y);
          }
          if (resizeGeoTimer) clearTimeout(resizeGeoTimer);
          resizeGeoTimer = setTimeout(function () { tts.refreshGeometry(); }, 120);
        }

        function onWindowScroll() {
          tts.markUserScroll();
          var docEl = document.documentElement;
          var total = docEl.scrollHeight - docEl.clientHeight;
          scrollProgress.value = total > 0 ? Math.min(100, Math.max(0, (window.scrollY / total) * 100)) : 0;

          var list = currentOutline.value;
          if (!list.length) return;
          var currentSlug = list[0].slug;
          for (var i = 0; i < list.length; i++) {
            var el = document.getElementById(list[i].slug);
            if (el && el.getBoundingClientRect().top <= 110) currentSlug = list[i].slug;
          }
          activeHeadingSlug.value = currentSlug;
        }

        function onGlobalKeydown(e) {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            searchModalOpen.value = !searchModalOpen.value;
          } else if (e.key === 'Escape') {
            searchModalOpen.value = false;
            tokenModalOpen.value = false;
            mobileDrawerOpen.value = false;
          mobileTocOpen.value = false;
          drawerTab.value = 'chapters';
          } else if (!searchModalOpen.value && !tokenModalOpen.value) {
            tts.handleKeydown(e);
          }
        }

        function resolveBookFromParams(allWorkspaces) {
          var params = Store.getUrlParams();
          var wsId = params.get('ws') || '';
          var bookId = params.get('book') || '';
          var routeParam = params.get('route') || '';
          var hitWs = null;
          var hitBook = null;
          if (wsId) {
            hitWs = allWorkspaces.find(function (w) { return w.id === wsId; }) || null;
            if (hitWs && bookId) hitBook = (hitWs.books || []).find(function (b) { return b.id === bookId; }) || null;
          }
          if (!hitBook && bookId) {
            for (var i = 0; i < allWorkspaces.length; i++) {
              var found = (allWorkspaces[i].books || []).find(function (b) { return b.id === bookId; });
              if (found) { hitWs = allWorkspaces[i]; hitBook = found; break; }
            }
          }
          return { ws: hitWs, book: hitBook, route: routeParam };
        }

        var unsubscribeSync = null;

        Vue.onMounted(async function () {
          initFabPos();
          window.addEventListener('scroll', onWindowScroll, { passive: true });
          window.addEventListener('resize', onWindowResize, { passive: true });
          window.addEventListener('keydown', onGlobalKeydown);
          unsubscribeSync = Store.subscribeCrossTabSync({
            onThemeChange: function (dark) {
              isDark.value = dark;
              Store.applyTheme(dark ? 'dark' : 'light');
              tts.syncPipTheme();
            },
            onTokenChange: function (tok) { globalToken.value = tok; }
          });

          var allWorkspaces = await Store.loadAllWorkspaces();
          var resolved = resolveBookFromParams(allWorkspaces);
          if (!resolved.ws || !resolved.book) {
            bookNotFound.value = true;
            document.title = '未找到书籍 · Doc Hub';
            return;
          }

          activeWorkspace.value = resolved.ws;
          activeBook.value = resolved.book;
          bookTitle.value = resolved.book.name;
          try { window.name = Store.getBookWindowName(resolved.ws.id, resolved.book.id); } catch (_) {}
          await loadActiveBook(false, resolved.route);
        });

        Vue.onUnmounted(function () {
          window.removeEventListener('scroll', onWindowScroll);
          window.removeEventListener('resize', onWindowResize);
          window.removeEventListener('keydown', onGlobalKeydown);
          if (unsubscribeSync) unsubscribeSync();
          if (articleResizeObserver) {
            try { articleResizeObserver.disconnect(); } catch (_) {}
            articleResizeObserver = null;
          }
          tts.dispose();
          sfc.unmount();
        });

        return {
          isDark: isDark,
          toggleTheme: toggleTheme,
          globalToken: globalToken,
          hasSiblingToken: hasSiblingToken,
          activeWorkspace: activeWorkspace,
          activeBook: activeBook,
          bookNotFound: bookNotFound,
          needsFsPermission: needsFsPermission,
          displayBookName: displayBookName,
          bookAccent: bookAccent,
          homeUrl: homeUrl,
          homeWindowName: homeWindowName,
          sidebarGroups: sidebarGroups,
          currentRoute: currentRoute,
          currentFrontmatter: currentFrontmatter,
          currentOutline: currentOutline,
          activeHeadingSlug: activeHeadingSlug,
          loadingBook: loadingBook,
          loadingPage: loadingPage,
          errorMessage: errorMessage,
          scrollProgress: scrollProgress,
          mobileDrawerOpen: mobileDrawerOpen,
          mobileTocOpen: mobileTocOpen,
          drawerTab: drawerTab,
          fabDragging: fabDragging,
          fabStyle: fabStyle,
          fabPanelPlacement: fabPanelPlacement,
          searchModalOpen: searchModalOpen,
          tokenModalOpen: tokenModalOpen,
          showTokenPlain: showTokenPlain,
          searchQuery: searchQuery,
          flatChapters: flatChapters,
          filteredChapters: filteredChapters,
          prevNext: prevNext,
          activeChapterOrdinal: activeChapterOrdinal,
          allGroupsCollapsed: allGroupsCollapsed,
          toggleAllGroups: toggleAllGroups,
          locateCurrentChapter: locateCurrentChapter,
          toastText: toastText,
          toastTone: toastTone,
          hasRepoAudio: hasRepoAudio,
          // 听书状态与动作（来自 TtsController）
          ttsBarOpen: tts.ttsBarOpen,
          ttsMinimized: tts.ttsMinimized,
          ttsDockMode: tts.ttsDockMode,
          ttsPipOpen: tts.ttsPipOpen,
          ttsLyricsOpen: tts.ttsLyricsOpen,
          ttsPipSupported: tts.ttsPipSupported,
          ttsLyricsItems: tts.ttsLyricsItems,
          ttsActiveLyricIndex: tts.ttsActiveLyricIndex,
          ttsPlaying: tts.ttsPlaying,
          ttsMode: tts.ttsMode,
          ttsRate: tts.ttsRate,
          ttsAutoNext: tts.ttsAutoNext,
          ttsShowCaption: tts.ttsShowCaption,
          ttsAutoFollow: tts.ttsAutoFollow,
          ttsHasExactMeta: tts.ttsHasExactMeta,
          ttsAudioDuration: tts.ttsAudioDuration,
          ttsScanVisible: tts.ttsScanVisible,
          ttsPinTop: tts.ttsPinTop,
          ttsHighlightRects: tts.ttsHighlightRects,
          ttsCaretRect: tts.ttsCaretRect,
          ttsDragging: tts.ttsDragging,
          ttsDragPreview: tts.ttsDragPreview,
          ttsCaptionText: tts.ttsCaptionText,
          ttsActiveChapterTitle: tts.ttsActiveChapterTitle,
          ttsProgressPct: tts.ttsProgressPct,
          ttsProgressSegments: tts.ttsProgressSegments,
          ttsProgHover: tts.ttsProgHover,
          ttsCurrentLine: tts.ttsCurrentLine,
          ttsTimeCompact: tts.ttsTimeCompact,
          formatChapterTitleForMedia: formatChapterTitleForMedia,
          loadChapter: loadChapter,
          navigateToRoute: navigateToRoute,
          scrollToAnchor: scrollToAnchor,
          selectOutlineHeading: selectOutlineHeading,
          onFabPointerDown: onFabPointerDown,
          syncCurrentBook: syncCurrentBook,
          grantFsPermissionAndLoad: grantFsPermissionAndLoad,
          saveGlobalToken: saveGlobalToken,
          reuseSiblingToken: reuseSiblingToken,
          onArticleClick: onArticleClick,
          onArticleDblClick: onArticleDblClick,
          onCaretPinDown: tts.onCaretPinDown,
          onProgressPointerDown: tts.onProgressPointerDown,
          onProgressPointerMove: tts.onProgressPointerMove,
          onProgressPointerLeave: tts.onProgressPointerLeave,
          scrollToActiveScan: tts.scrollToActive,
          toggleTtsBar: tts.toggleBar,
          toggleTtsPlay: tts.togglePlay,
          ttsStep: tts.step,
          cycleTtsRate: tts.cycleRate,
          toggleTtsDockMode: tts.toggleDockMode,
          toggleTtsPip: tts.togglePipWindow,
          toggleTtsLyrics: tts.toggleLyricsDrawer,
          jumpToLyricItem: tts.jumpToLyricItem,
          onLyricsListScroll: tts.onLyricsListScroll
        };
      }
    });

    function renderChevronSvg(isCollapsed) {
      return Vue.h('svg', {
        class: ['dh-nav-chevron', { collapsed: isCollapsed }],
        width: '12',
        height: '12',
        viewBox: '0 0 12 12',
        fill: 'none',
        'aria-hidden': 'true'
      }, [
        Vue.h('path', {
          d: 'M3 4.5L6 7.5L9 4.5',
          stroke: 'currentColor',
          'stroke-width': '1.6',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      ]);
    }

    app.component('dh-sidebar-node', {
      name: 'DhSidebarNode',
      props: {
        node: { type: Object, required: true },
        depth: { type: Number, default: 0 },
        currentRoute: { type: String, default: '' }
      },
      emits: ['select'],
      setup: function (props, ctx) {
        return function () {
          var node = props.node;
          var isRoot = props.depth === 0;
          var isCollapsed = !!node.collapsed;
          var hasActive = Boolean(node.routeSet && props.currentRoute && node.routeSet[props.currentRoute]);
          var kicker = node.displayKicker || '';
          var title = node.displayTitle || node.text || '';
          var count = node.displayCount || '';

          var metaCluster = Vue.h('span', { class: 'dh-nav-group-meta' }, [
            count ? Vue.h('span', { class: 'dh-nav-count' }, count) : null,
            renderChevronSvg(isCollapsed)
          ]);

          var headerInner;
          if (isRoot && kicker) {
            headerInner = [
              Vue.h('span', { class: 'dh-nav-kicker-row' }, [
                Vue.h('span', { class: 'dh-nav-kicker' }, kicker),
                metaCluster
              ]),
              Vue.h('span', { class: 'dh-nav-title-text' }, title)
            ];
          } else if (!isRoot && kicker) {
            headerInner = [
              Vue.h('span', { class: 'dh-nav-sub-label' }, [
                Vue.h('span', { class: 'dh-nav-sub-kicker' }, kicker),
                Vue.h('span', { class: 'dh-nav-title-text' }, title)
              ]),
              metaCluster
            ];
          } else {
            headerInner = [
              Vue.h('span', { class: 'dh-nav-title-text' }, title),
              metaCluster
            ];
          }

          var children = [
            Vue.h('button', {
              type: 'button',
              class: [
                isRoot ? 'dh-nav-group-title' : 'dh-nav-subgroup-title',
                'dh-nav-collapsible',
                { 'has-kicker': Boolean(isRoot && kicker), 'is-current': hasActive }
              ],
              'aria-expanded': isCollapsed ? 'false' : 'true',
              onClick: function () { node.collapsed = !node.collapsed; }
            }, headerInner)
          ];

          if (!isCollapsed) {
            var branchNodes = [];
            (node.items || []).forEach(function (it) {
              var itemActive = props.currentRoute === it.link;
              var num = it.displayNum || '';
              var label = it.displayLabel || it.text || '';
              branchNodes.push(Vue.h('button', {
                key: it.link,
                type: 'button',
                class: ['dh-nav-item', 'dh-nav-tree-item', { active: itemActive, 'has-num': Boolean(num) }],
                onClick: function () { ctx.emit('select', it.link); }
              }, [
                num ? Vue.h('span', { class: 'dh-nav-item-num' }, num) : null,
                Vue.h('span', { class: 'dh-nav-item-label' }, label)
              ]));
            });
            (node.subGroups || []).forEach(function (sub, idx) {
              branchNodes.push(Vue.h(Vue.resolveComponent('dh-sidebar-node'), {
                key: (sub.text || 'sub') + '-' + idx,
                node: sub,
                depth: props.depth + 1,
                currentRoute: props.currentRoute,
                onSelect: function (link) { ctx.emit('select', link); }
              }));
            });
            if (branchNodes.length > 0) {
              children.push(Vue.h('div', { class: 'dh-nav-children' }, branchNodes));
            }
          }

          return Vue.h('div', {
            class: [
              isRoot ? 'dh-nav-group' : 'dh-nav-subgroup',
              { 'is-current': hasActive, 'is-collapsed': isCollapsed }
            ]
          }, children);
        };
      }
    });

    app.mount('#app');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startReaderApp);
  } else {
    startReaderApp();
  }
})(window);
