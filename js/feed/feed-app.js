/* Doc Sparks · js/feed/feed-app.js
 * L2 顶层指挥：编排推荐/收藏/历史虚拟列表、50 条双端滑动窗口、同页全屏沉浸阅读与防误触左右滑切条。
 */
(function (root) {
  'use strict';

  var GH = root.DocHubGitHub;
  var Parser = root.DocHubParser;
  var Store = root.DocHubStore;
  var Cleaner = root.DocHubTtsCleaner;
  var TtsController = root.DocHubTtsController;
  var SfcLoader = root.DocHubSfcLoader;
  var FeedWindow = root.DocHubFeedWindow;
  var FeedStore = root.DocHubFeedStore;

  function isHorizontallyScrollableTarget(target, stopEl) {
    var el = target && target.nodeType === 1 ? target : (target && target.parentElement);
    while (el && el !== stopEl && el !== document.body) {
      if (el.matches && el.matches('pre, .dh-code-block, table, .katex-display, .dh-tts-dock-wrap, .dh-tts-pin-handle, button, input, textarea, select')) {
        return true;
      }
      var style = window.getComputedStyle(el);
      var ox = style ? style.overflowX : '';
      if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 4) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function formatShortTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var now = new Date();
    var pad = function (n) { return n < 10 ? ('0' + n) : String(n); };
    if (d.toDateString() === now.toDateString()) {
      return pad(d.getHours()) + ':' + pad(d.getMinutes());
    }
    return (d.getMonth() + 1) + '-' + d.getDate();
  }

  function startFeedApp() {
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

        var workspaces = Vue.ref([]);
        var sparksSources = Vue.ref([]);
        var fsHandlesMap = {};
        var allPoolItems = [];
        var pool = Vue.shallowRef([]);
        var poolByKey = Object.create(null);
        var skippedFsWorkspaces = Vue.ref([]);
        var scanErrors = Vue.ref([]);

        var currentScope = Vue.ref(FeedStore.getSavedScope());
        var activeTab = Vue.ref('recommend'); // 'recommend' | 'stars' | 'history'
        var windowItems = Vue.ref([]);
        var starsList = Vue.ref(FeedStore.loadStars());
        var historyList = Vue.ref(FeedStore.loadHistory());
        var starMap = Vue.computed(function () { return FeedStore.buildStarMap(starsList.value); });

        var loadingPool = Vue.ref(false);
        var loadingBatch = Vue.ref(false);
        var clearHistoryArmed = Vue.ref(false);
        var clearHistoryTimer = null;

        var scopeModalOpen = Vue.ref(false);
        var settingsModalOpen = Vue.ref(false);
        var showTokenPlain = Vue.ref(false);

        var toastText = Vue.ref('');
        var toastTone = Vue.ref('good');
        var toastTimer = null;
        function notify(msg, tone) {
          toastText.value = msg;
          toastTone.value = tone || 'good';
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(function () { toastText.value = ''; }, 2800);
        }

        // 虚拟列表滚动状态
        var feedScrollTop = Vue.ref(0);
        var feedViewportH = Vue.ref(window.innerHeight || 800);

        var activeList = Vue.computed(function () {
          if (activeTab.value === 'stars') return starsList.value;
          if (activeTab.value === 'history') return historyList.value;
          return windowItems.value;
        });

        var virtualSlice = Vue.computed(function () {
          return FeedWindow.computeVirtualSlice(
            activeList.value.length,
            feedScrollTop.value,
            feedViewportH.value,
            FeedWindow.CARD_PITCH,
            4
          );
        });

        var visibleItems = Vue.computed(function () {
          return activeList.value.slice(virtualSlice.value.startIdx, virtualSlice.value.endIdx);
        });

        var scopeLabel = Vue.computed(function () {
          var s = currentScope.value;
          if (!s || s === 'all') return '全部来源';
          if (s.indexOf('ws:') === 0) {
            var wsId = s.slice(3);
            var hitWs = sparksSources.value.find(function (w) { return w.wsId === wsId; });
            return hitWs ? hitWs.wsName : '全部来源';
          }
          if (s.indexOf('group:') === 0) {
            var rest = s.slice(6);
            var sep = rest.indexOf('::');
            var wId = sep !== -1 ? rest.slice(0, sep) : rest;
            var gId = sep !== -1 ? rest.slice(sep + 2) : '';
            var wObj = sparksSources.value.find(function (w) { return w.wsId === wId; });
            var gObj = wObj && (wObj.groups || []).find(function (g) { return g.id === gId; });
            return gObj ? gObj.name : (wObj ? wObj.wsName : '全部来源');
          }
          return '全部来源';
        });

        // 详情全屏阅读层状态
        var detailOpen = Vue.ref(false);
        var detailSource = Vue.ref('recommend');
        var detailCursor = Vue.ref(0);
        var loadingDetail = Vue.ref(false);
        var detailError = Vue.ref('');
        var currentRawMd = Vue.ref('');
        var currentDetailRuntime = null;
        var detailRequestGen = 0;

        var detailList = Vue.computed(function () {
          if (detailSource.value === 'stars') return starsList.value;
          if (detailSource.value === 'history') return historyList.value;
          return windowItems.value;
        });

        var activeDetailItem = Vue.computed(function () {
          var list = detailList.value;
          if (!list.length) return null;
          var idx = Math.max(0, Math.min(detailCursor.value, list.length - 1));
          return list[idx] || null;
        });

        var hasDetailAudio = Vue.computed(function () {
          return Boolean(currentDetailRuntime && currentDetailRuntime.audioEntry);
        });

        // 左右滑手势状态
        var swipeDragging = Vue.ref(false);
        var swipeDx = Vue.ref(0);
        var swipeHintText = Vue.ref('');
        var swipeHintSide = Vue.ref('right');
        var swipeAnimClass = Vue.ref('');
        var touchCtx = null;

        var swipeDragStyle = Vue.computed(function () {
          if (!swipeDragging.value || swipeDx.value === 0) return {};
          return { transform: 'translateX(' + swipeDx.value + 'px)' };
        });

        /* ---------------- 复用听书控制器 & SFC 渲染器 ---------------- */

        var tts = TtsController.create({
          getWorkspace: function () { return currentDetailRuntime ? currentDetailRuntime.ws : null; },
          getGlobalToken: function () { return globalToken.value; },
          getFsHandle: function () { return currentDetailRuntime ? (fsHandlesMap[currentDetailRuntime.ws.id] || null) : null; },
          getRawMd: function () { return currentRawMd.value; },
          getAudioEntry: function () { return currentDetailRuntime ? currentDetailRuntime.audioEntry : null; },
          getAudioMetaNode: function () { return currentDetailRuntime ? currentDetailRuntime.audioMetaNode : null; },
          getChapterTitle: function () { return activeDetailItem.value ? activeDetailItem.value.title : 'Doc Sparks'; },
          getBookName: function () { return activeDetailItem.value ? (activeDetailItem.value.bookName || 'Doc Sparks') : 'Doc Sparks'; },
          getIsDark: function () { return isDark.value; },
          getAccent: function () { return 'amber'; },
          notify: notify,
          onAutoNextChapter: function () {
            swipeDetail(1).then(function () {
              setTimeout(function () { tts.startForChapter(); }, 180);
            });
          }
        });

        var sfc = SfcLoader.create({
          isDark: isDark,
          displayBookName: Vue.computed(function () { return activeDetailItem.value ? (activeDetailItem.value.bookName || 'Doc Sparks') : 'Doc Sparks'; }),
          currentRoute: Vue.computed(function () { return activeDetailItem.value ? activeDetailItem.value.route : '/index'; }),
          getGlobalToken: function () { return globalToken.value; },
          getFsHandle: function () { return currentDetailRuntime ? (fsHandlesMap[currentDetailRuntime.ws.id] || null) : null; },
          navigateToRoute: function (rawTarget) {
            if (!rawTarget) return;
            var it = activeDetailItem.value;
            if (!it) return;
            var cleanRoute = Parser.normalizeRouteLink(rawTarget.split('#')[0] || it.route);
            var url = Store.buildBookUrl(it.wsId, it.bookId, cleanRoute);
            window.open(url, '_blank', 'noopener');
          }
        });

        /* ---------------- 主题与设置 ---------------- */

        function toggleTheme() {
          isDark.value = !isDark.value;
          Store.setStoredTheme(isDark.value);
          tts.syncPipTheme();
        }

        function isItemStarred(key) {
          return Boolean(key && starMap.value[key]);
        }

        function onToggleStar(item) {
          if (!item || !item.key) return;
          var res = FeedStore.toggleStar(item);
          starsList.value = res.list;
          notify(res.starred ? '已收藏 ★' : '已取消收藏');
        }

        function confirmClearHistory() {
          if (clearHistoryArmed.value) {
            historyList.value = FeedStore.clearHistory();
            clearHistoryArmed.value = false;
            if (clearHistoryTimer) clearTimeout(clearHistoryTimer);
            notify('已清空本地浏览历史');
            return;
          }
          clearHistoryArmed.value = true;
          if (clearHistoryTimer) clearTimeout(clearHistoryTimer);
          clearHistoryTimer = setTimeout(function () { clearHistoryArmed.value = false; }, 3000);
        }

        function switchTab(tab) {
          if (activeTab.value === tab) return;
          activeTab.value = tab;
          clearHistoryArmed.value = false;
          feedScrollTop.value = 0;
          Vue.nextTick(function () {
            var sc = document.getElementById('sp-feed-scroller');
            if (sc) sc.scrollTop = 0;
          });
        }

        /* ---------------- 候选池扫描与 10 条抽样 / 50 条窗口 ---------------- */

        function indexPool(items) {
          poolByKey = Object.create(null);
          for (var i = 0; i < items.length; i++) {
            poolByKey[items[i].key] = items[i];
          }
        }

        function getVisitedSet() {
          return FeedStore.buildVisitedSet(historyList.value);
        }

        async function hydrateWindowSlice(itemsToHydrate) {
          if (!itemsToHydrate || !itemsToHydrate.length) return;
          await FeedStore.hydrateItems(itemsToHydrate, globalToken.value, fsHandlesMap);
          // 触发响应式浅刷新使卡片标题/摘要立即呈现
          windowItems.value = windowItems.value.slice();
        }

        function applyScopeFromMemory(scope) {
          var filtered = FeedStore.filterByScope(allPoolItems, scope);
          pool.value = filtered;
          indexPool(filtered);

          var init = FeedWindow.createInitialWindow(filtered, getVisitedSet());
          windowItems.value = init.items;
          feedScrollTop.value = 0;
          Vue.nextTick(function () {
            var sc = document.getElementById('sp-feed-scroller');
            if (sc) sc.scrollTop = 0;
          });
          hydrateWindowSlice(init.items);
        }

        async function reloadPool() {
          loadingPool.value = true;
          scanErrors.value = [];
          skippedFsWorkspaces.value = [];
          try {
            var list = await Store.loadAllWorkspaces();
            workspaces.value = list;
            fsHandlesMap = await Store.syncLegacyHandlesForWorkspaces(list);

            var scanned = await FeedStore.scanCandidatePool(list, globalToken.value, fsHandlesMap, currentScope.value);
            sparksSources.value = scanned.sources || [];
            allPoolItems = scanned.allItems || scanned.pool || [];
            // 若旧作用域已不在当前 @ 来源列表内（如旧版 book: 或已移除），直接基于内存结果回退到 all，避免重扫
            var scopeValid = currentScope.value === 'all' || sparksSources.value.some(function (src) {
              if (currentScope.value === ('ws:' + src.wsId)) return true;
              return (src.groups || []).some(function (g) {
                return currentScope.value === ('group:' + src.wsId + '::' + g.id);
              });
            });
            if (!scopeValid) {
              currentScope.value = 'all';
              FeedStore.setSavedScope('all');
            }

            skippedFsWorkspaces.value = scanned.skippedFs;
            scanErrors.value = scanned.errors;
            applyScopeFromMemory(currentScope.value);
          } catch (err) {
            notify(err && err.message ? err.message : '加载候选池失败', 'warn');
          } finally {
            loadingPool.value = false;
          }
        }

        async function refreshBatch() {
          if (!pool.value.length) {
            await reloadPool();
            return;
          }
          loadingBatch.value = true;
          try {
            var init = FeedWindow.createInitialWindow(pool.value, getVisitedSet());
            windowItems.value = init.items;
            feedScrollTop.value = 0;
            Vue.nextTick(function () {
              var sc = document.getElementById('sp-feed-scroller');
              if (sc) sc.scrollTop = 0;
            });
            await hydrateWindowSlice(init.items);
            notify('已为你重新随机抽取 ' + init.items.length + ' 条');
          } finally {
            loadingBatch.value = false;
          }
        }

        async function loadMoreTen() {
          if (loadingBatch.value || !pool.value.length) return;
          loadingBatch.value = true;
          try {
            var next = FeedWindow.appendNextBatch(windowItems.value, 0, pool.value, getVisitedSet());
            if (!next.added.length) {
              notify('暂时没有更多新条目了', 'warn');
              return;
            }
            windowItems.value = next.items;
            if (next.removedHeadCount > 0) {
              Vue.nextTick(function () {
                var sc = document.getElementById('sp-feed-scroller');
                if (sc) {
                  var adjusted = Math.max(0, sc.scrollTop - next.removedHeadCount * FeedWindow.CARD_PITCH);
                  sc.scrollTop = adjusted;
                  feedScrollTop.value = adjusted;
                }
              });
            }
            hydrateWindowSlice(next.added);
          } finally {
            loadingBatch.value = false;
          }
        }

        async function selectScope(scope) {
          currentScope.value = scope || 'all';
          FeedStore.setSavedScope(currentScope.value);
          scopeModalOpen.value = false;
          activeTab.value = 'recommend';
          if (allPoolItems.length > 0) {
            applyScopeFromMemory(currentScope.value);
            return;
          }
          await reloadPool();
        }

        async function authorizeSkippedFs() {
          var target = skippedFsWorkspaces.value[0];
          if (!target) return;
          var handle = await Store.resolveWorkspaceFsHandle(target);
          if (!handle) {
            notify('本地目录句柄已失效，请前往文档库重新挂载', 'warn');
            return;
          }
          var ok = await Store.requestDirReadPermission(handle);
          if (!ok) {
            notify('未授予本地目录读取权限', 'warn');
            return;
          }
          await reloadPool();
        }

        function saveGlobalToken() {
          Store.setGlobalToken(globalToken.value);
          settingsModalOpen.value = false;
          notify('Token 已保存，正在刷新候选池');
          reloadPool();
        }

        function reuseSiblingToken() {
          var detected = GH.detectSiblingIdeaPoolAuth();
          if (!detected || !detected.token) {
            notify('当前域名下未检测到可复用的 Token', 'warn');
            return;
          }
          globalToken.value = detected.token;
          Store.setGlobalToken(detected.token);
          settingsModalOpen.value = false;
          notify('已复用同源 GitHub Token');
          reloadPool();
        }

        /* ---------------- 虚拟列表滚动监听 ---------------- */

        function onFeedScroll(e) {
          var el = e.target;
          if (!el) return;
          feedScrollTop.value = el.scrollTop;
          feedViewportH.value = el.clientHeight || window.innerHeight || 800;

          if (activeTab.value === 'recommend' && !loadingPool.value && !loadingBatch.value && windowItems.value.length > 0) {
            var remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
            if (remaining < 140) {
              loadMoreTen();
            }
          }
        }

        /* ---------------- 详情层打开、渲染与左右滑状态机 ---------------- */

        async function resolveRuntimeItem(item) {
          if (item && item.ws && item.node) return item;
          if (item && poolByKey[item.key]) return poolByKey[item.key];
          // 收藏/历史跨刷新打开时，按所属工作空间懒扫描一次补齐运行时引用
          var targetWs = workspaces.value.find(function (w) { return w.id === item.wsId; });
          if (!targetWs) return null;
          var scanned = await FeedStore.scanCandidatePool([targetWs], globalToken.value, fsHandlesMap, 'ws:' + targetWs.id);
          for (var i = 0; i < scanned.pool.length; i++) {
            var p = scanned.pool[i];
            poolByKey[p.key] = p;
            if (p.key === item.key) return p;
          }
          return null;
        }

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

        function prefetchNeighbor(idx) {
          var list = detailList.value;
          if (!list.length) return;
          var nextItem = list[idx + 1];
          if (nextItem && !nextItem.hydrated && nextItem.ws && nextItem.node) {
            FeedStore.hydrateOne(nextItem, globalToken.value, fsHandlesMap).catch(function () {});
          }
        }

        async function renderActiveDetail(animDirection) {
          var item = activeDetailItem.value;
          if (!item) return;

          var reqId = ++detailRequestGen;
          loadingDetail.value = true;
          detailError.value = '';
          tts.resetForChapter();
          sfc.unmount();

          if (animDirection) {
            swipeAnimClass.value = animDirection > 0 ? 'enter-from-right' : 'enter-from-left';
            setTimeout(function () { swipeAnimClass.value = ''; }, 240);
          }

          try {
            var runtime = await resolveRuntimeItem(item);
            if (reqId !== detailRequestGen) return;
            if (!runtime) throw new Error('未在当前工作空间中找到该条目文件，可能已被移动或删除。');

            currentDetailRuntime = runtime;
            var rawMd = runtime.rawMdCache || '';
            if (!rawMd) {
              var fsHandle = fsHandlesMap[runtime.ws.id] || null;
              rawMd = await Store.fetchWorkspaceFileText(runtime.ws, runtime.node, globalToken.value, fsHandle, false);
              if (reqId !== detailRequestGen) return;
              runtime.rawMdCache = rawMd;
            }
            if (!runtime.hydrated) {
              var meta = FeedStore.extractTitleAndSnippet(rawMd, runtime.fallbackTitle);
              runtime.title = meta.title;
              runtime.snippet = meta.snippet;
              runtime.readMin = meta.readMin;
              runtime.hydrated = true;
            }
            // 将最新标题/摘要同步到展示对象
            item.title = runtime.title;
            item.snippet = runtime.snippet;
            item.readMin = runtime.readMin;

            currentRawMd.value = rawMd;
            historyList.value = FeedStore.recordHistory(runtime);

            var extracted = Parser.extractFrontmatter(rawMd);
            var compiled = Parser.compileVitePressMarkdown(extracted.body);
            var comps = sfc.registerRepoComponents(runtime.ws, runtime.book, runtime.tree || [], runtime.treeMap || {});

            sfc.mountTemplate(compiled.templateHtml, comps, function () {
              injectHeadingPlayButtons();
              tts.rebuildTimeline();
            });

            Vue.nextTick(function () {
              var sc = document.getElementById('sp-reader-scroller');
              if (sc) sc.scrollTop = 0;
            });

            prefetchNeighbor(detailCursor.value);
          } catch (err) {
            if (reqId !== detailRequestGen) return;
            detailError.value = err && err.message ? err.message : String(err);
          } finally {
            if (reqId === detailRequestGen) loadingDetail.value = false;
          }
        }

        function openDetailFromList(item, index) {
          detailSource.value = activeTab.value;
          detailCursor.value = Math.max(0, Math.min(index, detailList.value.length - 1));
          detailOpen.value = true;
          try { history.pushState({ spDetail: true }, ''); } catch (_) {}
          renderActiveDetail(0);
        }

        function closeDetail(fromPopState) {
          if (!detailOpen.value) return;
          detailOpen.value = false;
          tts.resetForChapter();
          sfc.unmount();
          if (!fromPopState && history.state && history.state.spDetail) {
            try { history.back(); } catch (_) {}
          }
        }

        async function reloadActiveDetail() {
          if (currentDetailRuntime) currentDetailRuntime.rawMdCache = '';
          await renderActiveDetail(0);
        }

        async function swipeDetail(dir) {
          if (!detailOpen.value) return;

          if (detailSource.value !== 'recommend') {
            var list = detailList.value;
            if (!list.length) return;
            var nextPos = detailCursor.value + dir;
            if (nextPos < 0) { notify('已经是本列表第 1 条'); return; }
            if (nextPos >= list.length) { notify('已经是本列表最后一条'); return; }
            detailCursor.value = nextPos;
            await renderActiveDetail(dir);
            return;
          }

          var step = FeedWindow.stepDetailCursor(windowItems.value, detailCursor.value, dir, pool.value, getVisitedSet());
          if (step.action === 'none') {
            notify('没有可切换的条目', 'warn');
            return;
          }
          windowItems.value = step.items;
          detailCursor.value = step.cursor;

          if (step.action === 'append-batch') {
            notify('已为你再刷 ' + step.added.length + ' 条新内容');
            hydrateWindowSlice(step.added);
          } else if (step.action === 'prepend-random') {
            notify('已回退到头部尽头，为你随出 1 条新内容');
            hydrateWindowSlice(step.added);
          }

          await renderActiveDetail(dir);
        }

        /* ---------------- 正文事件与防误触左右滑手势 ---------------- */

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
            if (!href || href.charAt(0) === '#') return;
            if (/^(?:https?:|mailto:|tel:)/i.test(href)) {
              anchor.setAttribute('target', '_blank');
              anchor.setAttribute('rel', 'noopener noreferrer');
            } else if (activeDetailItem.value) {
              e.preventDefault();
              var cleanRoute = Parser.normalizeRouteLink(href.split('#')[0] || activeDetailItem.value.route);
              window.open(Store.buildBookUrl(activeDetailItem.value.wsId, activeDetailItem.value.bookId, cleanRoute), '_blank', 'noopener');
            }
          }
        }

        function onArticleDblClick(e) {
          if (!e.target || !e.target.closest) return;
          if (e.target.closest('pre, code, table, button, a, input, select, .dh-tts-pin-handle')) return;
          var blockEl = e.target.closest('#dh-article-mount h1, #dh-article-mount h2, #dh-article-mount h3, #dh-article-mount p, #dh-article-mount li, #dh-article-mount blockquote');
          if (!blockEl) return;
          try { window.getSelection && window.getSelection().removeAllRanges(); } catch (_) {}
          tts.playFromClientPoint(e.clientX, e.clientY, blockEl);
        }

        function resetSwipeVisual() {
          swipeDragging.value = false;
          swipeDx.value = 0;
          swipeHintText.value = '';
          touchCtx = null;
        }

        function onReaderTouchStart(e) {
          if (!detailOpen.value || !e.touches || e.touches.length !== 1) return;
          var scroller = document.getElementById('sp-reader-scroller');
          if (isHorizontallyScrollableTarget(e.target, scroller)) {
            touchCtx = null;
            return;
          }
          touchCtx = {
            startX: e.touches[0].clientX,
            startY: e.touches[0].clientY,
            locked: '', // '' | 'horizontal' | 'vertical'
            dx: 0
          };
        }

        function onReaderTouchMove(e) {
          if (!touchCtx || !e.touches || e.touches.length !== 1) return;
          var dx = e.touches[0].clientX - touchCtx.startX;
          var dy = e.touches[0].clientY - touchCtx.startY;
          if (!touchCtx.locked) {
            if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
            if (Math.abs(dx) > Math.abs(dy) * 1.6) {
              touchCtx.locked = 'horizontal';
              swipeDragging.value = true;
            } else {
              touchCtx.locked = 'vertical';
              return;
            }
          }
          if (touchCtx.locked !== 'horizontal') return;
          if (e.cancelable) e.preventDefault();
          touchCtx.dx = dx;
          // 轻微阻尼跟手位移，上限 ±36px
          swipeDx.value = Math.max(-36, Math.min(36, dx * 0.35));
          if (dx < -28) {
            swipeHintSide.value = 'right';
            swipeHintText.value = (detailSource.value === 'recommend' && detailCursor.value >= detailList.value.length - 1)
              ? '⚡ 松手再刷 10 条 →'
              : '下一条 →';
          } else if (dx > 28) {
            swipeHintSide.value = 'left';
            swipeHintText.value = (detailSource.value === 'recommend' && detailCursor.value === 0)
              ? '🎲 松手随一条新的'
              : '← 上一条';
          } else {
            swipeHintText.value = '';
          }
        }

        function onReaderTouchEnd() {
          if (!touchCtx) return;
          var ctx = touchCtx;
          resetSwipeVisual();
          if (ctx.locked === 'horizontal' && Math.abs(ctx.dx) >= 64) {
            swipeDetail(ctx.dx < 0 ? 1 : -1);
          }
        }

        function onReaderTouchCancel() {
          resetSwipeVisual();
        }

        /* ---------------- 全局事件与生命周期 ---------------- */

        function onPopState() {
          if (detailOpen.value && !(history.state && history.state.spDetail)) {
            closeDetail(true);
          }
        }

        function onWindowResize() {
          var sc = document.getElementById('sp-feed-scroller');
          feedViewportH.value = sc ? sc.clientHeight : (window.innerHeight || 800);
          tts.refreshGeometry();
        }

        function onGlobalKeydown(e) {
          if (scopeModalOpen.value || settingsModalOpen.value) {
            if (e.key === 'Escape') { scopeModalOpen.value = false; settingsModalOpen.value = false; }
            return;
          }
          if (!detailOpen.value) return;
          var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          if (e.key === 'Escape') { closeDetail(false); return; }
          if (e.key === 'ArrowRight') { e.preventDefault(); swipeDetail(1); return; }
          if (e.key === 'ArrowLeft') { e.preventDefault(); swipeDetail(-1); return; }
          if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey && activeDetailItem.value) {
            e.preventDefault();
            onToggleStar(activeDetailItem.value);
            return;
          }
          tts.handleKeydown(e);
        }

        var unsubscribeSync = null;

        Vue.onMounted(async function () {
          window.addEventListener('popstate', onPopState);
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

          var sc = document.getElementById('sp-feed-scroller');
          if (sc) feedViewportH.value = sc.clientHeight || window.innerHeight || 800;

          await reloadPool();
        });

        Vue.onUnmounted(function () {
          window.removeEventListener('popstate', onPopState);
          window.removeEventListener('resize', onWindowResize);
          window.removeEventListener('keydown', onGlobalKeydown);
          if (unsubscribeSync) unsubscribeSync();
          tts.dispose();
          sfc.unmount();
        });

        return {
          isDark: isDark,
          toggleTheme: toggleTheme,
          globalToken: globalToken,
          hasSiblingToken: hasSiblingToken,
          workspaces: workspaces,
          sparksSources: sparksSources,
          pool: pool,
          skippedFsWorkspaces: skippedFsWorkspaces,
          scanErrors: scanErrors,
          currentScope: currentScope,
          scopeLabel: scopeLabel,
          activeTab: activeTab,
          activeList: activeList,
          windowItems: windowItems,
          starsList: starsList,
          historyList: historyList,
          maxWindow: FeedWindow.MAX_WINDOW,
          virtualSlice: virtualSlice,
          visibleItems: visibleItems,
          loadingPool: loadingPool,
          loadingBatch: loadingBatch,
          clearHistoryArmed: clearHistoryArmed,
          scopeModalOpen: scopeModalOpen,
          settingsModalOpen: settingsModalOpen,
          showTokenPlain: showTokenPlain,
          toastText: toastText,
          toastTone: toastTone,
          // 详情层
          detailOpen: detailOpen,
          detailSource: detailSource,
          detailCursor: detailCursor,
          detailList: detailList,
          activeDetailItem: activeDetailItem,
          loadingDetail: loadingDetail,
          detailError: detailError,
          hasDetailAudio: hasDetailAudio,
          swipeDragging: swipeDragging,
          swipeDragStyle: swipeDragStyle,
          swipeHintText: swipeHintText,
          swipeHintSide: swipeHintSide,
          swipeAnimClass: swipeAnimClass,
          // 听书
          ttsBarOpen: tts.ttsBarOpen,
          ttsMinimized: tts.ttsMinimized,
          ttsDockMode: tts.ttsDockMode,
          ttsPipOpen: tts.ttsPipOpen,
          ttsLyricsOpen: tts.ttsLyricsOpen,
          ttsLyricsItems: tts.ttsLyricsItems,
          ttsActiveLyricIndex: tts.ttsActiveLyricIndex,
          ttsPlaying: tts.ttsPlaying,
          ttsMode: tts.ttsMode,
          ttsRate: tts.ttsRate,
          ttsAutoNext: tts.ttsAutoNext,
          ttsShowCaption: tts.ttsShowCaption,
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
          // 方法
          formatShortTime: formatShortTime,
          isItemStarred: isItemStarred,
          onToggleStar: onToggleStar,
          confirmClearHistory: confirmClearHistory,
          switchTab: switchTab,
          reloadPool: reloadPool,
          refreshBatch: refreshBatch,
          loadMoreTen: loadMoreTen,
          selectScope: selectScope,
          authorizeSkippedFs: authorizeSkippedFs,
          saveGlobalToken: saveGlobalToken,
          reuseSiblingToken: reuseSiblingToken,
          onFeedScroll: onFeedScroll,
          openDetailFromList: openDetailFromList,
          closeDetail: closeDetail,
          reloadActiveDetail: reloadActiveDetail,
          swipeDetail: swipeDetail,
          onArticleClick: onArticleClick,
          onArticleDblClick: onArticleDblClick,
          onReaderTouchStart: onReaderTouchStart,
          onReaderTouchMove: onReaderTouchMove,
          onReaderTouchEnd: onReaderTouchEnd,
          onReaderTouchCancel: onReaderTouchCancel,
          onCaretPinDown: tts.onCaretPinDown,
          onProgressPointerDown: tts.onProgressPointerDown,
          onProgressPointerMove: tts.onProgressPointerMove,
          onProgressPointerLeave: tts.onProgressPointerLeave,
          scrollToActiveScan: tts.scrollToActive,
          toggleTtsBar: tts.toggleBar,
          toggleTtsPlay: tts.togglePlay,
          ttsStep: tts.step,
          cycleTtsRate: tts.cycleRate,
          toggleTtsPip: tts.togglePipWindow,
          toggleTtsLyrics: tts.toggleLyricsDrawer,
          jumpToLyricItem: tts.jumpToLyricItem,
          onLyricsListScroll: tts.onLyricsListScroll
        };
      }
    });

    app.mount('#app');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startFeedApp);
  } else {
    startFeedApp();
  }
})(window);
