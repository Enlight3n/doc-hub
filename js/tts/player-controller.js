/* Doc Hub · js/tts/player-controller.js
 * L1 听书顶层指挥：自闭管理 Audio / WebSpeech 双轨、世代号防串音、切章重置闭环、
 * 拖标插竖线、分段进度条、页内左侧停靠与 Document PiP 系统级置顶悬浮窗。
 */
(function (root) {
  'use strict';

  var Cleaner = root.DocHubTtsCleaner;
  var Timeline = root.DocHubTtsTimeline;
  var Pip = root.DocHubTtsPip;
  var Store = root.DocHubStore;

  var DOCK_MODE_KEY = 'dh_tts_dock_mode_v1';

  function loadStoredDockMode() {
    try {
      var v = localStorage.getItem(DOCK_MODE_KEY);
      return v === 'left' ? 'left' : 'bottom';
    } catch (_) {
      return 'bottom';
    }
  }

  function saveStoredDockMode(mode) {
    try { localStorage.setItem(DOCK_MODE_KEY, mode); } catch (_) {}
  }

  function createTtsController(deps) {
    var Vue = root.Vue;

    // 响应式状态（唯一状态源）
    var ttsBarOpen = Vue.ref(false);
    var ttsMinimized = Vue.ref(false);
    var ttsDockMode = Vue.ref(loadStoredDockMode()); // 'bottom' | 'left'
    var ttsPipOpen = Vue.ref(false);
    var ttsLyricsOpen = Vue.ref(false);
    var ttsPipSupported = Boolean(Pip && Pip.isSupported());
    var ttsPlaying = Vue.ref(false);
    var ttsLoading = Vue.ref(false);
    var ttsMode = Vue.ref('webspeech');
    var ttsRate = Vue.ref(1.0);
    var ttsAutoNext = Vue.ref(true);
    var ttsShowCaption = Vue.ref(true);
    var ttsAutoFollow = Vue.ref(true);
    var ttsHasExactMeta = Vue.ref(false);
    var ttsSegments = Vue.ref([]);
    var ttsSegIndex = Vue.ref(0);
    var ttsAudioTime = Vue.ref(0);
    var ttsAudioDuration = Vue.ref(0);
    var ttsScanVisible = Vue.ref(false);
    var ttsScanY = Vue.ref(0);
    var ttsPinTop = Vue.ref(0);
    var ttsHighlightRects = Vue.ref([]);
    var ttsCaretRect = Vue.ref(null);
    var ttsDragging = Vue.ref(false);
    var ttsDragPreview = Vue.ref(null);
    var ttsCaptionText = Vue.ref('');
    var ttsActiveChapterTitle = Vue.ref('');
    var ttsTimelineVer = Vue.ref(0);
    var ttsProgHover = Vue.ref(null);

    // 内部私有运行时句柄
    var htmlAudioEl = null;
    var activeAudioObjUrl = '';
    var wakeLockSentinel = null;
    var activeAudioMeta = null;
    var activeTimeline = null;
    var activeHeadingBtnEl = null;
    var scanRafId = 0;
    var dragScrollRafId = 0;
    var dragPointerClientX = 0;
    var dragPointerClientY = 0;
    var dragPointerType = 'mouse';
    var dragTargetTime = 0;
    var dragHasHit = false;
    var dragLastHit = null;
    var lastWebBlockIdx = -1;
    var webSpeechGen = 0;
    var lastUserScrollTs = 0;
    var programmaticScrollUntil = 0;

    var ttsActiveCaptionIdx = Vue.ref(-1);
    var lastLyricsUserScrollTs = 0;

    var pipMgr = Pip ? Pip.createPipManager({
      onStateChange: function (opened) {
        ttsPipOpen.value = opened;
        if (!opened) ttsLyricsOpen.value = false;
      },
      onKeydown: handleKeydown
    }) : null;

    var ttsLyricsItems = Vue.computed(function () {
      void ttsTimelineVer.value;
      if (ttsMode.value === 'repo-audio' && activeTimeline && activeTimeline.cues && activeTimeline.cues.length) {
        return activeTimeline.cues.map(function (c, idx) {
          return {
            index: idx,
            start: c.start,
            timeLabel: Cleaner.formatTime(c.start),
            text: c.text,
            isHeading: Boolean(c.kind && c.kind.charAt(0) === 'h')
          };
        });
      }
      var segs = ttsSegments.value || [];
      return segs.map(function (txt, idx) {
        return {
          index: idx,
          start: -1,
          timeLabel: String(idx + 1),
          text: txt,
          isHeading: false
        };
      });
    });

    var ttsActiveLyricIndex = Vue.computed(function () {
      if (ttsMode.value === 'repo-audio') return ttsActiveCaptionIdx.value;
      return ttsSegIndex.value;
    });

    var ttsProgressPct = Vue.computed(function () {
      var dur = ttsAudioDuration.value;
      if (!dur || dur <= 0) return 0;
      return Math.min(100, Math.max(0, (ttsAudioTime.value / dur) * 100));
    });

    var ttsProgressSegments = Vue.computed(function () {
      void ttsTimelineVer.value;
      var dur = ttsAudioDuration.value || (activeTimeline && activeTimeline.duration) || 0;
      var cur = ttsAudioTime.value || 0;
      if (!dur || dur <= 0) return [];
      var chs = (activeTimeline && activeTimeline.chapters && activeTimeline.chapters.length)
        ? activeTimeline.chapters
        : [];
      var ranges = [];
      if (chs.length > 0) {
        if (chs[0].start > 1.2) ranges.push({ title: '导语', start: 0, end: chs[0].start });
        for (var i = 0; i < chs.length; i++) {
          var s = Math.max(0, chs[i].start);
          var e = Math.min(dur, i + 1 < chs.length ? chs[i + 1].start : dur);
          if (e > s + 0.05) ranges.push({ title: chs[i].title || ('第 ' + (i + 1) + ' 节'), start: s, end: e });
        }
      }
      if (!ranges.length) ranges.push({ title: deps.getChapterTitle(), start: 0, end: dur });
      return ranges.map(function (r) {
        var span = Math.max(0.2, r.end - r.start);
        var fill = cur <= r.start ? 0 : (cur >= r.end ? 100 : ((cur - r.start) / span) * 100);
        return {
          title: r.title,
          start: r.start,
          end: r.end,
          weight: Math.max(1, span),
          fillPct: Math.min(100, Math.max(0, fill)),
          isActive: cur >= r.start && cur < r.end
        };
      });
    });

    var ttsCurrentLine = Vue.computed(function () {
      if (ttsLoading.value) return '正在读取离线音频与时间轴…';
      if (ttsMode.value === 'repo-audio') {
        var dur = ttsAudioDuration.value;
        var chPrefix = ttsActiveChapterTitle.value ? (ttsActiveChapterTitle.value + ' · ') : '';
        return chPrefix + Cleaner.formatTime(ttsAudioTime.value) + ' / ' + (dur ? Cleaner.formatTime(dur) : '--:--');
      }
      var segs = ttsSegments.value;
      if (!segs.length) return '当前章节无可朗读正文';
      return '[' + (ttsSegIndex.value + 1) + '/' + segs.length + '] ' + segs[ttsSegIndex.value];
    });

    var ttsTimeCompact = Vue.computed(function () {
      if (ttsLoading.value) return '加载中…';
      if (ttsMode.value === 'repo-audio') {
        var dur = ttsAudioDuration.value;
        return Cleaner.formatTime(ttsAudioTime.value) + ' / ' + (dur ? Cleaner.formatTime(dur) : '--:--');
      }
      var segs = ttsSegments.value;
      return segs.length ? ((ttsSegIndex.value + 1) + ' / ' + segs.length) : '--';
    });

    /* ---------------- 辅助原语：WakeLock / 高亮 / 自动滚屏 ---------------- */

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

    function stopScanLoop() {
      if (scanRafId) { cancelAnimationFrame(scanRafId); scanRafId = 0; }
    }

    function stopDragAutoScroll() {
      if (dragScrollRafId) { cancelAnimationFrame(dragScrollRafId); dragScrollRafId = 0; }
    }

    function revokeAudioUrl() {
      if (activeAudioObjUrl) {
        try { URL.revokeObjectURL(activeAudioObjUrl); } catch (_) {}
        activeAudioObjUrl = '';
      }
      if (htmlAudioEl) {
        try { htmlAudioEl.removeAttribute('src'); htmlAudioEl.load(); } catch (_) {}
      }
    }

    function stopPlayback() {
      webSpeechGen++;
      ttsPlaying.value = false;
      stopScanLoop();
      if (htmlAudioEl) { try { htmlAudioEl.pause(); } catch (_) {} }
      if (root.speechSynthesis) { try { root.speechSynthesis.cancel(); } catch (_) {} }
      releaseWakeLock();
    }

    function clearVisualHighlights() {
      ttsHighlightRects.value = [];
      ttsCaretRect.value = null;
      lastWebBlockIdx = -1;
      if (activeHeadingBtnEl) {
        activeHeadingBtnEl.classList.remove('active');
        activeHeadingBtnEl = null;
      }
    }

    function syncHeadingPlayButton(headingText) {
      var host = document.getElementById('dh-article-mount');
      if (!host) return;
      var nextBtn = null;
      if (headingText) {
        var targetKey = Cleaner.normalizeAnchorText(headingText);
        var btns = host.querySelectorAll('.dh-heading-play-btn');
        for (var i = 0; i < btns.length; i++) {
          if (btns[i].dataset.ttsAnchor === targetKey) { nextBtn = btns[i]; break; }
        }
      }
      if (activeHeadingBtnEl !== nextBtn) {
        if (activeHeadingBtnEl) activeHeadingBtnEl.classList.remove('active');
        activeHeadingBtnEl = nextBtn;
        if (activeHeadingBtnEl) activeHeadingBtnEl.classList.add('active');
      }
    }

    function maybeAutoScrollToY(yInWrap) {
      if (!ttsAutoFollow.value || ttsDragging.value || (Date.now() - lastUserScrollTs <= 5000)) return;
      var wrap = document.getElementById('dh-article-wrap');
      if (!wrap) return;
      var vy = wrap.getBoundingClientRect().top + yInWrap;
      var bottomReserve = (ttsMinimized.value || ttsDockMode.value === 'left' || ttsPipOpen.value) ? 90 : 185;
      if (vy < 92 || vy > window.innerHeight - bottomReserve) {
        programmaticScrollUntil = Date.now() + 700;
        window.scrollTo({ top: Math.max(0, window.scrollY + vy - Math.round(window.innerHeight * 0.34)), behavior: 'smooth' });
      }
    }

    /* ---------------- 时间轴构建与双向同步 ---------------- */

    function rebuildTimeline(durationOverride) {
      var host = document.getElementById('dh-article-mount');
      var wrap = document.getElementById('dh-article-wrap');
      if (!host || !wrap) return;
      var dur = Number(durationOverride) || ttsAudioDuration.value || (activeAudioMeta && activeAudioMeta.duration) || 0;
      activeTimeline = Timeline.buildDomTimeline(host, wrap, activeAudioMeta, dur);
      ttsHasExactMeta.value = Boolean(activeTimeline && activeTimeline.hasExactMeta);
      ttsScanVisible.value = Boolean(activeTimeline && activeTimeline.blocks.length > 0);
      ttsTimelineVer.value += 1;
      if (activeTimeline && activeTimeline.blocks.length > 0 && ttsBarOpen.value && ttsMode.value === 'repo-audio') {
        syncAudioPosition(ttsAudioTime.value || 0, false);
      }
    }

    function refreshGeometry() {
      if (!activeTimeline) return;
      var wrap = document.getElementById('dh-article-wrap');
      if (!wrap) return;
      Timeline.measureTimelineGeometry(activeTimeline, wrap);
      if (ttsBarOpen.value && !ttsDragging.value) {
        if (ttsMode.value === 'repo-audio') {
          syncAudioPosition(ttsAudioTime.value || 0, false);
        } else if (lastWebBlockIdx >= 0 && activeTimeline.blocks[lastWebBlockIdx]) {
          ttsPinTop.value = Math.max(0, Math.round(activeTimeline.blocks[lastWebBlockIdx].top + 12));
        }
      }
    }

    function syncAudioPosition(timeSec, allowAutoScroll) {
      if (!activeTimeline || !activeTimeline.blocks.length) return;
      var pos = Timeline.resolveTimeToPosition(activeTimeline, timeSec);
      if (!pos) return;
      ttsScanY.value = Math.round(pos.y);
      ttsScanVisible.value = true;
      ttsHighlightRects.value = pos.highlightRects || [];
      if (ttsHighlightRects.value.length) {
        var firstHr = ttsHighlightRects.value[0];
        ttsPinTop.value = Math.max(0, Math.round(firstHr.top + firstHr.height * 0.5));
      } else {
        ttsPinTop.value = Math.max(0, Math.round(pos.y - 12));
      }

      if (pos.line && pos.line.text && !activeTimeline.hasExactMeta) {
        ttsCaptionText.value = pos.line.text;
      } else if (pos.cue && pos.cue.text) {
        ttsCaptionText.value = pos.cue.text;
      } else if (pos.block && pos.block.text) {
        ttsCaptionText.value = pos.block.text;
      }

      if (pos.cue && typeof pos.cue.index === 'number') {
        ttsActiveCaptionIdx.value = pos.cue.index;
      }
      var chTitle = (pos.chapter && pos.chapter.title) || (pos.cue && pos.cue.heading) || (pos.block && pos.block.heading) || '';
      ttsActiveChapterTitle.value = chTitle;
      syncHeadingPlayButton(chTitle);
      if (allowAutoScroll) maybeAutoScrollToY(pos.y);
      scrollActiveLyricIntoView();
    }

    function startAudioScanLoop() {
      stopScanLoop();
      function tick() {
        if (!ttsPlaying.value || ttsMode.value !== 'repo-audio' || !htmlAudioEl) {
          scanRafId = 0;
          return;
        }
        if (!ttsDragging.value) {
          var t = htmlAudioEl.currentTime || 0;
          ttsAudioTime.value = t;
          syncAudioPosition(t, true);
        }
        scanRafId = requestAnimationFrame(tick);
      }
      scanRafId = requestAnimationFrame(tick);
    }

    /* ---------------- Web Speech 实时朗读（世代号防串音 + 文本精确锚定） ---------------- */

    function findWebSegmentIndexForBlock(blk, blkIdx) {
      var segs = ttsSegments.value;
      if (!segs.length) return 0;
      if (blk) {
        var normBlk = Cleaner.normalizeAnchorText(blk.text || '');
        var keyLong = normBlk.slice(0, 16);
        var keyShort = normBlk.slice(0, 8);
        var bestIdx = -1;
        var bestScore = 0;
        for (var s = 0; s < segs.length; s++) {
          var normSeg = Cleaner.normalizeAnchorText(segs[s]);
          if (!normSeg) continue;
          if (normSeg === normBlk || normSeg === normBlk + '。') return s;
          if (keyLong.length >= 4 && normSeg.indexOf(keyLong) !== -1) {
            var sc = normSeg.indexOf(keyLong) === 0 ? 95 : 85;
            if (sc > bestScore) { bestScore = sc; bestIdx = s; }
          } else if (keyShort.length >= 4 && normSeg.indexOf(keyShort) !== -1) {
            var sc2 = normSeg.indexOf(keyShort) === 0 ? 75 : 65;
            if (sc2 > bestScore) { bestScore = sc2; bestIdx = s; }
          }
        }
        if (bestIdx >= 0) return bestIdx;
      }
      var total = activeTimeline && activeTimeline.blocks.length ? activeTimeline.blocks.length : 1;
      return Math.max(0, Math.min(segs.length - 1, Math.floor((blkIdx / total) * segs.length)));
    }

    function syncWebSpeechHighlight(segIdx, allowAutoScroll) {
      if (!activeTimeline || !activeTimeline.blocks.length) return;
      var segs = ttsSegments.value;
      if (!segs.length) return;
      var curText = segs[segIdx] || '';
      ttsCaptionText.value = curText;
      var key = Cleaner.normalizeAnchorText(curText).slice(0, 14);
      var blocks = activeTimeline.blocks;
      var hitIdx = -1;

      if (key.length >= 4) {
        var winStart = lastWebBlockIdx >= 0 ? Math.max(0, lastWebBlockIdx - 1) : 0;
        var winEnd = lastWebBlockIdx >= 0 ? Math.min(blocks.length, lastWebBlockIdx + 12) : blocks.length;
        for (var i = winStart; i < winEnd; i++) {
          if (Cleaner.normalizeAnchorText(blocks[i].text).indexOf(key) !== -1) { hitIdx = i; break; }
        }
        if (hitIdx === -1 && winStart > 0) {
          for (var j = 0; j < blocks.length; j++) {
            if (Cleaner.normalizeAnchorText(blocks[j].text).indexOf(key) !== -1) { hitIdx = j; break; }
          }
        }
      }
      if (hitIdx === -1) {
        hitIdx = lastWebBlockIdx >= 0
          ? Math.min(blocks.length - 1, lastWebBlockIdx)
          : Math.min(blocks.length - 1, Math.floor((segIdx / Math.max(1, segs.length)) * blocks.length));
      }
      lastWebBlockIdx = hitIdx;
      var blk = blocks[hitIdx];
      if (!blk) return;

      var blkLine = null;
      if (activeTimeline.lines && activeTimeline.lines.length) {
        for (var li = 0; li < activeTimeline.lines.length; li++) {
          if (activeTimeline.lines[li].blockIdx === hitIdx) { blkLine = activeTimeline.lines[li]; break; }
        }
      }
      if (blkLine) {
        ttsScanY.value = Math.round(blkLine.bottom + 1);
        ttsPinTop.value = Math.max(0, Math.round((blkLine.top + blkLine.bottom) * 0.5));
        ttsHighlightRects.value = [{
          fullRow: true,
          top: Math.max(0, Math.round(blkLine.top - 2)),
          height: Math.max(20, Math.round(blkLine.bottom - blkLine.top + 4)),
          isHeading: Boolean(blkLine.isHeading)
        }];
      } else {
        ttsScanY.value = Math.round(blk.bottom + 1);
        ttsPinTop.value = Math.max(0, Math.round(blk.top + 12));
        ttsHighlightRects.value = [{
          fullRow: true,
          top: Math.round(blk.top),
          height: Math.max(20, Math.round(blk.bottom - blk.top)),
          isHeading: blk.level > 0
        }];
      }
      ttsScanVisible.value = true;
      ttsActiveChapterTitle.value = blk.heading || '';
      syncHeadingPlayButton(blk.heading);
      if (allowAutoScroll) maybeAutoScrollToY(ttsScanY.value);
      scrollActiveLyricIntoView();
    }

    function onChapterFinished() {
      ttsPlaying.value = false;
      stopScanLoop();
      releaseWakeLock();
      if (ttsAutoNext.value && deps.onAutoNextChapter) {
        deps.onAutoNextChapter();
      }
    }

    function speakWebSegment(index) {
      if (!root.speechSynthesis) {
        deps.notify('当前浏览器不支持 Web Speech 实时朗读', 'warn');
        return;
      }
      var segs = ttsSegments.value;
      if (!segs.length) return;
      var clamped = Math.max(0, Math.min(segs.length - 1, index));
      ttsSegIndex.value = clamped;
      var gen = ++webSpeechGen;
      try { root.speechSynthesis.cancel(); } catch (_) {}

      var utter = new SpeechSynthesisUtterance(segs[clamped]);
      utter.lang = 'zh-CN';
      utter.rate = ttsRate.value;
      var bestVoice = Cleaner.pickBestChineseVoice();
      if (bestVoice) utter.voice = bestVoice;

      utter.onend = function () {
        if (gen !== webSpeechGen || !ttsPlaying.value) return;
        if (ttsSegIndex.value + 1 < ttsSegments.value.length) {
          speakWebSegment(ttsSegIndex.value + 1);
        } else {
          onChapterFinished();
        }
      };
      utter.onerror = function () {};
      ttsPlaying.value = true;
      syncWebSpeechHighlight(clamped, true);
      acquireWakeLock();
      root.speechSynthesis.speak(utter);
    }

    function speakWebFromCaretHit(hit) {
      if (!hit || !hit.afterFullText) return;
      if (!root.speechSynthesis) {
        deps.notify('当前浏览器不支持 Web Speech 实时朗读', 'warn');
        return;
      }
      var segs = ttsSegments.value;
      if (!segs.length) {
        ttsSegments.value = Cleaner.extractSpokenSegments(deps.getRawMd());
        segs = ttsSegments.value;
      }
      var baseIdx = findWebSegmentIndexForBlock(hit.block, hit.domIdx);
      var nextSegIdx = Math.min(segs.length, baseIdx + 1);
      // 同步当前段下标，避免暂停再播或切下一句时倒退回旧段
      ttsSegIndex.value = Math.max(0, Math.min(segs.length - 1, baseIdx));
      lastWebBlockIdx = hit.domIdx;

      var gen = ++webSpeechGen;
      try { root.speechSynthesis.cancel(); } catch (_) {}
      ttsCaptionText.value = hit.afterFullText;
      ttsActiveChapterTitle.value = hit.heading || '';
      if (hit.caretRect) {
        ttsScanY.value = hit.caretRect.top + hit.caretRect.height;
        ttsPinTop.value = Math.max(0, Math.round(hit.caretRect.top + hit.caretRect.height * 0.5));
        ttsHighlightRects.value = [{
          fullRow: true,
          top: hit.caretRect.top,
          height: hit.caretRect.height,
          isHeading: Boolean(hit.block && hit.block.level > 0)
        }];
        ttsScanVisible.value = true;
      }

      var utter = new SpeechSynthesisUtterance(hit.afterFullText);
      utter.lang = 'zh-CN';
      utter.rate = ttsRate.value;
      var bestVoice = Cleaner.pickBestChineseVoice();
      if (bestVoice) utter.voice = bestVoice;

      utter.onend = function () {
        if (gen !== webSpeechGen || !ttsPlaying.value) return;
        if (nextSegIdx < ttsSegments.value.length) {
          speakWebSegment(nextSegIdx);
        } else {
          onChapterFinished();
        }
      };
      utter.onerror = function () {};
      ttsPlaying.value = true;
      acquireWakeLock();
      root.speechSynthesis.speak(utter);
    }

    /* ---------------- 章节启动 / 切章确定性重置 ---------------- */

    async function loadMetaForRoute(metaNode) {
      activeAudioMeta = null;
      ttsHasExactMeta.value = false;
      var ws = deps.getWorkspace();
      if (!metaNode || !ws) return null;
      try {
        var raw = await Store.fetchWorkspaceFileText(ws, metaNode, deps.getGlobalToken(), deps.getFsHandle(), false);
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.cues)) {
          activeAudioMeta = parsed;
          ttsHasExactMeta.value = true;
          return parsed;
        }
      } catch (_) {}
      return null;
    }

    function resetForChapter() {
      stopPlayback();
      revokeAudioUrl();
      clearVisualHighlights();
      activeTimeline = null;
      activeAudioMeta = null;
      ttsHasExactMeta.value = false;
      ttsSegments.value = [];
      ttsSegIndex.value = 0;
      ttsAudioTime.value = 0;
      ttsAudioDuration.value = 0;
      ttsScanVisible.value = false;
      ttsCaptionText.value = '';
      ttsActiveChapterTitle.value = '';
      ttsActiveCaptionIdx.value = -1;
    }

    async function startForChapter(opts) {
      var o = opts || {};
      stopPlayback();
      revokeAudioUrl();
      clearVisualHighlights();
      ttsBarOpen.value = true;
      ttsAudioTime.value = 0;
      ttsAudioDuration.value = 0;
      ttsCaptionText.value = '';
      ttsActiveChapterTitle.value = '';

      var audioEntry = deps.getAudioEntry();
      var ws = deps.getWorkspace();
      if (audioEntry && ws) {
        ttsMode.value = 'repo-audio';
        ttsLoading.value = true;
        try {
          var results = await Promise.all([
            Store.fetchWorkspaceAudioBytes(ws, audioEntry.node, deps.getGlobalToken(), deps.getFsHandle()),
            loadMetaForRoute(deps.getAudioMetaNode())
          ]);
          var blob = new Blob([results[0]], { type: audioEntry.mime });
          activeAudioObjUrl = URL.createObjectURL(blob);
          if (!htmlAudioEl) {
            htmlAudioEl = new Audio();
            htmlAudioEl.addEventListener('loadedmetadata', function () {
              ttsAudioDuration.value = htmlAudioEl.duration || 0;
              rebuildTimeline(ttsAudioDuration.value);
            });
            htmlAudioEl.addEventListener('timeupdate', function () {
              if (!ttsDragging.value) {
                ttsAudioTime.value = htmlAudioEl.currentTime || 0;
                if (!ttsAudioDuration.value && htmlAudioEl.duration) ttsAudioDuration.value = htmlAudioEl.duration;
              }
            });
            htmlAudioEl.addEventListener('ended', onChapterFinished);
          }
          htmlAudioEl.src = activeAudioObjUrl;
          htmlAudioEl.playbackRate = ttsRate.value;

          await new Promise(function (resolve) {
            if (htmlAudioEl.readyState >= 1 && htmlAudioEl.duration) { resolve(); return; }
            var done = function () {
              htmlAudioEl.removeEventListener('loadedmetadata', done);
              htmlAudioEl.removeEventListener('error', done);
              resolve();
            };
            htmlAudioEl.addEventListener('loadedmetadata', done);
            htmlAudioEl.addEventListener('error', done);
            setTimeout(done, 2500);
          });

          ttsAudioDuration.value = htmlAudioEl.duration || (activeAudioMeta && activeAudioMeta.duration) || 0;
          rebuildTimeline(ttsAudioDuration.value);

          var seekSec = (typeof o.seekSec === 'number' && !isNaN(o.seekSec)) ? o.seekSec : 0;
          if (o.caretHit && typeof o.caretHit.time === 'number') {
            seekSec = o.caretHit.time;
          } else if (o.targetEl && activeTimeline && activeTimeline.blocks.length) {
            for (var bi = 0; bi < activeTimeline.blocks.length; bi++) {
              if (activeTimeline.blocks[bi].el === o.targetEl || activeTimeline.blocks[bi].el.contains(o.targetEl)) {
                seekSec = activeTimeline.blocks[bi].start;
                break;
              }
            }
          }
          if (seekSec > 0 && ttsAudioDuration.value > 0) {
            htmlAudioEl.currentTime = Math.min(ttsAudioDuration.value, seekSec);
            ttsAudioTime.value = htmlAudioEl.currentTime;
          }

          await htmlAudioEl.play();
          ttsPlaying.value = true;
          syncAudioPosition(htmlAudioEl.currentTime || 0, false);
          startAudioScanLoop();
          Cleaner.setupMediaSession(
            { title: deps.getChapterTitle(), book: deps.getBookName(), modeLabel: '离线听书' },
            {
              onPlay: function () { htmlAudioEl.play(); ttsPlaying.value = true; startAudioScanLoop(); },
              onPause: function () { htmlAudioEl.pause(); ttsPlaying.value = false; stopScanLoop(); },
              onPrev: function () { step(-1); },
              onNext: function () { step(1); },
              onSeekBack: function () { seekToTime((htmlAudioEl.currentTime || 0) - 15, false); },
              onSeekFwd: function () { seekToTime((htmlAudioEl.currentTime || 0) + 15, false); }
            }
          );
          return;
        } catch (_) {
          deps.notify('拉取预合成音频失败，已自动降级为浏览器实时清洗朗读', 'warn');
        } finally {
          ttsLoading.value = false;
        }
      }

      ttsMode.value = 'webspeech';
      activeAudioMeta = null;
      ttsHasExactMeta.value = false;
      ttsSegments.value = Cleaner.extractSpokenSegments(deps.getRawMd());
      rebuildTimeline(ttsSegments.value.length * 5);
      ttsSegIndex.value = 0;
      if (!ttsSegments.value.length) {
        deps.notify('当前页没有可朗读的散文段落', 'warn');
        return;
      }

      Cleaner.setupMediaSession(
        { title: deps.getChapterTitle(), book: deps.getBookName(), modeLabel: '实时清洗朗读' },
        {
          onPlay: function () { togglePlay(); },
          onPause: function () { togglePlay(); },
          onPrev: function () { step(-1); },
          onNext: function () { step(1); }
        }
      );

      if (o.caretHit && o.caretHit.afterFullText) {
        speakWebFromCaretHit(o.caretHit);
        return;
      }
      if (o.targetEl && activeTimeline && activeTimeline.blocks.length) {
        for (var wi = 0; wi < activeTimeline.blocks.length; wi++) {
          if (activeTimeline.blocks[wi].el === o.targetEl || activeTimeline.blocks[wi].el.contains(o.targetEl)) {
            lastWebBlockIdx = wi;
            ttsSegIndex.value = findWebSegmentIndexForBlock(activeTimeline.blocks[wi], wi);
            break;
          }
        }
      }
      speakWebSegment(ttsSegIndex.value);
    }

    async function seekToTime(targetSec, ensurePlay) {
      var clamped = Math.max(0, Number(targetSec) || 0);
      if (!ttsBarOpen.value) {
        await startForChapter({ seekSec: clamped });
        return;
      }
      if (ttsMode.value === 'repo-audio' && htmlAudioEl && htmlAudioEl.src) {
        var dur = htmlAudioEl.duration || ttsAudioDuration.value || 999999;
        clamped = Math.min(dur, clamped);
        htmlAudioEl.currentTime = clamped;
        ttsAudioTime.value = clamped;
        syncAudioPosition(clamped, false);
        if (ensurePlay && !ttsPlaying.value) {
          try {
            await htmlAudioEl.play();
            ttsPlaying.value = true;
            startAudioScanLoop();
          } catch (_) {}
        }
        return;
      }
      if (ttsSegments.value.length > 0 && activeTimeline && activeTimeline.duration > 0) {
        var idx = Math.floor((clamped / activeTimeline.duration) * ttsSegments.value.length);
        speakWebSegment(Math.max(0, Math.min(ttsSegments.value.length - 1, idx)));
      }
    }

    async function playFromDomElement(el) {
      if (!el) return;
      if (!activeTimeline || !activeTimeline.blocks.length) rebuildTimeline();
      if (!ttsBarOpen.value) {
        await startForChapter({ targetEl: el });
        return;
      }
      if (activeTimeline && activeTimeline.blocks.length) {
        refreshGeometry();
        for (var i = 0; i < activeTimeline.blocks.length; i++) {
          if (activeTimeline.blocks[i].el === el || activeTimeline.blocks[i].el.contains(el)) {
            if (ttsMode.value === 'repo-audio') {
              await seekToTime(activeTimeline.blocks[i].start, true);
            } else {
              lastWebBlockIdx = i;
              speakWebSegment(findWebSegmentIndexForBlock(activeTimeline.blocks[i], i));
            }
            return;
          }
        }
      }
    }

    async function playFromClientPoint(clientX, clientY, fallbackEl) {
      var wrap = document.getElementById('dh-article-wrap');
      if (!activeTimeline || !activeTimeline.blocks.length) rebuildTimeline();
      if (wrap && activeTimeline) {
        refreshGeometry();
        var hit = Timeline.resolveClientPointToCaret(activeTimeline, wrap, clientX, clientY);
        if (hit) {
          if (!ttsBarOpen.value) {
            await startForChapter({ caretHit: hit });
            return;
          }
          if (ttsMode.value === 'webspeech' && hit.afterFullText) {
            speakWebFromCaretHit(hit);
          } else {
            await seekToTime(hit.time, true);
          }
          return;
        }
      }
      if (fallbackEl) await playFromDomElement(fallbackEl);
    }

    /* ---------------- 交互动作：播控、停靠、PiP、拖标插竖线与进度条 ---------------- */

    function toggleBar() {
      if (ttsBarOpen.value) {
        if (pipMgr) pipMgr.close();
        stopPlayback();
        revokeAudioUrl();
        clearVisualHighlights();
        ttsScanVisible.value = false;
        ttsBarOpen.value = false;
      } else {
        startForChapter();
      }
    }

    function togglePlay() {
      if (!ttsBarOpen.value) {
        startForChapter();
        return;
      }
      // 若切章后当前尚未加载本章音频/文本，直接重新按本章启动
      if (ttsMode.value === 'repo-audio' && (!htmlAudioEl || !htmlAudioEl.src)) {
        startForChapter();
        return;
      }
      if (ttsMode.value === 'webspeech' && !ttsSegments.value.length) {
        startForChapter();
        return;
      }
      if (ttsMode.value === 'repo-audio' && htmlAudioEl && htmlAudioEl.src) {
        if (ttsPlaying.value) {
          htmlAudioEl.pause();
          ttsPlaying.value = false;
          stopScanLoop();
        } else {
          htmlAudioEl.play();
          ttsPlaying.value = true;
          startAudioScanLoop();
        }
        return;
      }
      if (ttsPlaying.value) {
        stopPlayback();
      } else {
        speakWebSegment(ttsSegIndex.value);
      }
    }

    function isEditableTarget(el) {
      if (!el) return false;
      var tag = el.tagName ? el.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return Boolean(el.isContentEditable);
    }

    function handleKeydown(e) {
      if (!e || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (!ttsBarOpen.value && !ttsPlaying.value) return false;
      if (isEditableTarget(e.target)) return false;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) togglePlay();
        return true;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
        return true;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
        return true;
      }
      return false;
    }

    function step(delta) {
      if (ttsMode.value === 'repo-audio' && htmlAudioEl && htmlAudioEl.src) {
        seekToTime((htmlAudioEl.currentTime || 0) + delta * 15, false);
        return;
      }
      var nextIdx = ttsSegIndex.value + delta;
      if (nextIdx >= 0 && nextIdx < ttsSegments.value.length) {
        speakWebSegment(nextIdx);
      }
    }

    function cycleRate() {
      var rates = [1.0, 1.25, 1.5, 1.75];
      var curIdx = rates.indexOf(ttsRate.value);
      ttsRate.value = rates[(curIdx + 1) % rates.length];
      if (ttsMode.value === 'repo-audio' && htmlAudioEl) {
        htmlAudioEl.playbackRate = ttsRate.value;
      } else if (ttsPlaying.value) {
        speakWebSegment(ttsSegIndex.value);
      }
    }

    function toggleDockMode() {
      if (ttsPipOpen.value && pipMgr) pipMgr.close();
      ttsMinimized.value = false;
      ttsDockMode.value = ttsDockMode.value === 'left' ? 'bottom' : 'left';
      saveStoredDockMode(ttsDockMode.value);
    }

    function scrollActiveLyricIntoView(force) {
      if (!ttsLyricsOpen.value) return;
      if (!force && (Date.now() - lastLyricsUserScrollTs < 3500)) return;
      Vue.nextTick(function () {
        var doc = (pipMgr && pipMgr.getDocument) ? pipMgr.getDocument() : document;
        var listEl = doc && doc.getElementById('dh-tts-lyrics-list');
        if (!listEl) return;
        var activeEl = listEl.querySelector('.dh-tts-lyric-row.active');
        if (activeEl) {
          var targetTop = activeEl.offsetTop - Math.round(listEl.clientHeight * 0.42);
          listEl.scrollTo({ top: Math.max(0, targetTop), behavior: force ? 'auto' : 'smooth' });
        }
      });
    }

    function onLyricsListScroll() {
      lastLyricsUserScrollTs = Date.now();
    }

    function toggleLyricsDrawer() {
      ttsLyricsOpen.value = !ttsLyricsOpen.value;
      if (pipMgr && pipMgr.isOpen()) {
        pipMgr.setExpanded(ttsLyricsOpen.value);
      }
      if (ttsLyricsOpen.value) {
        scrollActiveLyricIntoView(true);
      }
    }

    function jumpToLyricItem(item) {
      if (!item) return;
      if (ttsMode.value === 'repo-audio' && typeof item.start === 'number' && item.start >= 0) {
        seekToTime(item.start, true);
      } else {
        speakWebSegment(item.index);
      }
    }

    async function togglePipWindow() {
      if (!pipMgr || !ttsPipSupported) {
        deps.notify('当前浏览器不支持系统级置顶浮窗（需桌面端 Chrome/Edge 116+），已为你切换页内左侧停靠', 'warn');
        toggleDockMode();
        return;
      }
      if (pipMgr.isOpen()) {
        pipMgr.close();
        return;
      }
      if (ttsMinimized.value) {
        ttsMinimized.value = false;
        await Vue.nextTick();
      }
      var barEl = document.getElementById('dh-tts-bar-host');
      if (!barEl) return;
      try {
        await pipMgr.open(barEl, deps.getIsDark(), deps.getAccent());
        if (ttsLyricsOpen.value) {
          pipMgr.setExpanded(true);
          scrollActiveLyricIntoView(true);
        }
      } catch (_) {
        deps.notify('无法弹出置顶悬浮窗，请检查浏览器弹窗权限', 'warn');
      }
    }

    function syncPipTheme() {
      if (pipMgr && pipMgr.isOpen()) {
        pipMgr.syncTheme(deps.getIsDark(), deps.getAccent());
      }
    }

    function scrollToActive() {
      var wrap = document.getElementById('dh-article-wrap');
      if (!wrap || !ttsScanVisible.value) return;
      var vy = wrap.getBoundingClientRect().top + ttsScanY.value;
      programmaticScrollUntil = Date.now() + 700;
      window.scrollTo({ top: Math.max(0, window.scrollY + vy - Math.round(window.innerHeight * 0.32)), behavior: 'smooth' });
    }

    function getTopbarHeight() {
      var tb = document.querySelector('.dh-topbar');
      return tb ? Math.round(tb.getBoundingClientRect().height) : 56;
    }

    function updateCaretDrag(clientX, clientY, pointerType) {
      var wrap = document.getElementById('dh-article-wrap');
      if (!wrap || !activeTimeline) return;
      var topbarH = getTopbarHeight();
      var touchOffset = pointerType === 'touch' ? 36 : 0;
      var sampleY = Math.max(topbarH + 6, Math.min(window.innerHeight - 16, clientY - touchOffset));
      var wrapRect = wrap.getBoundingClientRect();
      var sampleX = Math.max(wrapRect.left + 4, Math.min(wrapRect.right - 4, clientX));

      var hit = Timeline.resolveClientPointToCaret(activeTimeline, wrap, sampleX, sampleY);
      if (!hit) return;
      dragHasHit = true;
      dragLastHit = hit;
      dragTargetTime = hit.time;
      ttsCaretRect.value = hit.caretRect || null;
      ttsDragPreview.value = {
        heading: hit.heading,
        text: hit.text,
        timeLabel: Cleaner.formatTime(hit.time),
        overSkipped: hit.overSkipped
      };
    }

    function onCaretPinDown(e) {
      if (!activeTimeline || !activeTimeline.blocks.length) rebuildTimeline();
      if (!activeTimeline || !activeTimeline.blocks.length) return;
      refreshGeometry();

      var captureEl = e.currentTarget;
      var pointerId = e.pointerId;
      if (captureEl && captureEl.setPointerCapture && pointerId !== undefined) {
        try { captureEl.setPointerCapture(pointerId); } catch (_) {}
      }

      ttsDragging.value = true;
      dragHasHit = false;
      dragLastHit = null;
      dragPointerClientX = e.clientX;
      dragPointerClientY = e.clientY;
      dragPointerType = e.pointerType || 'mouse';
      updateCaretDrag(e.clientX, e.clientY, dragPointerType);

      function autoScrollTick() {
        if (!ttsDragging.value) { dragScrollRafId = 0; return; }
        var topEdge = getTopbarHeight() + 42;
        var bottomEdge = window.innerHeight - (ttsMinimized.value ? 72 : 120);
        var dy = 0;
        if (dragPointerClientY < topEdge) dy = -Math.max(4, Math.round((topEdge - dragPointerClientY) * 0.28));
        else if (dragPointerClientY > bottomEdge) dy = Math.max(4, Math.round((dragPointerClientY - bottomEdge) * 0.28));
        if (dy !== 0) {
          programmaticScrollUntil = Date.now() + 200;
          window.scrollBy(0, dy);
          updateCaretDrag(dragPointerClientX, dragPointerClientY, dragPointerType);
        }
        dragScrollRafId = requestAnimationFrame(autoScrollTick);
      }
      stopDragAutoScroll();
      dragScrollRafId = requestAnimationFrame(autoScrollTick);

      function onMove(ev) {
        dragPointerClientX = ev.clientX;
        dragPointerClientY = ev.clientY;
        updateCaretDrag(ev.clientX, ev.clientY, dragPointerType);
      }
      function onUp() {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (captureEl && captureEl.releasePointerCapture && pointerId !== undefined) {
          try { captureEl.releasePointerCapture(pointerId); } catch (_) {}
        }
        stopDragAutoScroll();
        ttsDragging.value = false;
        ttsCaretRect.value = null;
        ttsDragPreview.value = null;
        var finalHit = dragLastHit;
        dragLastHit = null;
        if (dragHasHit) {
          if (ttsMode.value === 'webspeech' && finalHit && finalHit.afterFullText) {
            speakWebFromCaretHit(finalHit);
          } else {
            seekToTime(dragTargetTime, true);
          }
        }
      }
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }

    function computeProgressInfo(e, trackEl) {
      var rect = trackEl.getBoundingClientRect();
      if (!rect.width) return null;
      var pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      var dur = ttsAudioDuration.value || 0;
      var t = pct * dur;
      var segs = ttsProgressSegments.value;
      var segIdx = -1;
      var title = '';
      for (var i = 0; i < segs.length; i++) {
        if (t >= segs[i].start && (t <= segs[i].end || i === segs.length - 1)) {
          segIdx = i;
          title = segs[i].title;
          break;
        }
      }
      return {
        pct: pct,
        leftPct: Math.min(92, Math.max(8, pct * 100)),
        time: t,
        timeLabel: Cleaner.formatTime(t),
        segIdx: segIdx,
        title: title
      };
    }

    function onProgressPointerMove(e) {
      var info = computeProgressInfo(e, e.currentTarget);
      if (info) ttsProgHover.value = info;
    }

    function onProgressPointerLeave() {
      ttsProgHover.value = null;
    }

    function onProgressPointerDown(e) {
      var el = e.currentTarget;
      var info = computeProgressInfo(e, el);
      if (!info) return;
      ttsProgHover.value = info;
      seekToTime(info.time, true);

      function onMove(ev) {
        var cur = computeProgressInfo(ev, el);
        if (!cur) return;
        ttsProgHover.value = cur;
        seekToTime(cur.time, false);
      }
      function onUp() {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        ttsProgHover.value = null;
      }
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }

    function markUserScroll() {
      if (Date.now() > programmaticScrollUntil) lastUserScrollTs = Date.now();
    }

    function dispose() {
      if (pipMgr) pipMgr.close();
      stopDragAutoScroll();
      stopPlayback();
      clearVisualHighlights();
      revokeAudioUrl();
    }

    return {
      // 响应式状态
      ttsBarOpen: ttsBarOpen,
      ttsMinimized: ttsMinimized,
      ttsDockMode: ttsDockMode,
      ttsPipOpen: ttsPipOpen,
      ttsLyricsOpen: ttsLyricsOpen,
      ttsPipSupported: ttsPipSupported,
      ttsLyricsItems: ttsLyricsItems,
      ttsActiveLyricIndex: ttsActiveLyricIndex,
      ttsPlaying: ttsPlaying,
      ttsMode: ttsMode,
      ttsRate: ttsRate,
      ttsAutoNext: ttsAutoNext,
      ttsShowCaption: ttsShowCaption,
      ttsAutoFollow: ttsAutoFollow,
      ttsHasExactMeta: ttsHasExactMeta,
      ttsAudioDuration: ttsAudioDuration,
      ttsScanVisible: ttsScanVisible,
      ttsPinTop: ttsPinTop,
      ttsHighlightRects: ttsHighlightRects,
      ttsCaretRect: ttsCaretRect,
      ttsDragging: ttsDragging,
      ttsDragPreview: ttsDragPreview,
      ttsCaptionText: ttsCaptionText,
      ttsActiveChapterTitle: ttsActiveChapterTitle,
      ttsProgressPct: ttsProgressPct,
      ttsProgressSegments: ttsProgressSegments,
      ttsProgHover: ttsProgHover,
      ttsCurrentLine: ttsCurrentLine,
      ttsTimeCompact: ttsTimeCompact,
      // 公开指挥接口
      rebuildTimeline: rebuildTimeline,
      refreshGeometry: refreshGeometry,
      resetForChapter: resetForChapter,
      startForChapter: startForChapter,
      playFromDomElement: playFromDomElement,
      playFromClientPoint: playFromClientPoint,
      toggleBar: toggleBar,
      togglePlay: togglePlay,
      handleKeydown: handleKeydown,
      step: step,
      cycleRate: cycleRate,
      toggleDockMode: toggleDockMode,
      togglePipWindow: togglePipWindow,
      toggleLyricsDrawer: toggleLyricsDrawer,
      jumpToLyricItem: jumpToLyricItem,
      onLyricsListScroll: onLyricsListScroll,
      syncPipTheme: syncPipTheme,
      scrollToActive: scrollToActive,
      onCaretPinDown: onCaretPinDown,
      onProgressPointerDown: onProgressPointerDown,
      onProgressPointerMove: onProgressPointerMove,
      onProgressPointerLeave: onProgressPointerLeave,
      markUserScroll: markUserScroll,
      dispose: dispose
    };
  }

  root.DocHubTtsController = {
    create: createTtsController
  };
})(window);
