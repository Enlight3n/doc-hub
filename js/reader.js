/* Doc Hub · js/reader.js
 * 网页 2：单书纯净三栏阅读页（URL 参数驱动 ?ws=...&book=...&route=...，左侧仅渲染本书章节目录）
 */
(function (root) {
  'use strict';

  var GH = root.DocHubGitHub;
  var Parser = root.DocHubParser;
  var Store = root.DocHubStore;
  var TTS = root.DocHubTTS;

  /* 内置通用排版交互组件（若仓库自带同名 .vue 则自动被私有仓覆盖） */
  function buildBuiltinComponents(onNavigate) {
    var RefTip = {
      name: 'RefTip',
      props: {
        label: { type: String, default: '参考定理' },
        source: { type: String, default: '' },
        summary: { type: String, default: '' },
        to: { type: String, default: '' }
      },
      setup: function (props) {
        var open = Vue.ref(false);
        function toggle(e) {
          e.stopPropagation();
          open.value = !open.value;
        }
        function jump(e) {
          e.preventDefault();
          e.stopPropagation();
          open.value = false;
          if (props.to) onNavigate(props.to);
        }
        return function () {
          return Vue.h('span', {
            class: 'dh-reftip-wrap',
            style: 'position:relative;display:inline-block;',
            onMouseenter: function () { open.value = true; },
            onMouseleave: function () { open.value = false; }
          }, [
            Vue.h('button', {
              type: 'button',
              onClick: toggle,
              style: 'display:inline-flex;align-items:center;gap:4px;padding:1px 8px;margin:0 2px;border-radius:999px;border:1px solid var(--ec-border-strong);background:var(--vp-c-brand-soft);color:var(--vp-c-brand-1);font-size:12.5px;font-weight:600;cursor:pointer;line-height:1.5;'
            }, ['↗ ', props.label]),
            open.value ? Vue.h('span', {
              style: 'position:absolute;left:0;bottom:calc(100% + 6px);z-index:50;width:290px;max-width:78vw;padding:10px 12px;border-radius:10px;border:1px solid var(--ec-border-strong);background:var(--vp-c-bg-elv);box-shadow:0 10px 28px rgba(0,0,0,0.24);text-align:left;display:block;font-size:12.5px;line-height:1.55;color:var(--vp-c-text-1);'
            }, [
              props.source ? Vue.h('span', {
                style: 'display:block;font-size:11px;font-weight:700;color:var(--vp-c-brand-1);margin-bottom:3px;'
              }, props.source) : null,
              Vue.h('span', { style: 'display:block;color:var(--vp-c-text-2);' }, props.summary),
              props.to ? Vue.h('button', {
                type: 'button',
                onClick: jump,
                style: 'margin-top:7px;padding:2px 8px;border-radius:6px;border:1px solid var(--ec-border-strong);background:var(--vp-c-brand-soft);color:var(--vp-c-brand-1);font-size:11.5px;font-weight:600;cursor:pointer;'
              }, '跳转原章节 →') : null
            ]) : null
          ]);
        };
      }
    };

    var ByteLayoutBar = {
      name: 'ByteLayoutBar',
      props: {
        kicker: { type: String, default: 'MEMORY LAYOUT' },
        title: { type: String, default: '' },
        subtitle: { type: String, default: '' },
        rows: { type: Array, default: function () { return []; } },
        footnote: { type: String, default: '' }
      },
      setup: function (props) {
        var toneMap = {
          accent: { bg: 'var(--vp-c-brand-soft)', border: 'var(--ec-border-strong)', fg: 'var(--vp-c-brand-1)' },
          good: { bg: 'var(--ec-good-soft)', border: 'rgba(16,185,129,0.32)', fg: 'var(--ec-good)' },
          warn: { bg: 'var(--ec-warn-soft)', border: 'rgba(245,158,11,0.32)', fg: 'var(--ec-warn)' },
          bad: { bg: 'var(--ec-bad-soft)', border: 'rgba(244,63,94,0.32)', fg: 'var(--ec-bad)' },
          cool: { bg: 'var(--ec-cool-soft)', border: 'rgba(14,165,233,0.32)', fg: 'var(--ec-cool)' },
          violet: { bg: 'var(--ec-violet-soft)', border: 'rgba(139,92,246,0.32)', fg: 'var(--ec-violet)' },
          muted: { bg: 'var(--vp-c-bg-soft)', border: 'var(--vp-c-border)', fg: 'var(--vp-c-text-2)' }
        };
        return function () {
          return Vue.h('div', { class: 'ec-card' }, [
            props.kicker ? Vue.h('div', { class: 'ec-kicker' }, props.kicker) : null,
            props.title ? Vue.h('div', { class: 'ec-card-title' }, props.title) : null,
            props.subtitle ? Vue.h('div', { class: 'ec-card-sub', style: 'margin-bottom:12px;' }, props.subtitle) : null,
            Vue.h('div', { class: 'ec-grid-bg', style: 'display:flex;flex-direction:column;gap:12px;' },
              (props.rows || []).map(function (row, idx) {
                return Vue.h('div', { key: idx }, [
                  (row.header || row.hlsl) ? Vue.h('div', {
                    style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;'
                  }, [
                    Vue.h('span', { style: 'font-weight:650;color:var(--vp-c-text-1);' }, row.header || ''),
                    row.hlsl ? Vue.h('code', {
                      style: 'font-family:var(--vp-font-family-mono);font-size:11px;padding:1px 6px;border-radius:5px;background:var(--vp-c-bg-soft);color:var(--vp-c-brand-1);'
                    }, row.hlsl) : null
                  ]) : null,
                  Vue.h('div', {
                    style: 'display:flex;flex-wrap:wrap;gap:6px;'
                  }, (row.fields || []).map(function (f, fIdx) {
                    var t = toneMap[f.tone] || toneMap.muted;
                    var span = Math.max(1, Number(f.span || 3));
                    return Vue.h('div', {
                      key: fIdx,
                      style: 'flex:' + span + ' 1 110px;padding:8px 10px;border-radius:8px;border:1px solid ' + t.border + ';background:' + t.bg + ';min-width:0;'
                    }, [
                      Vue.h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:4px;' }, [
                        Vue.h('span', { style: 'font-family:var(--vp-font-family-mono);font-size:12px;font-weight:700;color:' + t.fg + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' }, f.name || ''),
                        f.badge ? Vue.h('span', { style: 'font-family:var(--vp-font-family-mono);font-size:10.5px;padding:1px 5px;border-radius:4px;background:rgba(0,0,0,0.08);color:' + t.fg + ';white-space:nowrap;' }, f.badge) : null
                      ]),
                      f.meta ? Vue.h('div', { style: 'font-size:11.5px;color:var(--vp-c-text-2);margin-top:3px;line-height:1.4;' }, f.meta) : null
                    ]);
                  }))
                ]);
              })
            ),
            props.footnote ? Vue.h('div', { style: 'margin-top:10px;font-size:12px;color:var(--vp-c-text-2);line-height:1.55;' }, props.footnote) : null
          ]);
        };
      }
    };

    var FormulaCard = {
      name: 'FormulaCard',
      props: {
        kicker: { type: String, default: 'EQUATION' },
        title: { type: String, default: '' },
        lines: { type: Array, default: function () { return []; } },
        notes: { type: Array, default: function () { return []; } }
      },
      setup: function (props) {
        return function () {
          return Vue.h('div', { class: 'ec-card' }, [
            props.kicker ? Vue.h('div', { class: 'ec-kicker' }, props.kicker) : null,
            props.title ? Vue.h('div', { class: 'ec-card-title', style: 'margin-bottom:10px;' }, props.title) : null,
            Vue.h('div', {
              class: 'ec-grid-bg',
              style: 'font-family:var(--vp-font-family-mono);font-size:13.5px;line-height:1.75;color:var(--vp-c-brand-1);font-weight:600;'
            }, (props.lines || []).map(function (ln, idx) {
              return Vue.h('div', { key: idx, innerHTML: ln });
            })),
            (props.notes && props.notes.length) ? Vue.h('div', {
              style: 'margin-top:10px;display:grid;gap:6px;'
            }, props.notes.map(function (n, idx) {
              return Vue.h('div', {
                key: idx,
                style: 'display:flex;gap:8px;align-items:baseline;font-size:12.5px;line-height:1.5;'
              }, [
                Vue.h('code', {
                  style: 'font-family:var(--vp-font-family-mono);font-size:11.5px;padding:1px 6px;border-radius:5px;background:var(--vp-c-brand-soft);color:var(--vp-c-brand-1);white-space:nowrap;'
                }, n.sym || ''),
                Vue.h('span', { style: 'color:var(--vp-c-text-2);' }, n.desc || '')
              ]);
            })) : null
          ]);
        };
      }
    };

    return {
      RefTip: RefTip,
      ByteLayoutBar: ByteLayoutBar,
      FormulaCard: FormulaCard
    };
  }

  function startReaderApp() {
    var bootEl = document.getElementById('dh-boot-fallback');
    if (!root.Vue) {
      if (bootEl) bootEl.textContent = '未能加载 Vue 3 运行时，请检查网络连接后刷新页面。';
      return;
    }
    if (bootEl) bootEl.style.display = 'none';

    var app = Vue.createApp({
      setup: function () {
        var isDark = Vue.ref(Store.applyTheme(Store.getStoredTheme()));
        function toggleTheme() {
          isDark.value = !isDark.value;
          Store.setStoredTheme(isDark.value);
        }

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
        var searchModalOpen = Vue.ref(false);
        var tokenModalOpen = Vue.ref(false);
        var showTokenPlain = Vue.ref(false);
        var searchQuery = Vue.ref('');

        var toastText = Vue.ref('');
        var toastTone = Vue.ref('good');
        var toastTimer = null;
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

        /* ---------------- 听书状态与控制 ---------------- */

        var ttsBarOpen = Vue.ref(false);
        var ttsPlaying = Vue.ref(false);
        var ttsLoading = Vue.ref(false);
        var ttsMode = Vue.ref('webspeech');
        var ttsRate = Vue.ref(1.0);
        var ttsAutoNext = Vue.ref(true);
        var ttsSegments = Vue.ref([]);
        var ttsSegIndex = Vue.ref(0);
        var ttsAudioTime = Vue.ref(0);
        var ttsAudioDuration = Vue.ref(0);
        var htmlAudioEl = null;
        var activeAudioObjUrl = '';
        var wakeLockSentinel = null;

        var activeBookCtx = {
          treeMap: {},
          bookMdMap: {},
          bookAudioMap: {},
          customComponents: {}
        };

        var hasRepoAudio = Vue.computed(function () {
          return Boolean(activeBookCtx.bookAudioMap && activeBookCtx.bookAudioMap[currentRoute.value]);
        });

        var ttsCurrentLine = Vue.computed(function () {
          if (ttsLoading.value) return '正在读取离线音频…';
          if (ttsMode.value === 'repo-audio') {
            var cur = Math.floor(ttsAudioTime.value);
            var dur = Math.floor(ttsAudioDuration.value);
            var fmt = function (s) { return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
            return '🔒 预合成离线音频 · ' + fmt(cur) + ' / ' + (dur ? fmt(dur) : '--:--') + '（支持息屏与耳机切章）';
          }
          var segs = ttsSegments.value;
          if (!segs.length) return '当前章节无可朗读正文';
          return '[' + (ttsSegIndex.value + 1) + '/' + segs.length + '] ' + segs[ttsSegIndex.value];
        });

        async function acquireWakeLock() {
          if (navigator.wakeLock && navigator.wakeLock.request) {
            try { wakeLockSentinel = await navigator.wakeLock.request('screen'); } catch (_) {}
          }
        }
        function releaseWakeLock() {
          if (wakeLockSentinel) {
            try { wakeLockSentinel.release(); } catch (_) {}
            wakeLockSentinel = null;
          }
        }
        function stopAllTtsPlayback() {
          ttsPlaying.value = false;
          if (htmlAudioEl) {
            try { htmlAudioEl.pause(); } catch (_) {}
          }
          if (root.speechSynthesis) {
            try { root.speechSynthesis.cancel(); } catch (_) {}
          }
          releaseWakeLock();
        }
        function revokeAudioUrl() {
          if (activeAudioObjUrl) {
            try { URL.revokeObjectURL(activeAudioObjUrl); } catch (_) {}
            activeAudioObjUrl = '';
          }
        }
        function formatChapterTitleForMedia() {
          var hit = flatChapters.value.find(function (c) { return c.link === currentRoute.value; });
          return hit ? hit.text : displayBookName.value;
        }
        function onTtsChapterFinished() {
          ttsPlaying.value = false;
          releaseWakeLock();
          if (ttsAutoNext.value && prevNext.value.next) {
            notify('本章听完，自动连播下一章：' + prevNext.value.next.text);
            loadChapter(prevNext.value.next.link, '', false).then(function () {
              startTtsForCurrentChapter();
            });
          }
        }
        function speakWebSegment(index) {
          if (!root.speechSynthesis) {
            notify('当前浏览器不支持 Web Speech 实时朗读', 'warn');
            return;
          }
          var segs = ttsSegments.value;
          if (!segs.length) return;
          var clamped = Math.max(0, Math.min(segs.length - 1, index));
          ttsSegIndex.value = clamped;
          try { root.speechSynthesis.cancel(); } catch (_) {}

          var utter = new SpeechSynthesisUtterance(segs[clamped]);
          utter.lang = 'zh-CN';
          utter.rate = ttsRate.value;
          var bestVoice = TTS ? TTS.pickBestChineseVoice() : null;
          if (bestVoice) utter.voice = bestVoice;

          utter.onend = function () {
            if (!ttsPlaying.value) return;
            if (ttsSegIndex.value + 1 < ttsSegments.value.length) {
              speakWebSegment(ttsSegIndex.value + 1);
            } else {
              onTtsChapterFinished();
            }
          };
          utter.onerror = function () {};
          ttsPlaying.value = true;
          acquireWakeLock();
          root.speechSynthesis.speak(utter);
        }
        async function startTtsForCurrentChapter() {
          stopAllTtsPlayback();
          revokeAudioUrl();
          ttsBarOpen.value = true;

          var audioEntry = activeBookCtx.bookAudioMap ? activeBookCtx.bookAudioMap[currentRoute.value] : null;
          if (audioEntry && activeWorkspace.value) {
            ttsMode.value = 'repo-audio';
            ttsLoading.value = true;
            try {
              var bytes = await Store.fetchWorkspaceAudioBytes(activeWorkspace.value, audioEntry.node, globalToken.value, activeFsHandle);
              var blob = new Blob([bytes], { type: audioEntry.mime });
              activeAudioObjUrl = URL.createObjectURL(blob);
              if (!htmlAudioEl) {
                htmlAudioEl = new Audio();
                htmlAudioEl.addEventListener('timeupdate', function () {
                  ttsAudioTime.value = htmlAudioEl.currentTime || 0;
                  ttsAudioDuration.value = htmlAudioEl.duration || 0;
                });
                htmlAudioEl.addEventListener('ended', function () {
                  onTtsChapterFinished();
                });
              }
              htmlAudioEl.src = activeAudioObjUrl;
              htmlAudioEl.playbackRate = ttsRate.value;
              await htmlAudioEl.play();
              ttsPlaying.value = true;
              if (TTS) {
                TTS.setupMediaSession(
                  { title: formatChapterTitleForMedia(), book: displayBookName.value, modeLabel: '离线听书' },
                  {
                    onPlay: function () { htmlAudioEl.play(); ttsPlaying.value = true; },
                    onPause: function () { htmlAudioEl.pause(); ttsPlaying.value = false; },
                    onPrev: function () { ttsStep(-1); },
                    onNext: function () { ttsStep(1); },
                    onSeekBack: function () { htmlAudioEl.currentTime = Math.max(0, htmlAudioEl.currentTime - 15); },
                    onSeekFwd: function () { htmlAudioEl.currentTime = Math.min(htmlAudioEl.duration || 0, htmlAudioEl.currentTime + 15); }
                  }
                );
              }
              return;
            } catch (_) {
              notify('拉取预合成音频失败，已自动降级为浏览器实时清洗朗读', 'warn');
            } finally {
              ttsLoading.value = false;
            }
          }

          ttsMode.value = 'webspeech';
          ttsSegments.value = TTS ? TTS.extractSpokenSegments(currentRawMd.value) : [];
          ttsSegIndex.value = 0;
          if (!ttsSegments.value.length) {
            notify('当前页没有可朗读的散文段落', 'warn');
            return;
          }
          if (TTS) {
            TTS.setupMediaSession(
              { title: formatChapterTitleForMedia(), book: displayBookName.value, modeLabel: '实时清洗朗读' },
              {
                onPlay: function () { toggleTtsPlay(); },
                onPause: function () { toggleTtsPlay(); },
                onPrev: function () { ttsStep(-1); },
                onNext: function () { ttsStep(1); }
              }
            );
          }
          speakWebSegment(0);
        }
        function toggleTtsBar() {
          if (ttsBarOpen.value) {
            stopAllTtsPlayback();
            revokeAudioUrl();
            ttsBarOpen.value = false;
          } else {
            startTtsForCurrentChapter();
          }
        }
        function toggleTtsPlay() {
          if (!ttsBarOpen.value) {
            startTtsForCurrentChapter();
            return;
          }
          if (ttsMode.value === 'repo-audio' && htmlAudioEl && htmlAudioEl.src) {
            if (ttsPlaying.value) {
              htmlAudioEl.pause();
              ttsPlaying.value = false;
            } else {
              htmlAudioEl.play();
              ttsPlaying.value = true;
            }
            return;
          }
          if (ttsPlaying.value) {
            stopAllTtsPlayback();
          } else {
            if (!ttsSegments.value.length && TTS) {
              ttsSegments.value = TTS.extractSpokenSegments(currentRawMd.value);
            }
            speakWebSegment(ttsSegIndex.value);
          }
        }
        function ttsStep(delta) {
          if (ttsMode.value === 'repo-audio' && htmlAudioEl) {
            htmlAudioEl.currentTime = Math.max(0, Math.min(htmlAudioEl.duration || 99999, (htmlAudioEl.currentTime || 0) + delta * 15));
            return;
          }
          var nextIdx = ttsSegIndex.value + delta;
          if (nextIdx >= 0 && nextIdx < ttsSegments.value.length) {
            speakWebSegment(nextIdx);
          }
        }
        function cycleTtsRate() {
          var rates = [1.0, 1.25, 1.5, 1.75];
          var curIdx = rates.indexOf(ttsRate.value);
          ttsRate.value = rates[(curIdx + 1) % rates.length];
          if (ttsMode.value === 'repo-audio' && htmlAudioEl) {
            htmlAudioEl.playbackRate = ttsRate.value;
          } else if (ttsPlaying.value) {
            speakWebSegment(ttsSegIndex.value);
          }
        }

        /* ---------------- 动态文章挂载与 SFC 编译 ---------------- */

        var mountedArticleApp = null;

        function unmountArticleApp() {
          if (mountedArticleApp) {
            try { mountedArticleApp.unmount(); } catch (_) {}
            mountedArticleApp = null;
          }
          var host = document.getElementById('dh-article-mount');
          if (host) host.innerHTML = '';
        }

        function clearDynamicSfcStyles() {
          var oldStyles = document.querySelectorAll('style[data-dh-sfc="1"]');
          for (var i = 0; i < oldStyles.length; i++) {
            oldStyles[i].remove();
          }
        }

        function registerRepoVueComponents(ws, book, tree) {
          clearDynamicSfcStyles();
          var builtins = buildBuiltinComponents(navigateToRoute);
          var registry = Object.assign({}, builtins);
          if (!root['vue3-sfc-loader']) return registry;

          var loadModule = root['vue3-sfc-loader'].loadModule;
          var sub = Parser.normalizePath(book.subpath);
          var compPrefix = sub ? (sub + '/.vitepress/theme/components/') : '.vitepress/theme/components/';
          var sharedPrefix = '_shared/theme/';

          var sfcOptions = {
            moduleCache: {
              vue: Vue,
              typescript: root.ts,
              vitepress: {
                withBase: function (p) { return p; },
                useData: function () {
                  return {
                    isDark: isDark,
                    site: Vue.ref({ title: displayBookName.value, base: '/' }),
                    page: Vue.ref({ relativePath: currentRoute.value })
                  };
                },
                useRoute: function () { return { path: currentRoute.value }; },
                useRouter: function () { return { go: function (to) { navigateToRoute(to); } }; }
              }
            },
            getFile: async function (relUrl) {
              var cleanPath = Parser.normalizePath(relUrl);
              var node = activeBookCtx.treeMap[cleanPath];
              if (!node && !/\.(vue|ts|js|css|json)$/.test(cleanPath)) {
                var exts = ['.ts', '.js', '.vue'];
                for (var i = 0; i < exts.length; i++) {
                  if (activeBookCtx.treeMap[cleanPath + exts[i]]) {
                    cleanPath = cleanPath + exts[i];
                    node = activeBookCtx.treeMap[cleanPath];
                    break;
                  }
                }
              }
              if (!node) throw new Error('未找到组件依赖文件: ' + cleanPath);
              var content = await Store.fetchWorkspaceFileText(ws, node, globalToken.value, activeFsHandle, false);
              return {
                getContentData: function () { return content; },
                type: cleanPath.endsWith('.vue') ? '.vue' : (cleanPath.endsWith('.ts') ? '.ts' : (cleanPath.endsWith('.css') ? '.css' : '.mjs'))
              };
            },
            addStyle: function (textContent) {
              var style = document.createElement('style');
              style.setAttribute('data-dh-sfc', '1');
              style.textContent = textContent;
              document.head.appendChild(style);
            }
          };

          tree.forEach(function (node) {
            if (node.type !== 'blob' || !node.path.endsWith('.vue')) return;
            if (node.path.indexOf(compPrefix) === 0 || node.path.indexOf(sharedPrefix) === 0) {
              var baseName = node.path.split('/').pop().replace(/\.vue$/, '');
              if (!/^[A-Z][A-Za-z0-9]*$/.test(baseName)) return;
              registry[baseName] = Vue.defineAsyncComponent({
                loader: function () { return loadModule('/' + node.path, sfcOptions); },
                errorComponent: {
                  setup: function () {
                    return function () {
                      return Vue.h('div', { class: 'custom-block warning' }, [
                        Vue.h('div', { class: 'custom-block-title' }, '交互组件加载提示 (' + baseName + ')'),
                        Vue.h('div', '该自定义 Vue 组件在运行时编译时遇到未解析依赖，正文其余部分不受影响。')
                      ]);
                    };
                  }
                }
              });
            }
          });

          return registry;
        }

        function mountCompiledTemplate(templateHtml, componentsRegistry) {
          unmountArticleApp();
          Vue.nextTick(function () {
            var host = document.getElementById('dh-article-mount');
            if (!host) return;
            try {
              var DynamicDocRoot = {
                template: '<div class="vp-doc">' + templateHtml + '</div>',
                components: componentsRegistry
              };
              var subApp = Vue.createApp(DynamicDocRoot);
              Object.keys(componentsRegistry).forEach(function (name) {
                subApp.component(name, componentsRegistry[name]);
              });
              subApp.config.warnHandler = function () {};
              subApp.mount(host);
              mountedArticleApp = subApp;
            } catch (_) {
              host.innerHTML = '<div class="vp-doc">' + templateHtml + '</div>';
            }
          });
        }

        /* ---------------- 章节目录展平、搜索与链接解析 ---------------- */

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
            (node.subGroups || []).forEach(function (sg) {
              walk(sg, prefix);
            });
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

        var filteredChapters = Vue.computed(function () {
          var q = searchQuery.value.trim().toLowerCase();
          if (!q) return flatChapters.value;
          return flatChapters.value.filter(function (c) {
            return c.text.toLowerCase().indexOf(q) !== -1 ||
              c.group.toLowerCase().indexOf(q) !== -1 ||
              c.link.toLowerCase().indexOf(q) !== -1;
          });
        });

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
          try {
            history.replaceState(null, '', Store.buildBookUrl(ws.id, book.id, route));
          } catch (_) {}
          var hit = flatChapters.value.find(function (c) { return c.link === route; });
          var chTitle = hit ? hit.text : '';
          document.title = chTitle
            ? (chTitle + ' · ' + displayBookName.value + ' · Doc Hub')
            : (displayBookName.value + ' · Doc Hub');
        }

        async function loadChapter(routeLink, hashAnchor, bypassCache) {
          var ws = activeWorkspace.value;
          var book = activeBook.value;
          if (!ws || !book) return;

          var normalized = Parser.normalizeRouteLink(routeLink);
          errorMessage.value = '';
          loadingPage.value = true;
          mobileDrawerOpen.value = false;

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
            if (!targetNode) {
              throw new Error('在该目录中未找到 Markdown 章节: ' + normalized + '.md');
            }

            var rawMd = await Store.fetchWorkspaceFileText(ws, targetNode, globalToken.value, activeFsHandle, Boolean(bypassCache));
            currentRawMd.value = rawMd;
            if (ttsBarOpen.value && ttsPlaying.value) stopAllTtsPlayback();

            currentRoute.value = normalized;
            Store.saveLastRoute(book.id, normalized);
            updateReaderUrlAndTitle(normalized);

            var extracted = Parser.extractFrontmatter(rawMd);
            currentFrontmatter.value = extracted.frontmatter || {};

            var compiled = Parser.compileVitePressMarkdown(extracted.body);
            currentOutline.value = compiled.outline || [];
            activeHeadingSlug.value = currentOutline.value[0] ? currentOutline.value[0].slug : '';

            mountCompiledTemplate(compiled.templateHtml, activeBookCtx.customComponents);

            Vue.nextTick(function () {
              if (hashAnchor) {
                setTimeout(function () { scrollToAnchor(hashAnchor); }, 60);
              } else {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            });
          } catch (err) {
            unmountArticleApp();
            errorMessage.value = err && err.message ? err.message : String(err);
          } finally {
            loadingPage.value = false;
          }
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

        function scrollToAnchor(slug) {
          var decoded = slug;
          try { decoded = decodeURIComponent(slug); } catch (_) {}
          var el = document.getElementById(decoded) || document.getElementById(slug);
          if (el) {
            activeHeadingSlug.value = el.id;
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }

        /* ---------------- 加载当前唯一书籍 ---------------- */

        async function loadActiveBook(forceRefresh, preferredRouteOverride) {
          var ws = activeWorkspace.value;
          var book = activeBook.value;
          if (!ws || !book) return;

          errorMessage.value = '';
          needsFsPermission.value = false;
          loadingBook.value = true;
          unmountArticleApp();

          try {
            if (ws.kind === 'github') {
              var effToken = (ws.token || globalToken.value || '').trim();
              if (!effToken) {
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
            tree.forEach(function (n) {
              if (n.type === 'blob') treeMap[n.path] = n;
            });
            activeBookCtx.treeMap = treeMap;

            var sub = Parser.normalizePath(book.subpath);
            var subPrefix = sub ? (sub + '/') : '';

            var mdRelPaths = [];
            var bookMdMap = {};
            tree.forEach(function (n) {
              if (n.type !== 'blob' || !/\.md$/i.test(n.path)) return;
              if (subPrefix && n.path.indexOf(subPrefix) !== 0) return;
              var rel = subPrefix ? n.path.slice(subPrefix.length) : n.path;
              if (rel.indexOf('.vitepress/') === 0 || rel.indexOf('node_modules/') === 0 || rel.indexOf('_archive/') === 0) return;
              mdRelPaths.push(rel);
              var routeKey = Parser.normalizeRouteLink('/' + rel.replace(/\.md$/i, ''));
              bookMdMap[routeKey] = n;
            });
            activeBookCtx.bookMdMap = bookMdMap;

            var bookAudioMap = {};
            var audioPrefix = subPrefix + '_audio/';
            tree.forEach(function (n) {
              if (n.type !== 'blob' || n.path.indexOf(audioPrefix) !== 0) return;
              if (!/\.(?:mp3|wav|m4a|ogg)$/i.test(n.path)) return;
              var aRel = n.path.slice(audioPrefix.length);
              var extMatch = aRel.match(/\.(mp3|wav|m4a|ogg)$/i);
              var ext = extMatch ? extMatch[1].toLowerCase() : 'mp3';
              var routeKey = Parser.normalizeRouteLink('/' + aRel.replace(/\.(?:mp3|wav|m4a|ogg)$/i, ''));
              var mime = ext === 'wav' ? 'audio/wav' : (ext === 'm4a' ? 'audio/mp4' : (ext === 'ogg' ? 'audio/ogg' : 'audio/mpeg'));
              if (!bookAudioMap[routeKey] || ext === 'mp3') {
                bookAudioMap[routeKey] = { node: n, mime: mime, ext: ext };
              }
            });
            activeBookCtx.bookAudioMap = bookAudioMap;

            var configCandidates = [
              subPrefix + '.vitepress/config.mts',
              subPrefix + '.vitepress/config.ts',
              subPrefix + '.vitepress/config.mjs',
              subPrefix + '.vitepress/config.js'
            ];
            var configNode = null;
            for (var i = 0; i < configCandidates.length; i++) {
              if (treeMap[configCandidates[i]]) {
                configNode = treeMap[configCandidates[i]];
                break;
              }
            }

            if (configNode) {
              var cfgText = await Store.fetchWorkspaceFileText(ws, configNode, globalToken.value, activeFsHandle, Boolean(forceRefresh));
              var parsedCfg = Parser.parseVitePressConfig(cfgText, mdRelPaths);
              bookTitle.value = parsedCfg.title || book.name;
              sidebarGroups.value = parsedCfg.sidebar;
            } else {
              bookTitle.value = book.name;
              sidebarGroups.value = Parser.parseVitePressConfig('', mdRelPaths).sidebar;
            }

            activeBookCtx.customComponents = registerRepoVueComponents(ws, book, tree);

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
          if (!activeFsHandle) {
            notify('本地目录授权已失效，请前往工作空间主页重新打开目录', 'warn');
            return;
          }
          var ok = await Store.requestDirReadPermission(activeFsHandle);
          if (!ok) {
            notify('未授予本地目录读取权限', 'warn');
            return;
          }
          needsFsPermission.value = false;
          loadActiveBook(false, Store.getUrlParams().get('route') || '');
        }

        function syncCurrentBook() {
          loadActiveBook(true, currentRoute.value);
        }

        function saveGlobalToken() {
          Store.setGlobalToken(globalToken.value);
          tokenModalOpen.value = false;
          notify('GitHub Token 已保存');
          if (activeWorkspace.value && activeWorkspace.value.kind === 'github') {
            loadActiveBook(true, currentRoute.value);
          }
        }

        function reuseSiblingToken() {
          var detected = GH.detectSiblingIdeaPoolAuth();
          if (!detected || !detected.token) {
            notify('当前域名下未检测到可复用的 Token', 'warn');
            return;
          }
          globalToken.value = detected.token;
          Store.setGlobalToken(detected.token);
          tokenModalOpen.value = false;
          notify('已复用同源 GitHub Token');
          if (activeWorkspace.value && activeWorkspace.value.kind === 'github') {
            loadActiveBook(true, currentRoute.value);
          }
        }

        /* ---------------- 正文交互与窗口监听 ---------------- */

        function onArticleClick(e) {
          var copyBtn = e.target.closest ? e.target.closest('.dh-copy-btn') : null;
          if (copyBtn && copyBtn.dataset.copy) {
            var rawCode = decodeURIComponent(copyBtn.dataset.copy);
            Store.copyTextWithFallback(rawCode);
            var prevLabel = copyBtn.textContent;
            copyBtn.textContent = '已复制 ✓';
            setTimeout(function () { copyBtn.textContent = prevLabel; }, 1500);
            return;
          }

          var anchor = e.target.closest ? e.target.closest('a') : null;
          if (anchor) {
            var href = anchor.getAttribute('href') || '';
            if (!href) return;
            if (href.charAt(0) === '#') {
              e.preventDefault();
              scrollToAnchor(href.slice(1));
              return;
            }
            if (!/^(?:https?:|mailto:|tel:)/i.test(href)) {
              e.preventDefault();
              navigateToRoute(href);
            } else {
              anchor.setAttribute('target', '_blank');
              anchor.setAttribute('rel', 'noopener noreferrer');
            }
          }
        }

        function onWindowScroll() {
          var docEl = document.documentElement;
          var total = docEl.scrollHeight - docEl.clientHeight;
          scrollProgress.value = total > 0 ? Math.min(100, Math.max(0, (window.scrollY / total) * 100)) : 0;

          var list = currentOutline.value;
          if (!list.length) return;
          var currentSlug = list[0].slug;
          for (var i = 0; i < list.length; i++) {
            var el = document.getElementById(list[i].slug);
            if (el && el.getBoundingClientRect().top <= 110) {
              currentSlug = list[i].slug;
            }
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
            if (hitWs && bookId) {
              hitBook = (hitWs.books || []).find(function (b) { return b.id === bookId; }) || null;
            }
          }
          if (!hitBook && bookId) {
            for (var i = 0; i < allWorkspaces.length; i++) {
              var found = (allWorkspaces[i].books || []).find(function (b) { return b.id === bookId; });
              if (found) {
                hitWs = allWorkspaces[i];
                hitBook = found;
                break;
              }
            }
          }
          return { ws: hitWs, book: hitBook, route: routeParam };
        }

        var unsubscribeSync = null;

        Vue.onMounted(async function () {
          window.addEventListener('scroll', onWindowScroll, { passive: true });
          window.addEventListener('keydown', onGlobalKeydown);
          unsubscribeSync = Store.subscribeCrossTabSync({
            onThemeChange: function (dark) {
              isDark.value = dark;
              Store.applyTheme(dark ? 'dark' : 'light');
            },
            onTokenChange: function (tok) {
              globalToken.value = tok;
            }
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
          try {
            window.name = Store.getBookWindowName(resolved.ws.id, resolved.book.id);
          } catch (_) {}

          await loadActiveBook(false, resolved.route);
        });

        Vue.onUnmounted(function () {
          window.removeEventListener('scroll', onWindowScroll);
          window.removeEventListener('keydown', onGlobalKeydown);
          if (unsubscribeSync) unsubscribeSync();
          stopAllTtsPlayback();
          revokeAudioUrl();
          unmountArticleApp();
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
          searchModalOpen: searchModalOpen,
          tokenModalOpen: tokenModalOpen,
          showTokenPlain: showTokenPlain,
          searchQuery: searchQuery,
          filteredChapters: filteredChapters,
          prevNext: prevNext,
          toastText: toastText,
          toastTone: toastTone,
          ttsBarOpen: ttsBarOpen,
          ttsPlaying: ttsPlaying,
          ttsMode: ttsMode,
          ttsRate: ttsRate,
          ttsAutoNext: ttsAutoNext,
          hasRepoAudio: hasRepoAudio,
          ttsCurrentLine: ttsCurrentLine,
          loadChapter: loadChapter,
          navigateToRoute: navigateToRoute,
          scrollToAnchor: scrollToAnchor,
          syncCurrentBook: syncCurrentBook,
          grantFsPermissionAndLoad: grantFsPermissionAndLoad,
          saveGlobalToken: saveGlobalToken,
          reuseSiblingToken: reuseSiblingToken,
          onArticleClick: onArticleClick,
          toggleTtsBar: toggleTtsBar,
          toggleTtsPlay: toggleTtsPlay,
          ttsStep: ttsStep,
          cycleTtsRate: cycleTtsRate
        };
      }
    });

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
          var depth = props.depth;
          var isRoot = depth === 0;
          var isCollapsed = !!node.collapsed;
          var children = [];

          children.push(Vue.h('button', {
            type: 'button',
            class: isRoot ? 'dh-nav-group-title dh-nav-collapsible' : 'dh-nav-subgroup-title dh-nav-collapsible',
            'aria-expanded': isCollapsed ? 'false' : 'true',
            onClick: function () { node.collapsed = !node.collapsed; }
          }, [
            Vue.h('span', { class: 'dh-nav-title-text' }, node.text),
            Vue.h('span', { class: ['dh-nav-chevron', { collapsed: isCollapsed }] }, '▾')
          ]));

          if (!isCollapsed) {
            (node.items || []).forEach(function (it) {
              children.push(Vue.h('button', {
                key: it.link,
                type: 'button',
                class: ['dh-nav-item', { active: props.currentRoute === it.link }],
                onClick: function () { ctx.emit('select', it.link); }
              }, it.text));
            });
            (node.subGroups || []).forEach(function (sub, idx) {
              children.push(Vue.h(Vue.resolveComponent('dh-sidebar-node'), {
                key: (sub.text || 'sub') + '-' + idx,
                node: sub,
                depth: depth + 1,
                currentRoute: props.currentRoute,
                onSelect: function (link) { ctx.emit('select', link); }
              }));
            });
          }

          return Vue.h('div', { class: isRoot ? 'dh-nav-group' : 'dh-nav-subgroup' }, children);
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
