/* Doc Hub · js/tts/dom-mapper.js
 * L1 叶子原语：DOM 可读块提取、字符映射 (CharMap)、Range 矩形测量与字缝 Caret 坐标反查
 */
(function (root) {
  'use strict';

  var Cleaner = root.DocHubTtsCleaner;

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
      if (el.closest('pre, table, .dh-code-wrap, .dh-sim-box, .ec-sim, .dh-reftip-pop')) continue;
      var tag = el.tagName.toLowerCase();
      if (tag === 'blockquote' && el.querySelector('p')) continue;
      if (tag === 'li' && el.querySelector('p')) continue;
      if (!el.classList.contains('dh-formula-card') && el.closest('.dh-formula-card')) continue;

      var text = extractCleanNodeText(el);
      if (text.length < 2) continue;
      var anchor = Cleaner.normalizeAnchorText(text).slice(0, 48);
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
        end: 0,
        cues: [],
        charMap: null
      });
    }
    return result;
  }

  function buildBlockCharMap(el) {
    var runs = [];
    var rawParts = [];
    var rawLen = 0;
    if (el && document.createTreeWalker) {
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      var node;
      while ((node = walker.nextNode()) !== null) {
        var val = node.nodeValue || '';
        if (!val) continue;
        var parentEl = node.parentElement;
        if (parentEl && parentEl.closest('.dh-heading-play-btn, .dh-copy-btn')) continue;
        runs.push({ node: node, start: rawLen, end: rawLen + val.length });
        rawParts.push(val);
        rawLen += val.length;
      }
    }
    var rawText = rawParts.join('');
    var normChars = [];
    var normToRaw = [];
    for (var i = 0; i < rawText.length; i++) {
      var nc = Cleaner.normalizeForCharMatch(rawText.charAt(i));
      if (nc) {
        normChars.push(nc);
        normToRaw.push(i);
      }
    }
    return {
      runs: runs,
      rawText: rawText,
      normText: normChars.join(''),
      normToRaw: normToRaw
    };
  }

  function resolveCharOffsetToNodePos(runs, offset) {
    if (!runs || !runs.length) return null;
    var clamped = Math.max(0, offset);
    for (var i = 0; i < runs.length; i++) {
      var r = runs[i];
      if (clamped <= r.end) {
        return { node: r.node, offset: Math.max(0, Math.min(r.node.nodeValue.length, clamped - r.start)) };
      }
    }
    var last = runs[runs.length - 1];
    return { node: last.node, offset: last.node.nodeValue.length };
  }

  function getCharRangeRects(charMap, rawStart, rawEnd, wrapRect, sharedRange) {
    if (!charMap || !charMap.runs.length || rawEnd <= rawStart) return [];
    var p0 = resolveCharOffsetToNodePos(charMap.runs, rawStart);
    var p1 = resolveCharOffsetToNodePos(charMap.runs, rawEnd);
    if (!p0 || !p1) return [];
    var rawRects = [];
    try {
      sharedRange.setStart(p0.node, p0.offset);
      sharedRange.setEnd(p1.node, p1.offset);
      var list = sharedRange.getClientRects();
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.width < 1 || r.height < 4) continue;
        rawRects.push({
          left: r.left - wrapRect.left,
          right: r.right - wrapRect.left,
          top: Math.max(0, r.top - wrapRect.top),
          bottom: Math.max(0, r.bottom - wrapRect.top)
        });
      }
    } catch (_) {}
    if (!rawRects.length) return [];

    rawRects.sort(function (a, b) {
      return Math.abs(a.top - b.top) <= 5 ? (a.left - b.left) : (a.top - b.top);
    });
    var merged = [];
    for (var k = 0; k < rawRects.length; k++) {
      var cur = rawRects[k];
      var last = merged.length ? merged[merged.length - 1] : null;
      if (last) {
        var overlap = Math.min(last.bottom, cur.bottom) - Math.max(last.top, cur.top);
        var minH = Math.max(1, Math.min(last.bottom - last.top, cur.bottom - cur.top));
        if (Math.abs(cur.top - last.top) <= 5 || overlap / minH > 0.5) {
          last.left = Math.min(last.left, cur.left);
          last.right = Math.max(last.right, cur.right);
          last.top = Math.min(last.top, cur.top);
          last.bottom = Math.max(last.bottom, cur.bottom);
          continue;
        }
      }
      merged.push({
        left: cur.left,
        right: cur.right,
        top: cur.top,
        bottom: Math.max(cur.top + 16, cur.bottom)
      });
    }
    return merged.map(function (m) {
      return {
        left: Math.round(m.left - 3),
        top: Math.max(0, Math.round(m.top - 2)),
        width: Math.max(8, Math.round(m.right - m.left + 6)),
        height: Math.max(20, Math.round(m.bottom - m.top + 4)),
        bottom: m.bottom
      };
    });
  }

  function locateCueInBlock(charMap, cueText, fromNormIdx) {
    if (!charMap || !charMap.normText) return null;
    var qNorm = Cleaner.normalizeTextForMatch(cueText);
    if (!qNorm) return null;
    var norm = charMap.normText;
    var startFrom = Math.max(0, Math.min(norm.length, fromNormIdx || 0));

    var nStart = norm.indexOf(qNorm, startFrom);
    var nEnd = -1;
    if (nStart !== -1) {
      nEnd = nStart + qNorm.length;
    } else {
      var headLen = Math.min(10, Math.max(4, Math.floor(qNorm.length * 0.4)));
      var head = qNorm.slice(0, headLen);
      nStart = norm.indexOf(head, startFrom);
      if (nStart === -1 && startFrom > 0) {
        nStart = norm.indexOf(head, Math.max(0, startFrom - 8));
      }
      if (nStart !== -1) {
        var tailLen = Math.min(8, Math.max(4, Math.floor(qNorm.length * 0.3)));
        var tail = qNorm.slice(qNorm.length - tailLen);
        var tailPos = norm.indexOf(tail, nStart + headLen);
        if (tailPos !== -1 && tailPos - nStart <= qNorm.length + 24) {
          nEnd = tailPos + tailLen;
        } else {
          nEnd = Math.min(norm.length, nStart + qNorm.length);
        }
      }
    }

    if (nStart === -1 || nEnd <= nStart) return null;
    var rawStart = charMap.normToRaw[nStart];
    var rawEnd = (charMap.normToRaw[Math.min(charMap.normToRaw.length - 1, nEnd - 1)] || rawStart) + 1;
    return { normStart: nStart, normEnd: nEnd, rawStart: rawStart, rawEnd: rawEnd };
  }

  function collectBlockLineRects(el, wrapRect) {
    var rawRects = [];
    if (el && document.createTreeWalker && document.createRange) {
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      var range = document.createRange();
      var node;
      while ((node = walker.nextNode()) !== null) {
        if (!node.nodeValue || !node.nodeValue.trim()) continue;
        var parentEl = node.parentElement;
        if (parentEl && parentEl.closest('.dh-heading-play-btn, .dh-copy-btn')) continue;
        try {
          range.selectNodeContents(node);
          var rects = range.getClientRects();
          for (var i = 0; i < rects.length; i++) {
            var r = rects[i];
            if (r.width < 1 || r.height < 4) continue;
            rawRects.push({
              top: Math.max(0, r.top - wrapRect.top),
              bottom: Math.max(0, r.bottom - wrapRect.top),
              width: r.width
            });
          }
        } catch (_) {}
      }
      try { range.detach(); } catch (_) {}
    }

    if (!rawRects.length && el) {
      var br = el.getBoundingClientRect();
      if (br.height > 0) {
        rawRects.push({
          top: Math.max(0, br.top - wrapRect.top),
          bottom: Math.max(18, br.bottom - wrapRect.top),
          width: Math.max(1, br.width)
        });
      }
    }
    if (!rawRects.length) return [];

    rawRects.sort(function (a, b) { return a.top - b.top; });
    var merged = [];
    for (var k = 0; k < rawRects.length; k++) {
      var cur = rawRects[k];
      var last = merged.length ? merged[merged.length - 1] : null;
      if (last) {
        var overlap = Math.min(last.bottom, cur.bottom) - Math.max(last.top, cur.top);
        var minH = Math.max(1, Math.min(last.bottom - last.top, cur.bottom - cur.top));
        if (Math.abs(cur.top - last.top) <= 5 || overlap / minH > 0.5) {
          last.top = Math.min(last.top, cur.top);
          last.bottom = Math.max(last.bottom, cur.bottom);
          last.width += cur.width;
          continue;
        }
      }
      merged.push({
        top: cur.top,
        bottom: Math.max(cur.top + 16, cur.bottom),
        width: Math.max(1, cur.width)
      });
    }
    return merged;
  }

  function getCaretPositionFromClientPoint(clientX, clientY) {
    if (document.caretPositionFromPoint) {
      try {
        var pos = document.caretPositionFromPoint(clientX, clientY);
        if (pos && pos.offsetNode) return { node: pos.offsetNode, offset: pos.offset || 0 };
      } catch (_) {}
    }
    if (document.caretRangeFromPoint) {
      try {
        var rng = document.caretRangeFromPoint(clientX, clientY);
        if (rng && rng.startContainer) return { node: rng.startContainer, offset: rng.startOffset || 0 };
      } catch (_) {}
    }
    return null;
  }

  function findRawOffsetInCharMap(charMap, targetNode, targetOffset) {
    if (!charMap || !charMap.runs || !charMap.runs.length || targetNode.nodeType !== 3) return -1;
    for (var i = 0; i < charMap.runs.length; i++) {
      var r = charMap.runs[i];
      if (r.node === targetNode) {
        return Math.min(r.end, r.start + Math.max(0, targetOffset));
      }
    }
    return -1;
  }

  function getCharClientBox(charMap, idx, sharedRange) {
    var len = charMap.rawText.length;
    if (len <= 0) return null;
    var clamped = Math.max(0, Math.min(len - 1, idx));
    var p0 = resolveCharOffsetToNodePos(charMap.runs, clamped);
    var p1 = resolveCharOffsetToNodePos(charMap.runs, clamped + 1);
    if (!p0 || !p1) return null;
    try {
      sharedRange.setStart(p0.node, p0.offset);
      sharedRange.setEnd(p1.node, p1.offset);
      var rects = sharedRange.getClientRects();
      var r = rects.length ? rects[0] : sharedRange.getBoundingClientRect();
      if (r && r.height > 0) return r;
    } catch (_) {}
    return null;
  }

  function findClosestCharOffsetAtPoint(charMap, clientX, clientY) {
    if (!charMap || !charMap.rawText || !charMap.runs.length || !document.createRange) return 0;
    var n = charMap.rawText.length;
    var rng = document.createRange();
    try {
      var lo = 0;
      var hi = n - 1;
      var bestIdx = 0;
      var bestDy = Infinity;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        var box = getCharClientBox(charMap, mid, rng);
        if (!box) { lo = mid + 1; continue; }
        var dy = Math.abs(clientY - (box.top + box.bottom) * 0.5);
        if (dy < bestDy) { bestDy = dy; bestIdx = mid; }
        if (clientY < box.top - 2) hi = mid - 1;
        else if (clientY > box.bottom + 2) lo = mid + 1;
        else { bestIdx = mid; break; }
      }

      var seedBox = getCharClientBox(charMap, bestIdx, rng);
      if (!seedBox) return bestIdx;
      var seedY = (seedBox.top + seedBox.bottom) * 0.5;
      var lineStart = bestIdx;
      var lineEnd = bestIdx;
      while (lineStart > 0) {
        var lb = getCharClientBox(charMap, lineStart - 1, rng);
        if (!lb || Math.abs((lb.top + lb.bottom) * 0.5 - seedY) > seedBox.height * 0.65) break;
        lineStart--;
      }
      while (lineEnd < n - 1) {
        var rb = getCharClientBox(charMap, lineEnd + 1, rng);
        if (!rb || Math.abs((rb.top + rb.bottom) * 0.5 - seedY) > seedBox.height * 0.65) break;
        lineEnd++;
      }

      var xLo = lineStart;
      var xHi = lineEnd;
      var bestOffset = lineStart;
      var bestDx = Infinity;
      while (xLo <= xHi) {
        var xm = (xLo + xHi) >> 1;
        var xb = getCharClientBox(charMap, xm, rng);
        if (!xb) { xLo = xm + 1; continue; }
        var dLeft = Math.abs(clientX - xb.left);
        var dRight = Math.abs(clientX - xb.right);
        if (dLeft < bestDx) { bestDx = dLeft; bestOffset = xm; }
        if (dRight < bestDx) { bestDx = dRight; bestOffset = xm + 1; }
        if (clientX < xb.left) xHi = xm - 1;
        else if (clientX > xb.right) xLo = xm + 1;
        else {
          bestOffset = (clientX - xb.left) <= (xb.right - clientX) ? xm : (xm + 1);
          break;
        }
      }
      return bestOffset;
    } finally {
      try { rng.detach(); } catch (_) {}
    }
  }

  function measureCaretRect(charMap, rawOffset, wrapRect, fallbackBlock) {
    var x = 0;
    var top = fallbackBlock ? fallbackBlock.top : 0;
    var height = 22;
    if (charMap && charMap.runs.length && document.createRange) {
      var clamped = Math.max(0, Math.min(charMap.rawText.length, rawOffset));
      var pos = resolveCharOffsetToNodePos(charMap.runs, clamped);
      if (pos && pos.node && pos.node.nodeValue) {
        var rng = document.createRange();
        try {
          var len = pos.node.nodeValue.length;
          var rect = null;
          if (pos.offset < len) {
            rng.setStart(pos.node, pos.offset);
            rng.setEnd(pos.node, Math.min(len, pos.offset + 1));
            var rects = rng.getClientRects();
            rect = rects.length ? rects[0] : rng.getBoundingClientRect();
            if (rect && rect.height > 0) {
              x = rect.left - wrapRect.left;
              top = Math.max(0, rect.top - wrapRect.top);
              height = Math.max(18, rect.height);
            }
          } else if (len > 0) {
            rng.setStart(pos.node, len - 1);
            rng.setEnd(pos.node, len);
            var rects2 = rng.getClientRects();
            rect = rects2.length ? rects2[rects2.length - 1] : rng.getBoundingClientRect();
            if (rect && rect.height > 0) {
              x = rect.right - wrapRect.left;
              top = Math.max(0, rect.top - wrapRect.top);
              height = Math.max(18, rect.height);
            }
          }
        } catch (_) {}
        try { rng.detach(); } catch (_) {}
      }
    }
    return {
      x: Math.max(0, Math.round(x)),
      top: Math.max(0, Math.round(top - 2)),
      height: Math.max(20, Math.round(height + 4))
    };
  }

  root.DocHubTtsDomMapper = {
    collectReadableDomBlocks: collectReadableDomBlocks,
    buildBlockCharMap: buildBlockCharMap,
    getCharRangeRects: getCharRangeRects,
    locateCueInBlock: locateCueInBlock,
    collectBlockLineRects: collectBlockLineRects,
    getCaretPositionFromClientPoint: getCaretPositionFromClientPoint,
    findRawOffsetInCharMap: findRawOffsetInCharMap,
    findClosestCharOffsetAtPoint: findClosestCharOffsetAtPoint,
    measureCaretRect: measureCaretRect
  };
})(window);
