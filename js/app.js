/* Doc Hub · js/app.js
 * 多私有仓书架管理 (localStorage) + 运行时 Vue 3 / SFC (.vue + TypeScript) 动态编译挂载引擎
 */
(function (root) {
  'use strict';

  var STORAGE_SOURCES = 'dochub_sources_v1';
  var STORAGE_ACTIVE = 'dochub_active_source_v1';
  var STORAGE_TOKEN = 'dochub_token_v1';
  var STORAGE_THEME = 'dochub_theme_v1';
  var STORAGE_LAST_ROUTE = 'dochub_last_routes_v1';

  var GH = root.DocHubGitHub;
  var Parser = root.DocHubParser;
  var Demo = root.DocHubDemo;
  var TTS = root.DocHubTTS;

  /* 默认书架为空（不再预置公开样板书，由用户自行添加私有仓或本地目录） */
  function getDefaultShelf() {
    return [];
  }

  /* IndexedDB 持久化本地目录句柄（FileSystemDirectoryHandle） */
  var IDB_NAME = 'dochub_fs_handles_v1';
  var IDB_STORE = 'handles';
  function openHandleDb() {
    return new Promise(function (resolve, reject) {
      if (!root.indexedDB) { resolve(null); return; }
      var req = root.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  async function idbPutHandle(key, handle) {
    try {
      var db = await openHandleDb();
      if (!db) return;
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(handle, key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    } catch (_) {}
  }
  async function idbDeleteHandle(key) {
    try {
      var db = await openHandleDb();
      if (!db) return;
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    } catch (_) {}
  }
  async function idbLoadAllHandles() {
    var map = {};
    try {
      var db = await openHandleDb();
      if (!db) return map;
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readonly');
        var req = tx.objectStore(IDB_STORE).openCursor();
        req.onsuccess = function (e) {
          var cursor = e.target.result;
          if (cursor) {
            map[cursor.key] = cursor.value;
            cursor.continue();
          } else {
            resolve();
          }
        };
        req.onerror = function () { reject(req.error); };
      });
    } catch (_) {}
    return map;
  }
  async function ensureDirReadPermission(dirHandle) {
    if (!dirHandle || typeof dirHandle.queryPermission !== 'function') return true;
    var perm = await dirHandle.queryPermission({ mode: 'read' });
    if (perm === 'granted') return true;
    if (typeof dirHandle.requestPermission === 'function') {
      perm = await dirHandle.requestPermission({ mode: 'read' });
      return perm === 'granted';
    }
    return false;
  }

  function getSourceGroupLabel(src) {
    if (!src) return '其他';
    if (src.group && String(src.group).trim()) return String(src.group).trim();
    if (src.isDemo) return '公开样板';
    return src.repo || src.owner || '未分组';
  }

  /* 内置通用排版交互组件（当阅读公开样板或某工程仓未带自定义组件时兜底，若私有仓存在同名 .vue 则自动被私有仓覆盖） */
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

  function renderOfflineFallbackShell(host) {
    var demo = Demo.DEMO_BOOK;
    var parsed = Parser.extractFrontmatter(demo.pages['/index']);
    var compiled = Parser.compileVitePressMarkdown(parsed.body);
    var fm = parsed.frontmatter;
    var featsHtml = (fm.features || []).map(function (f) {
      return '<div class="dh-feature-card"><div style="font-size:20px;">' + f.icon + '</div>' +
        '<div class="dh-feature-title">' + f.title + '</div>' +
        '<div class="dh-feature-details">' + f.details + '</div></div>';
    }).join('');
    host.style.padding = '0';
    host.style.textAlign = 'left';
    host.innerHTML =
      '<header class="dh-topbar">' +
        '<div class="dh-brand-cluster"><div class="dh-book-switcher"><span>📚</span><span>' + demo.name + '</span></div></div>' +
        '<div class="dh-actions"><span class="dh-icon-btn primary">⚙️ 书架与密钥 (联网激活完整 Vue 引擎)</span></div>' +
      '</header>' +
      '<div class="dh-shell">' +
        '<aside class="dh-sidebar"><div class="dh-repo-badge"><span>PUBLIC SHELL · DEMO</span></div>' +
          '<div class="dh-nav-group"><div class="dh-nav-group-title">公开样板间 · 架构与组件演示</div>' +
          '<div class="dh-nav-item active">1. 多私有仓挂载工作流</div>' +
          '<div class="dh-nav-item">2. 交互组件与二进制布局沙盒</div></div></aside>' +
        '<main class="dh-main"><div class="dh-article-wrap">' +
          '<section class="dh-hero"><div class="dh-hero-name">' + fm.heroName + '</div>' +
          '<div class="dh-hero-text">' + fm.heroText + '</div>' +
          '<div class="dh-hero-tagline">' + fm.heroTagline + '</div>' +
          '<div class="dh-features-grid">' + featsHtml + '</div></section>' +
          '<div class="vp-doc">' + compiled.templateHtml + '</div>' +
        '</div></main>' +
        '<aside class="dh-aside"><div class="dh-outline-title">本页目录</div>' +
          compiled.outline.map(function (h) { return '<span class="dh-outline-link active">' + h.title + '</span>'; }).join('') +
        '</aside>' +
      '</div>';
  }

  function startDocHub() {
    var bootEl = document.getElementById('dh-boot-fallback');
    if (!root.Vue) {
      if (bootEl) renderOfflineFallbackShell(bootEl);
      return;
    }
    if (bootEl) bootEl.style.display = 'none';

    var app = Vue.createApp({
      setup: function () {
        // 主题初始化
        var savedTheme = GH.safeGetStorage(STORAGE_THEME, 'dark');
        var isDark = Vue.ref(savedTheme !== 'light');
        function applyThemeClass() {
          if (isDark.value) document.documentElement.classList.add('dark');
          else document.documentElement.classList.remove('dark');
        }
        applyThemeClass();

        function toggleTheme() {
          isDark.value = !isDark.value;
          GH.safeSetStorage(STORAGE_THEME, isDark.value ? 'dark' : 'light');
          applyThemeClass();
        }

        // 书架与全局 Token 初始化
        var siblingAuth = GH.detectSiblingIdeaPoolAuth();
        var globalToken = Vue.ref(GH.safeGetStorage(STORAGE_TOKEN, '') || siblingAuth.token || '');
        var hasSiblingToken = Vue.ref(Boolean(siblingAuth.token));

        var sources = Vue.ref([]);
        try {
          var rawSources = GH.safeGetStorage(STORAGE_SOURCES, '');
          var parsed = rawSources ? JSON.parse(rawSources) : null;
          sources.value = Array.isArray(parsed)
            ? parsed.filter(function (s) { return s && !s.isDemo; })
            : getDefaultShelf();
        } catch (_) {
          sources.value = getDefaultShelf();
        }

        function persistSources() {
          GH.safeSetStorage(STORAGE_SOURCES, JSON.stringify(sources.value));
        }

        var initialActiveId = GH.safeGetStorage(STORAGE_ACTIVE, '') || (sources.value[0] ? sources.value[0].id : '');
        if (!sources.value.some(function (s) { return s.id === initialActiveId; })) {
          initialActiveId = sources.value[0] ? sources.value[0].id : '';
        }
        var activeSourceId = Vue.ref(initialActiveId);

        var lastRoutesMap = {};
        try {
          lastRoutesMap = JSON.parse(GH.safeGetStorage(STORAGE_LAST_ROUTE, '{}')) || {};
        } catch (_) {
          lastRoutesMap = {};
        }

        // 当前活动仓库 / 书籍状态
        var activeSource = Vue.computed(function () {
          return sources.value.find(function (s) { return s.id === activeSourceId.value; }) || sources.value[0];
        });

        var bookTitle = Vue.ref('Doc Hub');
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
        var ttsBarOpen = Vue.ref(false);
        var ttsPlaying = Vue.ref(false);
        var ttsLoading = Vue.ref(false);
        var ttsMode = Vue.ref('webspeech'); // 'repo-audio' | 'webspeech'
        var ttsRate = Vue.ref(1.0);
        var ttsAutoNext = Vue.ref(true);
        var ttsSegments = Vue.ref([]);
        var ttsSegIndex = Vue.ref(0);
        var ttsAudioTime = Vue.ref(0);
        var ttsAudioDuration = Vue.ref(0);
        var htmlAudioEl = null;
        var activeAudioObjUrl = '';
        var wakeLockSentinel = null;

        var hasRepoAudio = Vue.computed(function () {
          return Boolean(activeRepoContext.bookAudioMap && activeRepoContext.bookAudioMap[currentRoute.value]);
        });

        var ttsCurrentLine = Vue.computed(function () {
          if (ttsLoading.value) return '正在拉取离线音频并写入本地缓存…';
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
          return hit ? hit.text : bookTitle.value;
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
            notify('当前浏览器不支持 Web Speech 实时朗读，请先运行 generate-audio.cmd 生成 MP3', 'warn');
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

          var audioEntry = activeRepoContext.bookAudioMap ? activeRepoContext.bookAudioMap[currentRoute.value] : null;
          if (audioEntry && activeSource.value && !activeSource.value.isDemo) {
            ttsMode.value = 'repo-audio';
            ttsLoading.value = true;
            try {
              var bytes = await GH.fetchBlobAudioBytes(activeSource.value, globalToken.value, audioEntry.node.sha);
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
                  { title: formatChapterTitleForMedia(), book: bookTitle.value, modeLabel: '离线听书' },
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
            } catch (audioErr) {
              notify('拉取预合成音频失败，已自动降级为浏览器实时清洗朗读', 'warn');
            } finally {
              ttsLoading.value = false;
            }
          }

          // 轨道 2：浏览器内置技术文档清洗器 + Web Speech API
          ttsMode.value = 'webspeech';
          ttsSegments.value = TTS ? TTS.extractSpokenSegments(currentRawMd.value) : [];
          ttsSegIndex.value = 0;
          if (!ttsSegments.value.length) {
            notify('当前页没有可朗读的散文段落', 'warn');
            return;
          }
          if (TTS) {
            TTS.setupMediaSession(
              { title: formatChapterTitleForMedia(), book: bookTitle.value, modeLabel: '实时清洗朗读' },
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


        // 视图模式：'shelf' (书架门面首页) | 'book' (进入某本书的三栏阅读视图)
        var viewMode = Vue.ref('shelf');
        var switcherMenuOpen = Vue.ref(false);

        // 抽屉与弹窗状态
        var mobileDrawerOpen = Vue.ref(false);
        var shelfModalOpen = Vue.ref(false);
        var searchModalOpen = Vue.ref(false);
        var searchQuery = Vue.ref('');
        var showTokenPlain = Vue.ref(false);
        var pendingDeleteId = Vue.ref('');
        var scanningVault = Vue.ref(false);
        var importExportJson = Vue.ref('');
        var showImportBox = Vue.ref(false);

        // Toast 轻量通知（替代 alert）
        var toastText = Vue.ref('');
        var toastTone = Vue.ref('good');
        var toastTimer = null;
        function notify(msg, tone) {
          toastText.value = msg;
          toastTone.value = tone || 'good';
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(function () {
            toastText.value = '';
          }, 3200);
        }

        // 新增仓库表单
        var newRepoForm = Vue.reactive({
          group: '',
          name: '',
          owner: siblingAuth.owner || '',
          repo: '',
          branch: 'main',
          subpath: '',
          accent: 'cobalt',
          token: ''
        });

        // 按分类/仓库聚合书架列表
        var groupedSources = Vue.computed(function () {
          var map = {};
          var order = [];
          (sources.value || []).forEach(function (src) {
            var label = getSourceGroupLabel(src);
            if (!map[label]) {
              map[label] = { label: label, items: [] };
              order.push(label);
            }
            map[label].items.push(src);
          });
          return order.map(function (k) { return map[k]; });
        });

        var activeGroupLabel = Vue.computed(function () {
          return getSourceGroupLabel(activeSource.value);
        });

        // 当前活动仓库的 Git Tree 与动态 Vue 组件表
        var localDirHandles = {}; // localBookId -> FileSystemDirectoryHandle (会话内直接读盘)
        var activeRepoContext = {
          treeMap: {},      // fullPath -> blob node { path, sha }
          bookMdMap: {},    // normalized route ('/basics/01-...') -> blob node
          bookAudioMap: {}, // normalized route -> { node, mime }
          customComponents: {}
        };

        // 动态文章挂载实例管理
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

        // 浏览器 File System Access API 递归扫描本地目录
        async function walkDirHandle(dirHandle, curRel, out) {
          var ignore = { 'node_modules': 1, '.git': 1, '_archive': 1, 'cache': 1, 'dist': 1 };
          for await (var entry of dirHandle.values()) {
            if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
            var nextRel = curRel ? (curRel + '/' + entry.name) : entry.name;
            if (entry.kind === 'directory') {
              if (ignore[entry.name]) continue;
              await walkDirHandle(entry, nextRel, out);
            } else if (entry.kind === 'file') {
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

        async function pickLocalDirectory() {
          if (typeof window.showDirectoryPicker !== 'function') {
            notify('当前浏览器不支持选择本地目录（请使用 Chrome / Edge）', 'warn');
            return;
          }
          try {
            var dirHandle = await window.showDirectoryPicker({ mode: 'read' });
            var id = 'fs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
            localDirHandles[id] = dirHandle;
            var tree = [];
            await walkDirHandle(dirHandle, '', tree);
            var books = Parser.discoverSubBooksInTree(tree, 'local', dirHandle.name, 'local', '');
            if (!books.length) {
              books = [{ name: dirHandle.name, subpath: '', accent: 'emerald' }];
            }
            var firstId = '';
            books.forEach(function (b, idx) {
              var bid = id + '_' + idx;
              localDirHandles[bid] = dirHandle;
              idbPutHandle(bid, dirHandle);
              sources.value.push({
                id: bid,
                isDemo: false,
                isLocal: true,
                isFsHandle: true,
                group: '本地 · ' + dirHandle.name,
                name: b.name,
                owner: 'local',
                repo: dirHandle.name,
                branch: 'local',
                subpath: b.subpath,
                accent: b.accent
              });
              if (!firstId) firstId = bid;
            });
            persistSources();
            notify('已打开并记住本地目录：' + dirHandle.name + '（' + books.length + ' 本）');
            shelfModalOpen.value = false;
            if (firstId) switchSource(firstId);
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            notify(err && err.message ? err.message : '打开本地目录失败', 'warn');
          }
        }

        // 统一数据源读取（GitHub 私有仓 / 本地 serve-local.mjs / 浏览器选目录）
        async function fetchSourceTree(source) {
          if (source.isFsHandle) {
            var dh = localDirHandles[source.id];
            if (!dh) throw new Error('本地目录授权已失效，请在「设置 → + 本地目录」重新选择');
            var ok = await ensureDirReadPermission(dh);
            if (!ok) throw new Error('未授予本地目录读取权限，请点击重新打开并允许读取');
            var tree = [];
            await walkDirHandle(dh, '', tree);
            return tree;
          }
          if (source.isLocal) {
            var res = await fetch('/api/local/tree?root=' + encodeURIComponent(source.localRootId), { cache: 'no-store' });
            if (!res.ok) throw new Error('本地目录读取失败 (' + res.status + ')');
            var data = await res.json();
            return Array.isArray(data.tree) ? data.tree : [];
          }
          return GH.fetchRepoTree(source, globalToken.value);
        }

        async function fetchSourceText(source, node, bypassCache) {
          if (source.isFsHandle) {
            var dh = localDirHandles[source.id];
            if (!dh) throw new Error('本地目录授权已失效，请重新选择');
            var ok = await ensureDirReadPermission(dh);
            if (!ok) throw new Error('未授予本地目录读取权限');
            return await readHandleText(dh, node.path);
          }
          if (source.isLocal) {
            var res = await fetch('/api/local/file?root=' + encodeURIComponent(source.localRootId) + '&path=' + encodeURIComponent(node.path), { cache: 'no-store' });
            if (!res.ok) throw new Error('本地文件读取失败: ' + node.path);
            return await res.text();
          }
          return GH.fetchBlobText(source, globalToken.value, node.sha, Boolean(bypassCache));
        }

        // 启动时探测本地预览服务（仅 127.0.0.1 / localhost），把挂载的本地书并入当前书架（保留 localStorage Token 与历史阅读进度）
        async function discoverLocalMountedBooks() {
          if (location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') return;
          try {
            var res = await fetch('/api/local/roots', { cache: 'no-store' });
            if (!res.ok) return;
            var payload = await res.json();
            if (!payload || !Array.isArray(payload.roots) || !payload.roots.length) return;

            var added = 0;
            for (var r = 0; r < payload.roots.length; r++) {
              var rootInfo = payload.roots[r];
              var treeRes = await fetch('/api/local/tree?root=' + encodeURIComponent(rootInfo.id), { cache: 'no-store' });
              if (!treeRes.ok) continue;
              var treeData = await treeRes.json();
              var books = Parser.discoverSubBooksInTree(treeData.tree || [], 'local', rootInfo.label, 'local', '');
              books.forEach(function (b) {
                var stableId = 'local_' + rootInfo.id + '_' + (b.subpath || 'root').replace(/[^\w\-]/g, '_');
                var exists = sources.value.some(function (s) { return s.id === stableId; });
                if (!exists) {
                  sources.value.push({
                    id: stableId,
                    isDemo: false,
                    isLocal: true,
                    localRootId: rootInfo.id,
                    group: '本地 · ' + rootInfo.label,
                    name: b.name,
                    owner: 'local',
                    repo: rootInfo.label,
                    branch: 'local',
                    subpath: b.subpath,
                    accent: b.accent
                  });
                  added++;
                }
              });
            }
            if (added > 0) {
              notify('已自动挂载 ' + added + ' 本本地书籍（与线上同壳同样式）');
            }
          } catch (_) {}
        }

        // 构建 vue3-sfc-loader 异步组件表
        function registerRepoVueComponents(source, tree) {
          clearDynamicSfcStyles();
          var builtins = buildBuiltinComponents(navigateToRoute);
          var registry = Object.assign({}, builtins);

          if (!root['vue3-sfc-loader'] || source.isDemo) {
            return registry;
          }

          var loadModule = root['vue3-sfc-loader'].loadModule;
          var sub = Parser.normalizePath(source.subpath);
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
                    site: Vue.ref({ title: bookTitle.value, base: '/' }),
                    page: Vue.ref({ relativePath: currentRoute.value })
                  };
                },
                useRoute: function () {
                  return { path: currentRoute.value };
                },
                useRouter: function () {
                  return { go: function (to) { navigateToRoute(to); } };
                }
              }
            },
            getFile: async function (relUrl) {
              var cleanPath = Parser.normalizePath(relUrl);
              var node = activeRepoContext.treeMap[cleanPath];
              if (!node && !/\.(vue|ts|js|css|json)$/.test(cleanPath)) {
                var exts = ['.ts', '.js', '.vue'];
                for (var i = 0; i < exts.length; i++) {
                  if (activeRepoContext.treeMap[cleanPath + exts[i]]) {
                    cleanPath = cleanPath + exts[i];
                    node = activeRepoContext.treeMap[cleanPath];
                    break;
                  }
                }
              }
              if (!node) {
                throw new Error('未找到组件依赖文件: ' + cleanPath);
              }
              var content = await fetchSourceText(source, node, false);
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
                loader: function () {
                  return loadModule('/' + node.path, sfcOptions);
                },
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

        // 将编译后的 HTML 模板用子 Vue 实例挂载（支持正文内嵌动态 Vue 组件与 :prop 绑定）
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
            } catch (compileErr) {
              // 若极个别 Markdown 原生尖括号触发 Vue 模板语法冲突，平滑降级为静态 HTML 直出
              host.innerHTML = '<div class="vp-doc">' + templateHtml + '</div>';
            }
          });
        }

        // 展平章节列表，用于计算上一章 / 下一章以及站内搜索（递归支持任意级嵌套分组）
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

        // 相对链接解析（支持 './02-xxx.md', '../basics/01-xxx', '/rendering/01-xxx#sec'）
        function resolveInternalLink(rawHref) {
          if (!rawHref) return null;
          var parts = rawHref.split('#');
          var pathPart = parts[0];
          var hashPart = parts[1] || '';

          if (!pathPart) {
            return { route: currentRoute.value, hash: hashPart };
          }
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
          return {
            route: Parser.normalizeRouteLink(resolved),
            hash: hashPart
          };
        }

        // 加载并渲染单个章节页面
        async function loadChapter(routeLink, hashAnchor, bypassCache) {
          var normalized = Parser.normalizeRouteLink(routeLink);
          var source = activeSource.value;
          errorMessage.value = '';
          loadingPage.value = true;
          mobileDrawerOpen.value = false;

          try {
            var rawMd = '';
            if (source.isDemo) {
              var demoBook = Demo.getDemoBookById ? Demo.getDemoBookById(source.id) : Demo.DEMO_BOOK;
              var demoPages = demoBook.pages;
              rawMd = demoPages[normalized] || demoPages['/index'] || '# 页面不存在';
              if (!demoPages[normalized]) normalized = '/index';
            } else {
              var targetNode = activeRepoContext.bookMdMap[normalized];
              if (!targetNode && normalized === '/index' && activeRepoContext.bookMdMap['/README']) {
                targetNode = activeRepoContext.bookMdMap['/README'];
              }
              if (!targetNode) {
                var firstAvail = flatChapters.value[0];
                if (firstAvail && activeRepoContext.bookMdMap[firstAvail.link]) {
                  normalized = firstAvail.link;
                  targetNode = activeRepoContext.bookMdMap[normalized];
                }
              }
              if (!targetNode) {
                throw new Error('在该目录中未找到 Markdown 章节: ' + normalized + '.md');
              }
              rawMd = await fetchSourceText(source, targetNode, Boolean(bypassCache));
            }

            currentRawMd.value = rawMd;
            if (ttsBarOpen.value && ttsPlaying.value) stopAllTtsPlayback();
            currentRoute.value = normalized;
            lastRoutesMap[source.id] = normalized;
            GH.safeSetStorage(STORAGE_LAST_ROUTE, JSON.stringify(lastRoutesMap));

            var extracted = Parser.extractFrontmatter(rawMd);
            currentFrontmatter.value = extracted.frontmatter || {};

            var compiled = Parser.compileVitePressMarkdown(extracted.body);
            currentOutline.value = compiled.outline || [];
            activeHeadingSlug.value = currentOutline.value[0] ? currentOutline.value[0].slug : '';

            mountCompiledTemplate(compiled.templateHtml, activeRepoContext.customComponents);

            Vue.nextTick(function () {
              if (hashAnchor) {
                setTimeout(function () {
                  scrollToAnchor(hashAnchor);
                }, 60);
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

        // 加载整本仓库 / 子书目录树与 VitePress 配置
        async function loadActiveBook(forceRefresh) {
          var source = activeSource.value;
          if (!source) return;

          GH.safeSetStorage(STORAGE_ACTIVE, source.id);
          errorMessage.value = '';
          loadingBook.value = true;
          unmountArticleApp();

          try {
            if (source.isDemo) {
              var demoBook = Demo.getDemoBookById ? Demo.getDemoBookById(source.id) : Demo.DEMO_BOOK;
              bookTitle.value = demoBook.name;
              sidebarGroups.value = demoBook.sidebar;
              activeRepoContext.treeMap = {};
              activeRepoContext.bookMdMap = {};
              activeRepoContext.bookAudioMap = {};
              activeRepoContext.customComponents = buildBuiltinComponents(navigateToRoute);
              var savedDemoRoute = lastRoutesMap[source.id] || '/index';
              await loadChapter(savedDemoRoute, '', false);
              if (forceRefresh) notify('当前为公开样板书（无需拉取远端）；切换到私有仓后可实时同步最新提交');
              return;
            }

            var effToken = (source.token || globalToken.value || '').trim();
            if (!source.isLocal && !effToken) {
              bookTitle.value = source.name;
              sidebarGroups.value = [];
              currentOutline.value = [];
              throw new Error('尚未填入 GitHub Token。请点击右上角「书架设置」填入拥有私有仓 Contents 只读权限的 PAT（或先体验公开样板演示）。');
            }

            var tree = await fetchSourceTree(source);
            var treeMap = {};
            tree.forEach(function (n) {
              if (n.type === 'blob') treeMap[n.path] = n;
            });
            activeRepoContext.treeMap = treeMap;

            var sub = Parser.normalizePath(source.subpath);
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
            activeRepoContext.bookMdMap = bookMdMap;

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
              // 若同时存在 mp3 与 wav，优先取体积更小的 mp3
              if (!bookAudioMap[routeKey] || ext === 'mp3') {
                bookAudioMap[routeKey] = { node: n, mime: mime, ext: ext };
              }
            });
            activeRepoContext.bookAudioMap = bookAudioMap;

            // 查找 .vitepress/config.mts / .ts / .mjs / .js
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
              var cfgText = await fetchSourceText(source, configNode, Boolean(forceRefresh));
              var parsedCfg = Parser.parseVitePressConfig(cfgText, mdRelPaths);
              bookTitle.value = parsedCfg.title || source.name;
              sidebarGroups.value = parsedCfg.sidebar;
            } else {
              bookTitle.value = source.name;
              sidebarGroups.value = Parser.parseVitePressConfig('', mdRelPaths).sidebar;
            }

            activeRepoContext.customComponents = registerRepoVueComponents(source, tree);

            var preferredRoute = lastRoutesMap[source.id] ||
              (bookMdMap['/index'] ? '/index' : (flatChapters.value[0] ? flatChapters.value[0].link : '/index'));

            await loadChapter(preferredRoute, '', Boolean(forceRefresh));
            if (forceRefresh) notify('已同步远端最新目录树与章节内容');
          } catch (err) {
            errorMessage.value = err && err.message ? err.message : String(err);
          } finally {
            loadingBook.value = false;
          }
        }

        function openShelfView() {
          viewMode.value = 'shelf';
          switcherMenuOpen.value = false;
          mobileDrawerOpen.value = false;
          shelfModalOpen.value = false;
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        function switchSource(id) {
          if (!id) return;
          activeSourceId.value = id;
          viewMode.value = 'book';
          switcherMenuOpen.value = false;
          shelfModalOpen.value = false;
          loadActiveBook(false);
        }

        function syncCurrentBook() {
          shelfModalOpen.value = false;
          viewMode.value = 'book';
          loadActiveBook(true);
        }

        // Token 同源复用
        function saveGlobalToken() {
          GH.safeSetStorage(STORAGE_TOKEN, globalToken.value.trim());
          notify('GitHub Token 已保存至当前浏览器');
          if (activeSource.value && !activeSource.value.isDemo) {
            loadActiveBook(true);
          }
        }

        function reuseIdeaPoolToken() {
          var detected = GH.detectSiblingIdeaPoolAuth();
          if (!detected.token) {
            notify('当前域名下未检测到可复用的 Token', 'warn');
            return;
          }
          globalToken.value = detected.token;
          newRepoForm.owner = detected.owner || '';
          GH.safeSetStorage(STORAGE_TOKEN, detected.token);
          notify('已复用同源 GitHub Token');
          if (activeSource.value && !activeSource.value.isDemo) {
            loadActiveBook(true);
          }
        }

        // 添加单个仓库/子书
        function addRepoSource() {
          var owner = newRepoForm.owner.trim();
          var repo = newRepoForm.repo.trim();
          var branch = newRepoForm.branch.trim() || 'main';
          var subpath = Parser.normalizePath(newRepoForm.subpath);
          if (!owner || !repo) {
            notify('请填写 Owner 与 Repo', 'warn');
            return;
          }
          var displayName = newRepoForm.name.trim() || (subpath ? subpath.split('/').pop() : repo);
          var groupLabel = newRepoForm.group.trim() || (subpath && subpath.indexOf('/') !== -1 ? (repo + '/' + subpath.split('/')[0]) : repo);
          var id = 'src_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
          sources.value.push({
            id: id,
            isDemo: false,
            group: groupLabel,
            name: displayName,
            owner: owner,
            repo: repo,
            branch: branch,
            subpath: subpath,
            accent: newRepoForm.accent || 'emerald',
            token: newRepoForm.token.trim()
          });
          persistSources();
          newRepoForm.name = '';
          newRepoForm.subpath = '';
          notify('已添加到书架 [' + groupLabel + ']：' + displayName);
          switchSource(id);
        }

        // 一键自动扫描仓库下的全部子书
        async function autoScanRepoBooks() {
          var owner = newRepoForm.owner.trim();
          var repo = newRepoForm.repo.trim();
          var branch = newRepoForm.branch.trim() || 'main';
          var effToken = (newRepoForm.token || globalToken.value || '').trim();
          if (!owner || !repo) {
            notify('请先填写要扫描的 Owner 与仓库名', 'warn');
            return;
          }
          if (!effToken) {
            notify('扫描私有仓库前，请先在上方填入并保存 GitHub Token', 'warn');
            return;
          }
          scanningVault.value = true;
          try {
            var probeSource = { owner: owner, repo: repo, branch: branch, token: newRepoForm.token.trim() };
            var tree = await GH.fetchRepoTree(probeSource, globalToken.value);
            var discovered = Parser.discoverSubBooksInTree(tree, owner, repo, branch);
            if (!discovered.length) {
              notify('未在该仓库发现 .vitepress/config.*，已按整仓 Markdown 直接挂载', 'warn');
              addRepoSource();
              return;
            }
            var addedCount = 0;
            var firstAddedId = '';
            discovered.forEach(function (d) {
              var exists = sources.value.some(function (s) {
                return !s.isDemo &&
                  s.owner.toLowerCase() === d.owner.toLowerCase() &&
                  s.repo.toLowerCase() === d.repo.toLowerCase() &&
                  (s.branch || 'main') === d.branch &&
                  Parser.normalizePath(s.subpath) === Parser.normalizePath(d.subpath);
              });
              if (!exists) {
                d.name = d.name + ' (' + repo + ')';
                if (newRepoForm.token.trim()) d.token = newRepoForm.token.trim();
                sources.value.push(d);
                if (!firstAddedId) firstAddedId = d.id;
                addedCount++;
              }
            });
            persistSources();
            if (addedCount > 0) {
              notify('扫描完成！新挂载 ' + addedCount + ' 本子书到书架');
              switchSource(firstAddedId);
            } else {
              notify('扫描到 ' + discovered.length + ' 本子书，均已在你的书架中');
            }
          } catch (err) {
            notify(err && err.message ? err.message : '扫描失败', 'warn');
          } finally {
            scanningVault.value = false;
          }
        }

        function requestRemoveSource(id) {
          if (pendingDeleteId.value === id) {
            var idx = sources.value.findIndex(function (s) { return s.id === id; });
            if (idx !== -1) {
              var removed = sources.value.splice(idx, 1)[0];
              if (removed && removed.isFsHandle) {
                delete localDirHandles[removed.id];
                idbDeleteHandle(removed.id);
              }
              persistSources();
              notify('已从书架移除：' + removed.name);
              if (activeSourceId.value === id) {
                if (sources.value.length > 0) {
                  switchSource(sources.value[0].id);
                } else {
                  activeSourceId.value = '';
                  sidebarGroups.value = [];
                  errorMessage.value = '';
                  unmountArticleApp();
                }
              }
            }
            pendingDeleteId.value = '';
          } else {
            pendingDeleteId.value = id;
            setTimeout(function () {
              if (pendingDeleteId.value === id) pendingDeleteId.value = '';
            }, 3500);
          }
        }

        function exportShelfConfig() {
          var cleanList = sources.value.map(function (s) {
            var copy = Object.assign({}, s);
            delete copy.token;
            return copy;
          });
          importExportJson.value = JSON.stringify(cleanList, null, 2);
          showImportBox.value = true;
          copyTextWithFallback(importExportJson.value);
          notify('书架配置 JSON 已复制到剪贴板（不含密钥，可安全跨设备粘贴）');
        }

        function importShelfConfig() {
          try {
            var arr = JSON.parse(importExportJson.value);
            if (!Array.isArray(arr) || !arr.length) {
              notify('JSON 格式无效：需为非空书架数组', 'warn');
              return;
            }
            sources.value = arr;
            persistSources();
            showImportBox.value = false;
            notify('成功导入 ' + arr.length + ' 个书架源');
            switchSource(sources.value[0].id);
          } catch (_) {
            notify('JSON 解析失败，请检查粘贴内容', 'warn');
          }
        }

        function resetDefaultShelf() {
          sources.value = getDefaultShelf();
          persistSources();
          notify('已重置为默认样板书架');
          switchSource(sources.value[0].id);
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

        // 正文区委托事件：处理代码块复制 + 站内章节链接跳转
        function onArticleClick(e) {
          var copyBtn = e.target.closest ? e.target.closest('.dh-copy-btn') : null;
          if (copyBtn && copyBtn.dataset.copy) {
            var rawCode = decodeURIComponent(copyBtn.dataset.copy);
            copyTextWithFallback(rawCode);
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

        // 滚动阅读进度与右侧目录高亮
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
            shelfModalOpen.value = false;
            mobileDrawerOpen.value = false;
            switcherMenuOpen.value = false;
          }
        }

        function onGlobalClick(e) {
          if (!switcherMenuOpen.value) return;
          if (e.target && e.target.closest && !e.target.closest('.dh-switcher-wrap')) {
            switcherMenuOpen.value = false;
          }
        }

        Vue.onMounted(async function () {
          window.addEventListener('scroll', onWindowScroll, { passive: true });
          window.addEventListener('keydown', onGlobalKeydown);
          window.addEventListener('click', onGlobalClick);
          var savedHandles = await idbLoadAllHandles();
          Object.keys(savedHandles).forEach(function (k) {
            localDirHandles[k] = savedHandles[k];
          });
          await discoverLocalMountedBooks();
          if (activeSource.value) {
            loadActiveBook(false);
          } else {
            openShelfView();
          }
        });

        Vue.onUnmounted(function () {
          window.removeEventListener('scroll', onWindowScroll);
          window.removeEventListener('keydown', onGlobalKeydown);
          window.removeEventListener('click', onGlobalClick);
          stopAllTtsPlayback();
          revokeAudioUrl();
          unmountArticleApp();
        });

        return {
          isDark: isDark,
          toggleTheme: toggleTheme,
          globalToken: globalToken,
          hasSiblingToken: hasSiblingToken,
          sources: sources,
          groupedSources: groupedSources,
          activeGroupLabel: activeGroupLabel,
          activeSourceId: activeSourceId,
          activeSource: activeSource,
          bookTitle: bookTitle,
          sidebarGroups: sidebarGroups,
          currentRoute: currentRoute,
          currentFrontmatter: currentFrontmatter,
          currentOutline: currentOutline,
          activeHeadingSlug: activeHeadingSlug,
          loadingBook: loadingBook,
          loadingPage: loadingPage,
          errorMessage: errorMessage,
          scrollProgress: scrollProgress,
          viewMode: viewMode,
          switcherMenuOpen: switcherMenuOpen,
          openShelfView: openShelfView,
          mobileDrawerOpen: mobileDrawerOpen,
          shelfModalOpen: shelfModalOpen,
          searchModalOpen: searchModalOpen,
          searchQuery: searchQuery,
          filteredChapters: filteredChapters,
          prevNext: prevNext,
          showTokenPlain: showTokenPlain,
          pendingDeleteId: pendingDeleteId,
          scanningVault: scanningVault,
          importExportJson: importExportJson,
          showImportBox: showImportBox,
          toastText: toastText,
          toastTone: toastTone,
          newRepoForm: newRepoForm,
          switchSource: switchSource,
          syncCurrentBook: syncCurrentBook,
          loadActiveBook: loadActiveBook,
          loadChapter: loadChapter,
          navigateToRoute: navigateToRoute,
          scrollToAnchor: scrollToAnchor,
          saveGlobalToken: saveGlobalToken,
          reuseIdeaPoolToken: reuseIdeaPoolToken,
          addRepoSource: addRepoSource,
          pickLocalDirectory: pickLocalDirectory,
          autoScanRepoBooks: autoScanRepoBooks,
          requestRemoveSource: requestRemoveSource,
          exportShelfConfig: exportShelfConfig,
          importShelfConfig: importShelfConfig,
          resetDefaultShelf: resetDefaultShelf,
          onArticleClick: onArticleClick,
          ttsBarOpen: ttsBarOpen,
          ttsPlaying: ttsPlaying,
          ttsMode: ttsMode,
          ttsRate: ttsRate,
          ttsAutoNext: ttsAutoNext,
          hasRepoAudio: hasRepoAudio,
          ttsCurrentLine: ttsCurrentLine,
          toggleTtsBar: toggleTtsBar,
          toggleTtsPlay: toggleTtsPlay,
          ttsStep: ttsStep,
          cycleTtsRate: cycleTtsRate,
          toggleSidebarGroup: function (node) {
            if (node) node.collapsed = !node.collapsed;
          }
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
    document.addEventListener('DOMContentLoaded', startDocHub);
  } else {
    startDocHub();
  }
})(window);
