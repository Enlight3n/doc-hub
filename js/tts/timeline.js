/* Doc Hub · js/tts/timeline.js
 * L1 子指挥：构建 Block + Cue + 视觉行时间轴，提供时间 ↔ 高亮矩形与指针 ↔ 字缝的双向映射
 */
(function (root) {
  'use strict';

  var Cleaner = root.DocHubTtsCleaner;
  var Mapper = root.DocHubTtsDomMapper;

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

  function computeLineTimeFromBlockCues(blkCues, bandTop, bandBottom, fallbackStart, fallbackEnd) {
    if (!blkCues || !blkCues.length) {
      return { start: fallbackStart, end: fallbackEnd, cue: null };
    }
    var bandMid = (bandTop + bandBottom) * 0.5;
    for (var i = 0; i < blkCues.length; i++) {
      var c = blkCues[i];
      if (!c.rects || !c.rects.length) continue;
      for (var ri = 0; ri < c.rects.length; ri++) {
        var rc = c.rects[ri];
        if (bandMid >= rc.top - 4 && bandMid <= rc.top + rc.height + 4) {
          var totalCueW = 0;
          var beforeW = 0;
          for (var w = 0; w < c.rects.length; w++) {
            if (w < ri) beforeW += c.rects[w].width;
            totalCueW += c.rects[w].width;
          }
          var cueDur = Math.max(0, c.end - c.start);
          var frac0 = totalCueW > 0 ? (beforeW / totalCueW) : 0;
          var frac1 = totalCueW > 0 ? ((beforeW + rc.width) / totalCueW) : 1;
          return { start: c.start + frac0 * cueDur, end: c.start + frac1 * cueDur, cue: c };
        }
      }
    }
    return { start: fallbackStart, end: fallbackEnd, cue: null };
  }

  function buildLinesFromBlocks(blocks, wrapEl) {
    if (!wrapEl || !blocks || !blocks.length) return [];
    var wrapRect = wrapEl.getBoundingClientRect();
    var sharedRange = document.createRange ? document.createRange() : null;
    var lines = [];

    for (var b = 0; b < blocks.length; b++) {
      var blk = blocks[b];
      var r = blk.el.getBoundingClientRect();
      blk.top = Math.max(0, r.top - wrapRect.top);
      blk.bottom = Math.max(blk.top + 18, r.bottom - wrapRect.top);

      if (sharedRange && blk.cues && blk.cues.length) {
        if (!blk.charMap) blk.charMap = Mapper.buildBlockCharMap(blk.el);
        var normCursor = 0;
        for (var ci = 0; ci < blk.cues.length; ci++) {
          var cueObj = blk.cues[ci];
          if (typeof cueObj.rawStart !== 'number') {
            var loc = Mapper.locateCueInBlock(blk.charMap, cueObj.text, normCursor);
            if (loc) {
              cueObj.rawStart = loc.rawStart;
              cueObj.rawEnd = loc.rawEnd;
              normCursor = loc.normEnd;
            }
          }
          cueObj.rects = (typeof cueObj.rawStart === 'number' && cueObj.rawEnd > cueObj.rawStart)
            ? Mapper.getCharRangeRects(blk.charMap, cueObj.rawStart, cueObj.rawEnd, wrapRect, sharedRange)
            : [];
        }
      }

      var bands = Mapper.collectBlockLineRects(blk.el, wrapRect);
      if (!bands.length) bands = [{ top: blk.top, bottom: blk.bottom, width: Math.max(1, r.width) }];

      var totalW = 0;
      for (var wIdx = 0; wIdx < bands.length; wIdx++) totalW += bands[wIdx].width;
      if (totalW <= 0) totalW = 1;

      var text = blk.text || '';
      var textLen = text.length;
      var dur = Math.max(0, (blk.end || 0) - (blk.start || 0));
      var accW = 0;

      for (var li = 0; li < bands.length; li++) {
        var band = bands[li];
        var ratioStart = accW / totalW;
        accW += band.width;
        var ratioEnd = li === bands.length - 1 ? 1 : (accW / totalW);
        var cStart = Math.floor(ratioStart * textLen);
        var cEnd = li === bands.length - 1 ? textLen : Math.max(cStart + 1, Math.round(ratioEnd * textLen));
        var lineText = text.slice(cStart, cEnd).trim() || text.slice(0, 48);

        var resolved = computeLineTimeFromBlockCues(
          blk.cues,
          band.top,
          band.bottom,
          (blk.start || 0) + ratioStart * dur,
          (blk.start || 0) + ratioEnd * dur
        );

        lines.push({
          index: lines.length,
          blockIdx: b,
          el: blk.el,
          isHeading: blk.level > 0,
          level: blk.level,
          heading: blk.heading || (blk.level > 0 ? blk.text : ''),
          text: (resolved.cue && resolved.cue.text) ? resolved.cue.text : lineText,
          top: band.top,
          bottom: band.bottom,
          start: resolved.start,
          end: resolved.end,
          cue: resolved.cue
        });
      }
    }
    if (sharedRange) {
      try { sharedRange.detach(); } catch (_) {}
    }
    return lines;
  }

  function measureTimelineGeometry(timeline, wrapEl) {
    if (!timeline || !wrapEl || !timeline.blocks || !timeline.blocks.length) return;
    timeline.lines = buildLinesFromBlocks(timeline.blocks, wrapEl);
  }

  function buildDomTimeline(articleEl, wrapEl, meta, durationSec) {
    var domBlocks = Mapper.collectReadableDomBlocks(articleEl);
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
        var cueAnchor = Cleaner.normalizeAnchorText(raw.anchor || raw.text);
        var bestIdx = -1;
        var bestScore = 0;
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
        if (bestIdx >= 0) cursor = bestIdx;
        else if (domBlocks.length > 0) bestIdx = Math.min(domBlocks.length - 1, cursor);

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

      var prevEnd = 0;
      for (var b = 0; b < domBlocks.length; b++) {
        var list = blockCuesMap[b];
        domBlocks[b].cues = list || [];
        if (list && list.length) {
          domBlocks[b].start = list[0].start;
          domBlocks[b].end = Math.max(list[list.length - 1].end, list[0].start + 0.2);
          prevEnd = domBlocks[b].end;
        } else {
          domBlocks[b].start = prevEnd;
          domBlocks[b].end = prevEnd;
        }
      }

      var rawChapters = Array.isArray(meta.chapters) ? meta.chapters : [];
      var chCursor = 0;
      for (var c = 0; c < rawChapters.length; c++) {
        var rc = rawChapters[c];
        var chAnchor = Cleaner.normalizeAnchorText(rc.anchor || rc.title);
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
          if (domBlocks[hitDom].end <= chStart) domBlocks[hitDom].end = Math.min(chEnd, chStart + 1.0);
        }
        chapters.push({
          title: String(rc.title || ''),
          level: Number(rc.level) || 2,
          start: chStart,
          end: Math.max(chStart, chEnd),
          domIdx: hitDom
        });
      }

      for (var u = domBlocks.length - 2; u >= 0; u--) {
        if (domBlocks[u].end <= domBlocks[u].start && domBlocks[u + 1].start > domBlocks[u].start) {
          domBlocks[u].start = domBlocks[u + 1].start;
          domBlocks[u].end = domBlocks[u + 1].start;
        }
      }
    } else if (domBlocks.length > 0) {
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

    var lines = buildLinesFromBlocks(domBlocks, wrapEl);
    return {
      hasExactMeta: hasExact,
      duration: totalDur,
      chapters: chapters,
      cues: cues,
      blocks: domBlocks,
      lines: lines
    };
  }

  function findIndexByStart(items, timeSec, eps) {
    if (!items || !items.length) return -1;
    var lo = 0;
    var hi = items.length - 1;
    var ans = 0;
    var threshold = timeSec + (eps || 0);
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (items[mid].start <= threshold) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  function makeLineRect(line) {
    return {
      fullRow: true,
      top: Math.max(0, Math.round(line.top - 2)),
      height: Math.max(20, Math.round(line.bottom - line.top + 4)),
      isHeading: Boolean(line.isHeading)
    };
  }

  function resolveCueScanY(cue, timeSec) {
    if (!cue || !cue.rects || !cue.rects.length) return -1;
    if (cue.rects.length === 1) return cue.rects[0].bottom + 1;
    var dur = Math.max(0.1, (cue.end || 0) - (cue.start || 0));
    var frac = Math.min(1, Math.max(0, (timeSec - (cue.start || 0)) / dur));
    var totalW = 0;
    for (var i = 0; i < cue.rects.length; i++) totalW += cue.rects[i].width;
    if (totalW <= 0) return cue.rects[0].bottom + 1;
    var targetW = frac * totalW;
    var acc = 0;
    for (var j = 0; j < cue.rects.length; j++) {
      acc += cue.rects[j].width;
      if (acc >= targetW || j === cue.rects.length - 1) return cue.rects[j].bottom + 1;
    }
    return cue.rects[cue.rects.length - 1].bottom + 1;
  }

  function resolveTimeToPosition(timeline, timeSec) {
    if (!timeline || !timeline.blocks.length) return null;
    var t = Math.max(0, Number(timeSec) || 0);
    var cueIdx = findIndexByStart(timeline.cues, t, 0);
    var cue = cueIdx >= 0 ? timeline.cues[cueIdx] : null;

    var chIdx = -1;
    for (var i = 0; i < timeline.chapters.length; i++) {
      if (timeline.chapters[i].start <= t + 0.15) chIdx = i;
      else break;
    }

    if (timeline.hasExactMeta && cue && cue.rects && cue.rects.length) {
      var cueBlock = cue.domIdx >= 0 ? timeline.blocks[cue.domIdx] : null;
      var exactRects = cue.rects.map(function (rc) {
        return {
          fullRow: false,
          left: rc.left,
          top: rc.top,
          width: rc.width,
          height: rc.height,
          isHeading: Boolean(cueBlock && cueBlock.level > 0)
        };
      });
      return {
        y: resolveCueScanY(cue, t),
        highlightRects: exactRects,
        cue: cue,
        block: cueBlock,
        chapter: chIdx >= 0 ? timeline.chapters[chIdx] : null
      };
    }

    if (timeline.lines && timeline.lines.length) {
      var lineIdx = findIndexByStart(timeline.lines, t, 0.02);
      var line = timeline.lines[lineIdx];
      return {
        y: line.bottom + 1,
        highlightRects: [makeLineRect(line)],
        line: line,
        cue: cue,
        block: timeline.blocks[line.blockIdx] || null,
        chapter: chIdx >= 0 ? timeline.chapters[chIdx] : null
      };
    }

    var blk = timeline.blocks[cue && cue.domIdx >= 0 ? cue.domIdx : 0];
    if (!blk) return null;
    return {
      y: blk.bottom + 1,
      highlightRects: [{ fullRow: true, top: Math.round(blk.top), height: Math.max(20, Math.round(blk.bottom - blk.top)), isHeading: blk.level > 0 }],
      cue: cue,
      block: blk,
      chapter: chIdx >= 0 ? timeline.chapters[chIdx] : null
    };
  }

  function computeTimeAtBlockChar(blk, rawOffset) {
    var rawLen = (blk.charMap && blk.charMap.rawText.length) || Math.max(1, (blk.text || '').length);
    var clamped = Math.max(0, Math.min(rawLen, rawOffset));

    if (blk.cues && blk.cues.length) {
      for (var i = 0; i < blk.cues.length; i++) {
        var c = blk.cues[i];
        if (typeof c.rawStart === 'number' && typeof c.rawEnd === 'number' && c.rawEnd > c.rawStart) {
          if (clamped >= c.rawStart && clamped <= c.rawEnd) {
            var frac = (clamped - c.rawStart) / Math.max(1, c.rawEnd - c.rawStart);
            return { time: c.start + frac * Math.max(0, c.end - c.start), cue: c };
          }
          if (clamped < c.rawStart) return { time: c.start, cue: c };
        }
      }
      var lastCue = blk.cues[blk.cues.length - 1];
      return { time: lastCue.start, cue: lastCue };
    }

    var blkDur = Math.max(0, (blk.end || 0) - (blk.start || 0));
    return { time: (blk.start || 0) + (clamped / Math.max(1, rawLen)) * blkDur, cue: null };
  }

  function buildCaretHitForBlock(blk, blkIdx, rawOffset, wrapRect) {
    var timeInfo = computeTimeAtBlockChar(blk, rawOffset);
    var caretRect = Mapper.measureCaretRect(blk.charMap, rawOffset, wrapRect, blk);
    var afterFullText = blk.charMap.rawText.slice(rawOffset).replace(/\s+/g, ' ').trim() || blk.text;
    return {
      exactChar: true,
      rawOffset: rawOffset,
      time: timeInfo.time,
      cue: timeInfo.cue,
      domIdx: blkIdx,
      block: blk,
      heading: blk.heading || blk.text,
      text: afterFullText.slice(0, 48),
      afterFullText: afterFullText,
      caretRect: caretRect,
      overSkipped: false
    };
  }

  function findNearestLineByY(timeline, yInWrap) {
    var lines = timeline.lines || [];
    if (!lines.length) return null;
    for (var i = 0; i < lines.length; i++) {
      if (yInWrap >= lines[i].top - 3 && yInWrap <= lines[i].bottom + 3) {
        return { line: lines[i], skipped: false };
      }
    }
    var bestIdx = 0;
    var minDist = Infinity;
    for (var j = 0; j < lines.length; j++) {
      var d = Math.abs(yInWrap - (lines[j].top + lines[j].bottom) * 0.5);
      if (d < minDist) { minDist = d; bestIdx = j; }
    }
    var near = lines[bestIdx];
    var edgeDist = yInWrap < near.top ? (near.top - yInWrap) : (yInWrap > near.bottom ? (yInWrap - near.bottom) : 0);
    return { line: near, skipped: edgeDist > 24 };
  }

  function resolveClientPointToCaret(timeline, wrapEl, clientX, clientY) {
    if (!timeline || !wrapEl || !timeline.blocks || !timeline.blocks.length) return null;
    var wrapRect = wrapEl.getBoundingClientRect();
    var caret = Mapper.getCaretPositionFromClientPoint(clientX, clientY);

    if (caret && caret.node) {
      var targetEl = caret.node.nodeType === 3 ? caret.node.parentElement : caret.node;
      if (targetEl && !targetEl.closest('pre, table, .dh-code-wrap, .dh-sim-box, .ec-sim, .dh-reftip-pop, .dh-heading-play-btn')) {
        for (var b = 0; b < timeline.blocks.length; b++) {
          var blk = timeline.blocks[b];
          if (blk.el === targetEl || blk.el.contains(targetEl)) {
            if (!blk.charMap) blk.charMap = Mapper.buildBlockCharMap(blk.el);
            var rawOffset = caret.node.nodeType === 3
              ? Mapper.findRawOffsetInCharMap(blk.charMap, caret.node, caret.offset)
              : Mapper.findClosestCharOffsetAtPoint(blk.charMap, clientX, clientY);
            if (rawOffset >= 0) return buildCaretHitForBlock(blk, b, rawOffset, wrapRect);
          }
        }
      }
    }

    var yInWrap = Math.max(0, Math.min(wrapRect.height, clientY - wrapRect.top));
    var nearInfo = findNearestLineByY(timeline, yInWrap);
    if (!nearInfo || !nearInfo.line) return null;
    var fbBlk = timeline.blocks[nearInfo.line.blockIdx];
    if (!fbBlk) return null;
    if (!fbBlk.charMap) fbBlk.charMap = Mapper.buildBlockCharMap(fbBlk.el);

    if (!nearInfo.skipped && fbBlk.charMap && fbBlk.charMap.rawText.length > 0) {
      var nearChar = Mapper.findClosestCharOffsetAtPoint(fbBlk.charMap, clientX, clientY);
      return buildCaretHitForBlock(fbBlk, nearInfo.line.blockIdx, nearChar, wrapRect);
    }

    return {
      exactChar: false,
      rawOffset: 0,
      time: nearInfo.line.start,
      cue: nearInfo.line.cue || null,
      domIdx: nearInfo.line.blockIdx,
      block: fbBlk,
      heading: nearInfo.line.heading || nearInfo.line.text,
      text: nearInfo.skipped ? ('（跳过非正文，从此行开播）' + nearInfo.line.text.slice(0, 40)) : nearInfo.line.text,
      afterFullText: fbBlk.text,
      caretRect: {
        x: 0,
        top: Math.max(0, Math.round(nearInfo.line.top - 2)),
        height: Math.max(20, Math.round(nearInfo.line.bottom - nearInfo.line.top + 4))
      },
      overSkipped: nearInfo.skipped
    };
  }

  root.DocHubTtsTimeline = {
    buildDomTimeline: buildDomTimeline,
    measureTimelineGeometry: measureTimelineGeometry,
    resolveTimeToPosition: resolveTimeToPosition,
    resolveClientPointToCaret: resolveClientPointToCaret
  };
})(window);
