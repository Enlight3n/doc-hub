/* Doc Hub · js/tts.js
 * 双轨通勤听书引擎：
 *   轨道 1 (首选 · 100% 锁屏揣兜不断流)：自动检测私有仓 <subpath>/_audio/<route>.mp3 (或 .wav)，
 *          经 IndexedDB 按 Git Blob SHA 永久离线缓存后走原生 HTML5 <audio> + MediaSession 蓝牙耳机控制。
 *   轨道 2 (即时兜底 · 未生成音频的新草稿章 / 公开样板页)：内置技术 Markdown 听书清洗器 + Web Speech API + WakeLock 防休眠。
 */
(function (root) {
  'use strict';

  /* 前端同款技术 Markdown 听书清洗器：剔除代码块/表格/纯视觉组件，保留公式物理释义与定理胶囊 */
  function extractSpokenSegments(rawMd) {
    var text = String(rawMd || '').replace(/\r\n/g, '\n');
    var segments = [];

    // 1. 提取首页 Frontmatter 导语
    if (text.indexOf('---\n') === 0) {
      var endIdx = text.indexOf('\n---\n', 4);
      if (endIdx !== -1) {
        var yaml = text.slice(4, endIdx);
        text = text.slice(endIdx + 5);
        var grab = function (k) {
          var m = yaml.match(new RegExp('^\\s*' + k + '\\s*:\\s*["\']?([^"\'\\n]+)["\']?', 'm'));
          return m ? m[1].trim() : '';
        };
        var hName = grab('name');
        var hText = grab('text');
        var hTag = grab('tagline');
        var intro = [hName, hText, hTag].filter(Boolean).join('。');
        if (intro) segments.push(intro);
      }
    }

    // 2. 移除围栏代码块
    text = text.replace(/```[\w+-]*\n[\s\S]*?```/g, '\n');

    // 3. 转写 <RefTip> 与 <FormulaCard>
    text = text.replace(/<RefTip\b[\s\S]*?\/>/g, function (tag) {
      var lm = tag.match(/label="([^"]+)"/);
      var sm = tag.match(/summary="([^"]+)"/);
      if (lm && sm) return '（参考' + lm[1] + '：' + sm[1] + '）';
      return lm ? lm[1] : '';
    });

    text = text.replace(/<FormulaCard\b[\s\S]*?\/>/g, function (tag) {
      var tm = tag.match(/\btitle="([^"]+)"/);
      var out = [];
      if (tm) out.push('核心公式：' + tm[1] + '。');
      var noteRe = /\{\s*sym\s*:\s*'([^']+)'\s*,\s*desc\s*:\s*'([^']+)'\s*\}/g;
      var nm;
      while ((nm = noteRe.exec(tag)) !== null) {
        out.push('其中 ' + nm[1].replace(/<[^>]+>/g, '') + ' 表示 ' + nm[2] + '。');
      }
      return '\n' + out.join(' ') + '\n';
    });

    // 4. 剥离其余 PascalCase Vue 组件标签
    text = stripPascalVueTags(text);

    // 5. 过滤表格与容器标记
    var lines = text.split('\n').filter(function (ln) {
      var s = ln.trim();
      if (!s) return true;
      if (s.charAt(0) === '|' && s.charAt(s.length - 1) === '|') return false;
      if (s === ':::') return false;
      return true;
    }).map(function (ln) {
      return ln.replace(/^:::\s*(?:info|tip|warning|danger)\s*(.*)$/, function (_, t) {
        return t ? ('提示：' + t + '。') : '';
      });
    });

    text = lines.join('\n')
      .replace(/^\s*#{1,6}\s+(.+)$/gm, '\n$1。\n')
      .replace(/^\s*>\s?/gm, '')
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/`([^`]+)`/g, ' $1 ')
      .replace(/<[^>]+>/g, '')
      .replace(/->/g, ' 推导至 ')
      .replace(/=>/g, ' 映射为 ')
      .replace(/×/g, ' 乘以 ');

    text.split(/\n{2,}/).forEach(function (blk) {
      var clean = blk.replace(/^\s*[-*]\s+/gm, '').replace(/\s+/g, ' ').trim();
      if (clean.length < 2) return;
      if (clean.length <= 180) {
        segments.push(clean);
      } else {
        var parts = clean.split(/(?<=[。！？；.!?;])/);
        var buf = '';
        parts.forEach(function (p) {
          if ((buf + p).length > 160 && buf) {
            segments.push(buf.trim());
            buf = p;
          } else {
            buf += p;
          }
        });
        if (buf.trim()) segments.push(buf.trim());
      }
    });

    return segments;
  }

  function stripPascalVueTags(input) {
    var out = '';
    var i = 0;
    var n = input.length;
    while (i < n) {
      if (input.charCodeAt(i) === 60 && i + 1 < n) {
        var c1 = input.charCodeAt(i + 1);
        if (c1 >= 65 && c1 <= 90) {
          var nm = input.slice(i + 1).match(/^([A-Z][A-Za-z0-9]*)\b/);
          if (nm) {
            var tagName = nm[1];
            var j = i + 1 + tagName.length;
            var quote = '';
            var selfClosed = false;
            var openEnd = -1;
            while (j < n) {
              var ch = input.charAt(j);
              if (quote) {
                if (ch === '\\') { j += 2; continue; }
                if (ch === quote) quote = '';
                j++;
                continue;
              }
              if (ch === '"' || ch === "'") { quote = ch; j++; continue; }
              if (ch === '/' && input.charAt(j + 1) === '>') { selfClosed = true; openEnd = j + 2; break; }
              if (ch === '>') { openEnd = j + 1; break; }
              j++;
            }
            if (openEnd !== -1) {
              var endPos = openEnd;
              if (!selfClosed) {
                var closeIdx = input.indexOf('</' + tagName + '>', openEnd);
                if (closeIdx !== -1) endPos = closeIdx + tagName.length + 3;
              }
              i = endPos;
              continue;
            }
          }
        }
      }
      out += input.charAt(i);
      i++;
    }
    return out;
  }

  /* 挑选系统里最柔和年轻的中文女声（供 Web Speech API 兜底模式使用） */
  function pickBestChineseVoice() {
    if (!root.speechSynthesis) return null;
    var voices = root.speechSynthesis.getVoices() || [];
    var zhVoices = voices.filter(function (v) {
      return /^(?:zh|cmn)/i.test(v.lang || '');
    });
    if (!zhVoices.length) return null;
    var preferredKeywords = ['Xiaoyi', 'Xiaoxiao', 'HsiaoChen', 'HsiaoYu', 'Meijia', 'Tingting', 'Ting-Ting', 'Natural', 'Premium'];
    for (var i = 0; i < preferredKeywords.length; i++) {
      var kw = preferredKeywords[i].toLowerCase();
      var hit = zhVoices.find(function (v) { return (v.name || '').toLowerCase().indexOf(kw) !== -1; });
      if (hit) return hit;
    }
    return zhVoices[0];
  }

  function setupMediaSession(meta, handlers) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: meta.title || '技术章节朗读',
        artist: meta.book || 'Doc Hub',
        album: meta.modeLabel || '通勤听书'
      });
      navigator.mediaSession.setActionHandler('play', handlers.onPlay || null);
      navigator.mediaSession.setActionHandler('pause', handlers.onPause || null);
      navigator.mediaSession.setActionHandler('previoustrack', handlers.onPrev || null);
      navigator.mediaSession.setActionHandler('nexttrack', handlers.onNext || null);
      navigator.mediaSession.setActionHandler('seekbackward', handlers.onSeekBack || null);
      navigator.mediaSession.setActionHandler('seekforward', handlers.onSeekFwd || null);
    } catch (_) {}
  }

  function formatTime(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var rem = s % 60;
    if (h > 0) {
      return h + ':' + String(m).padStart(2, '0') + ':' + String(rem).padStart(2, '0');
    }
    return m + ':' + String(rem).padStart(2, '0');
  }

  function normalizeAnchorText(str) {
    return String(str || '')
      .replace(/▶|⏸|从此处听|从此处开始听/g, '')
      .replace(/[\s\u00A0`*_~#>]/g, '')
      .toLowerCase();
  }

  function extractCleanNodeText(el) {
    if (!el) return '';
    var clone = el.cloneNode(true);
    var btns = clone.querySelectorAll('.dh-heading-play-btn, .dh-copy-btn');
    for (var i = 0; i < btns.length; i++) btns[i].remove();
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function collectReadableDomBlocks(articleEl) {
    if (!articleEl) return [];
    var candidates = articleEl.querySelectorAll('h1, h2, h3, h4, p, li, blockquote, .dh-formula-card');
    var result = [];
    var currentHeading = '';

    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      // 跳过代码块、表格、交互模拟器卡片与辅助浮层内部元素
      if (el.closest('pre, table, .dh-code-wrap, .dh-sim-box, .ec-sim, .dh-reftip-pop')) continue;
      // 若 p 位于 blockquote 或 li 内部，保留最内层语义块并去重外层容器
      var tag = el.tagName.toLowerCase();
      if (tag === 'blockquote' && el.querySelector('p')) continue;
      if (tag === 'li' && el.querySelector('p')) continue;
      if (el.classList.contains('dh-formula-card') === false && el.closest('.dh-formula-card')) continue;

      var text = extractCleanNodeText(el);
      if (text.length < 2) continue;
      var anchor = normalizeAnchorText(text).slice(0, 48);
      if (!anchor) continue;

      var level = 0;
      var kind = 'paragraph';
      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
        level = Number(tag.charAt(1));
        kind = tag;
        currentHeading = text;
      } else if (tag === 'li') {
        kind = 'list_item';
      } else if (tag === 'blockquote' || el.closest('blockquote')) {
        kind = 'quote';
      } else if (el.classList.contains('dh-formula-card')) {
        kind = 'formula';
      }

      result.push({
        el: el,
        kind: kind,
        level: level,
        heading: currentHeading,
        text: text,
        anchor: anchor,
        top: 0,
        bottom: 0,
        start: 0,
        end: 0
      });
    }
    return result;
  }

  function measureBlockGeometry(blocks, wrapEl) {
    if (!wrapEl || !blocks.length) return;
    var wrapRect = wrapEl.getBoundingClientRect();
    for (var i = 0; i < blocks.length; i++) {
      var r = blocks[i].el.getBoundingClientRect();
      blocks[i].top = Math.max(0, r.top - wrapRect.top);
      blocks[i].bottom = Math.max(blocks[i].top + 18, r.bottom - wrapRect.top);
    }
  }

  function matchAnchorScore(domAnchor, cueAnchor) {
    if (!domAnchor || !cueAnchor) return 0;
    if (domAnchor === cueAnchor) return 100;
    var shortA = cueAnchor.slice(0, 14);
    var shortD = domAnchor.slice(0, 14);
    if (shortA.length >= 4 && domAnchor.indexOf(shortA) !== -1) return 85;
    if (shortD.length >= 4 && cueAnchor.indexOf(shortD) !== -1) return 80;
    var headA = cueAnchor.slice(0, 8);
    if (headA.length >= 4 && domAnchor.indexOf(headA) !== -1) return 60;
    return 0;
  }

  function buildDomTimeline(articleEl, wrapEl, meta, durationSec) {
    var domBlocks = collectReadableDomBlocks(articleEl);
    measureBlockGeometry(domBlocks, wrapEl);

    var hasExact = Boolean(meta && Array.isArray(meta.cues) && meta.cues.length > 0);
    var totalDur = Number(durationSec) || (meta && Number(meta.duration)) || 0;
    var cues = [];
    var chapters = [];

    if (hasExact) {
      if (!totalDur) {
        var lastCue = meta.cues[meta.cues.length - 1];
        totalDur = Number(lastCue && lastCue.end) || 1;
      }
      var cursor = 0;
      var blockCuesMap = {};

      for (var i = 0; i < meta.cues.length; i++) {
        var raw = meta.cues[i];
        var cueAnchor = normalizeAnchorText(raw.anchor || raw.text);
        var bestIdx = -1;
        var bestScore = 0;

        // 单调前向滑动搜索，优先匹配同块或紧邻后续 DOM 块
        var searchStart = Math.max(0, cursor - 1);
        var searchEnd = Math.min(domBlocks.length, cursor + 16);
        for (var j = searchStart; j < searchEnd; j++) {
          var sc = matchAnchorScore(domBlocks[j].anchor, cueAnchor);
          if (raw.kind && raw.kind.charAt(0) === 'h' && domBlocks[j].level > 0 && sc > 0) sc += 15;
          if (sc > bestScore) {
            bestScore = sc;
            bestIdx = j;
            if (sc >= 100) break;
          }
        }
        if (bestIdx >= 0) {
          cursor = bestIdx;
        } else if (domBlocks.length > 0) {
          bestIdx = Math.min(domBlocks.length - 1, cursor);
        }

        var cueObj = {
          index: i,
          start: Number(raw.start) || 0,
          end: Number(raw.end) || Number(raw.start) || 0,
          text: String(raw.text || ''),
          kind: raw.kind || 'paragraph',
          heading: raw.heading || (bestIdx >= 0 ? domBlocks[bestIdx].heading : ''),
          domIdx: bestIdx
        };
        cues.push(cueObj);

        if (bestIdx >= 0) {
          if (!blockCuesMap[bestIdx]) blockCuesMap[bestIdx] = [];
          blockCuesMap[bestIdx].push(cueObj);
        }
      }

      // 将 cue 的精确起止时间回填给每个绑定的 DOM 块
      var prevEnd = 0;
      for (var b = 0; b < domBlocks.length; b++) {
        var list = blockCuesMap[b];
        if (list && list.length) {
          domBlocks[b].start = list[0].start;
          domBlocks[b].end = Math.max(list[list.length - 1].end, list[0].start + 0.2);
          prevEnd = domBlocks[b].end;
        } else {
          domBlocks[b].start = prevEnd;
          domBlocks[b].end = prevEnd;
        }
      }

      // 整理 B 站式章节分段
      var rawChapters = Array.isArray(meta.chapters) ? meta.chapters : [];
      var chCursor = 0;
      for (var c = 0; c < rawChapters.length; c++) {
        var rc = rawChapters[c];
        var chAnchor = normalizeAnchorText(rc.anchor || rc.title);
        var hitDom = -1;
        for (var k = chCursor; k < domBlocks.length; k++) {
          if (domBlocks[k].level > 0 && matchAnchorScore(domBlocks[k].anchor, chAnchor) >= 60) {
            hitDom = k;
            chCursor = k + 1;
            break;
          }
        }
        var chStart = Number(rc.start) || 0;
        var chEnd = Number(rc.end) || (c + 1 < rawChapters.length ? Number(rawChapters[c + 1].start) : totalDur);
        if (hitDom >= 0) {
          domBlocks[hitDom].start = chStart;
        }
        chapters.push({
          title: String(rc.title || ''),
          level: Number(rc.level) || 2,
          start: chStart,
          end: Math.max(chStart, chEnd),
          domIdx: hitDom
        });
      }
    } else if (domBlocks.length > 0) {
      // 无 .meta.json 降级兜底：按可朗读正文字符权重线性映射到真实 DOM 块（同样跳过代码块/表格）
      var effectiveDur = totalDur > 0 ? totalDur : Math.max(30, domBlocks.length * 8);
      totalDur = effectiveDur;
      var weights = [];
      var sumW = 0;
      for (var wi = 0; wi < domBlocks.length; wi++) {
        var w = Math.max(8, domBlocks[wi].text.length) + (domBlocks[wi].level > 0 ? 12 : 4);
        weights.push(w);
        sumW += w;
      }
      var acc = 0;
      for (var bi = 0; bi < domBlocks.length; bi++) {
        var bStart = (acc / sumW) * effectiveDur;
        acc += weights[bi];
        var bEnd = (acc / sumW) * effectiveDur;
        domBlocks[bi].start = bStart;
        domBlocks[bi].end = bEnd;
        cues.push({
          index: bi,
          start: bStart,
          end: bEnd,
          text: domBlocks[bi].text,
          kind: domBlocks[bi].kind,
          heading: domBlocks[bi].heading,
          domIdx: bi
        });
        if (domBlocks[bi].level >= 1 && domBlocks[bi].level <= 3) {
          chapters.push({
            title: domBlocks[bi].text,
            level: domBlocks[bi].level,
            start: bStart,
            end: bEnd,
            domIdx: bi
          });
        }
      }
      for (var ci = 0; ci < chapters.length; ci++) {
        chapters[ci].end = ci + 1 < chapters.length ? chapters[ci + 1].start : effectiveDur;
      }
    }

    return {
      hasExactMeta: hasExact,
      duration: totalDur,
      chapters: chapters,
      cues: cues,
      blocks: domBlocks
    };
  }

  function findCueIndexAtTime(cues, timeSec) {
    if (!cues || !cues.length) return -1;
    var lo = 0;
    var hi = cues.length - 1;
    var ans = 0;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (cues[mid].start <= timeSec) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  function resolveTimeToScanPos(timeline, timeSec) {
    if (!timeline || !timeline.blocks.length) return null;
    var t = Math.max(0, Number(timeSec) || 0);
    var cueIdx = findCueIndexAtTime(timeline.cues, t);
    var cue = cueIdx >= 0 ? timeline.cues[cueIdx] : null;
    var domIdx = cue && cue.domIdx >= 0 ? cue.domIdx : 0;
    var blk = timeline.blocks[domIdx];
    if (!blk) return null;

    var spanDur = Math.max(0.15, blk.end - blk.start);
    var frac = Math.min(1, Math.max(0, (t - blk.start) / spanDur));
    var y = blk.top + frac * Math.max(12, blk.bottom - blk.top - 4);

    var chIdx = -1;
    for (var i = 0; i < timeline.chapters.length; i++) {
      if (timeline.chapters[i].start <= t + 0.15) chIdx = i;
      else break;
    }

    return {
      y: y,
      cueIdx: cueIdx,
      cue: cue,
      domIdx: domIdx,
      block: blk,
      chapterIdx: chIdx,
      chapter: chIdx >= 0 ? timeline.chapters[chIdx] : null
    };
  }

  function resolveScanYToTarget(timeline, yPx) {
    if (!timeline || !timeline.blocks.length) return null;
    var blocks = timeline.blocks;
    var y = Math.max(0, Number(yPx) || 0);

    // 1. 若 y 恰好落在某个可朗读 DOM 块内，按块内比例精确反算秒数
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (y >= b.top - 6 && y <= b.bottom + 6) {
        var frac = Math.min(1, Math.max(0, (y - b.top) / Math.max(12, b.bottom - b.top)));
        // 落在标题上时直接磁吸到标题开头（用户拖到标题就是想从标题开头听！）
        var targetTime = b.level > 0 ? b.start : (b.start + frac * Math.max(0, b.end - b.start));
        return {
          time: targetTime,
          domIdx: i,
          block: b,
          heading: b.heading || b.text,
          text: b.text.slice(0, 60),
          overSkipped: false,
          snapY: b.level > 0 ? b.top + 12 : y
        };
      }
    }

    // 2. 若 y 落在两个可朗读块之间的间隙（通常是被跳过的代码块、表格或交互模拟组件）
    var bestIdx = 0;
    var minDist = Infinity;
    for (var j = 0; j < blocks.length; j++) {
      var center = (blocks[j].top + blocks[j].bottom) * 0.5;
      var d = Math.abs(y - center);
      if (d < minDist) {
        minDist = d;
        bestIdx = j;
      }
    }
    var near = blocks[bestIdx];
    return {
      time: near.start,
      domIdx: bestIdx,
      block: near,
      heading: near.heading || near.text,
      text: '（跳过非正文区域，松手从此段开播）' + near.text.slice(0, 46),
      overSkipped: true,
      snapY: y
    };
  }

  root.DocHubTTS = {
    extractSpokenSegments: extractSpokenSegments,
    pickBestChineseVoice: pickBestChineseVoice,
    setupMediaSession: setupMediaSession,
    formatTime: formatTime,
    normalizeAnchorText: normalizeAnchorText,
    measureBlockGeometry: measureBlockGeometry,
    buildDomTimeline: buildDomTimeline,
    findCueIndexAtTime: findCueIndexAtTime,
    resolveTimeToScanPos: resolveTimeToScanPos,
    resolveScanYToTarget: resolveScanYToTarget
  };
})(window);
