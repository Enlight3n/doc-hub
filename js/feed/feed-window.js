/* Doc Sparks · js/feed/feed-window.js
 * L1 纯算法原语：10 条随机批次抽样、50 条有界双端滑动窗口与定高虚拟列表切片计算。
 * 同时兼容浏览器全局挂载 (window.DocHubFeedWindow) 与 Node (module.exports) 单测探针。
 */
(function (root) {
  'use strict';

  var BATCH_SIZE = 10;
  var MAX_WINDOW = 50;
  var CARD_PITCH = 160; // 定高卡片 148px + 垂直间距 12px

  /**
   * 部分 Fisher-Yates：仅随机交换前 want 个位置，避免为抽 10 条而洗牌整组 10,000 条。
   */
  function pickRandomSubset(arr, count) {
    var len = arr.length;
    var k = Math.min(Math.max(0, count | 0), len);
    for (var i = 0; i < k; i++) {
      var j = i + Math.floor(Math.random() * (len - i));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr.slice(0, k);
  }

  function buildKeySet(items) {
    var set = new Set();
    if (!Array.isArray(items)) return set;
    for (var i = 0; i < items.length; i++) {
      if (items[i] && items[i].key) set.add(items[i].key);
    }
    return set;
  }

  /**
   * 智能随机抽样：
   * 1. 排除 activeKeysSet（当前已在窗口中的条目）
   * 2. 优先从 visitedKeysSet 之外的未读条目随机抽取
   * 3. 未读不足时从已读但不在当前窗口的条目补齐
   * 4. 若小样本池无剩余未占条目且允许回退，则从池中除 excludeFocusKey 外随机补抽
   */
  function sampleBatch(pool, count, activeKeysSet, visitedKeysSet, excludeFocusKey) {
    var want = Math.max(0, count | 0);
    if (!Array.isArray(pool) || pool.length === 0 || want === 0) return [];

    var active = activeKeysSet instanceof Set ? activeKeysSet : new Set();
    var visited = visitedKeysSet instanceof Set ? visitedKeysSet : new Set();
    var freshUnread = [];
    var freshRead = [];

    for (var i = 0; i < pool.length; i++) {
      var it = pool[i];
      if (!it || !it.key || active.has(it.key)) continue;
      if (visited.has(it.key)) freshRead.push(it);
      else freshUnread.push(it);
    }

    var picked = pickRandomSubset(freshUnread, want);

    if (picked.length < want && freshRead.length > 0) {
      var need = want - picked.length;
      var readPicked = pickRandomSubset(freshRead, need);
      for (var r = 0; r < readPicked.length; r++) {
        picked.push(readPicked[r]);
      }
    }

    // 小样本库兜底：窗口已把所有条目都装下时，允许重新抽非当前焦点条目，避免滑动卡死
    if (picked.length === 0 && excludeFocusKey !== undefined) {
      var fallback = [];
      for (var k = 0; k < pool.length; k++) {
        if (pool[k] && pool[k].key && pool[k].key !== excludeFocusKey) {
          fallback.push(pool[k]);
        }
      }
      if (fallback.length === 0) fallback = pool.slice();
      picked = pickRandomSubset(fallback, want);
    }

    return picked;
  }

  function createInitialWindow(pool, visitedKeysSet) {
    var items = sampleBatch(pool, BATCH_SIZE, new Set(), visitedKeysSet);
    return {
      items: items,
      cursor: 0,
      added: items
    };
  }

  /**
   * 列表态/详情态共用：尾部追加新一批 10 条，超出 MAX_WINDOW (50) 时淘汰头部最老条目。
   */
  function appendNextBatch(windowItems, cursor, pool, visitedKeysSet) {
    var base = Array.isArray(windowItems) ? windowItems.slice() : [];
    var activeSet = buildKeySet(base);
    var focusKey = (cursor >= 0 && cursor < base.length && base[cursor]) ? base[cursor].key : '';
    var batch = sampleBatch(pool, BATCH_SIZE, activeSet, visitedKeysSet, focusKey);

    if (batch.length === 0) {
      return {
        items: base,
        added: [],
        removedHeadCount: 0,
        cursor: Math.max(0, Math.min(cursor, base.length - 1))
      };
    }

    var combined = base.concat(batch);
    var removedHeadCount = 0;
    if (combined.length > MAX_WINDOW) {
      removedHeadCount = combined.length - MAX_WINDOW;
      combined = combined.slice(removedHeadCount);
    }

    return {
      items: combined,
      added: batch,
      removedHeadCount: removedHeadCount,
      cursor: Math.max(0, cursor - removedHeadCount)
    };
  }

  /**
   * 详情页左右滑状态机：
   * - dir === 1（左滑下一条）：中间直接前进；到末尾再滑自动追加 10 条并落到新一批第 1 条
   * - dir === -1（右滑上一条）：中间沿窗口回退（最多 50 条）；退到头部 index 0 再滑随机随出 1 条插到头部
   */
  function stepDetailCursor(windowItems, cursor, dir, pool, visitedKeysSet) {
    var base = Array.isArray(windowItems) ? windowItems.slice() : [];
    if (base.length === 0) {
      var init = createInitialWindow(pool, visitedKeysSet);
      return {
        items: init.items,
        cursor: 0,
        added: init.items,
        removedHeadCount: 0,
        removedTailCount: 0,
        action: init.items.length ? 'append-batch' : 'none'
      };
    }

    var cur = Math.max(0, Math.min(cursor | 0, base.length - 1));

    if (dir > 0) {
      if (cur + 1 < base.length) {
        return {
          items: base,
          cursor: cur + 1,
          added: [],
          removedHeadCount: 0,
          removedTailCount: 0,
          action: 'next'
        };
      }
      var oldLen = base.length;
      var appended = appendNextBatch(base, cur, pool, visitedKeysSet);
      if (appended.added.length === 0) {
        return {
          items: base,
          cursor: cur,
          added: [],
          removedHeadCount: 0,
          removedTailCount: 0,
          action: 'none'
        };
      }
      var nextIdx = Math.min(appended.items.length - 1, Math.max(0, oldLen - appended.removedHeadCount));
      return {
        items: appended.items,
        cursor: nextIdx,
        added: appended.added,
        removedHeadCount: appended.removedHeadCount,
        removedTailCount: 0,
        action: 'append-batch'
      };
    }

    if (dir < 0) {
      if (cur - 1 >= 0) {
        return {
          items: base,
          cursor: cur - 1,
          added: [],
          removedHeadCount: 0,
          removedTailCount: 0,
          action: 'prev'
        };
      }
      var activeSet = buildKeySet(base);
      var pickedOne = sampleBatch(pool, 1, activeSet, visitedKeysSet, base[0] ? base[0].key : '');
      if (pickedOne.length === 0) {
        return {
          items: base,
          cursor: 0,
          added: [],
          removedHeadCount: 0,
          removedTailCount: 0,
          action: 'none'
        };
      }
      var prepended = [pickedOne[0]].concat(base);
      var removedTailCount = 0;
      if (prepended.length > MAX_WINDOW) {
        removedTailCount = prepended.length - MAX_WINDOW;
        prepended = prepended.slice(0, MAX_WINDOW);
      }
      return {
        items: prepended,
        cursor: 0,
        added: [pickedOne[0]],
        removedHeadCount: 0,
        removedTailCount: removedTailCount,
        action: 'prepend-random'
      };
    }

    return {
      items: base,
      cursor: cur,
      added: [],
      removedHeadCount: 0,
      removedTailCount: 0,
      action: 'none'
    };
  }

  /**
   * 定高虚拟列表切片计算（O(1) 无回流）。
   */
  function computeVirtualSlice(totalCount, scrollTop, viewportHeight, pitch, overscan) {
    var total = Math.max(0, totalCount | 0);
    var p = pitch > 0 ? pitch : CARD_PITCH;
    var ov = overscan === undefined ? 4 : Math.max(0, overscan | 0);
    var top = Math.max(0, Number(scrollTop) || 0);
    var vh = Math.max(0, Number(viewportHeight) || 800);

    var totalHeight = total * p;
    if (total === 0) {
      return { startIdx: 0, endIdx: 0, offsetY: 0, totalHeight: 0 };
    }
    var startIdx = Math.max(0, Math.floor(top / p) - ov);
    var visibleCount = Math.ceil(vh / p) + ov * 2;
    var endIdx = Math.min(total, startIdx + visibleCount);
    return {
      startIdx: startIdx,
      endIdx: endIdx,
      offsetY: startIdx * p,
      totalHeight: totalHeight
    };
  }

  var api = {
    BATCH_SIZE: BATCH_SIZE,
    MAX_WINDOW: MAX_WINDOW,
    CARD_PITCH: CARD_PITCH,
    sampleBatch: sampleBatch,
    createInitialWindow: createInitialWindow,
    appendNextBatch: appendNextBatch,
    stepDetailCursor: stepDetailCursor,
    computeVirtualSlice: computeVirtualSlice
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DocHubFeedWindow = api;
  }
})(typeof window !== 'undefined' ? window : null);
