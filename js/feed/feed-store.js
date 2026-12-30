/* Doc Sparks · js/feed/feed-store.js
 * L1 数据与摘要原语：收藏、浏览历史 LRU、作用域偏好、候选池扫描及 Markdown 标题/正文摘要提取。
 */
(function (root) {
  'use strict';

  var Store = root.DocHubStore;
  var Parser = root.DocHubParser;

  var STORAGE_STARS = 'dochub_sparks_stars_v1';
  var STORAGE_HISTORY = 'dochub_sparks_history_v1';
  var STORAGE_SCOPE = 'dochub_sparks_scope_v1';

  var MAX_STARS = 2000;
  var MAX_HISTORY = 500;
  var SNIPPET_LEN = 115;

  function safeReadJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeWriteJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      // 超出 localStorage 配额时做轻量裁剪重试
      if (Array.isArray(value) && value.length > 50) {
        try { localStorage.setItem(key, JSON.stringify(value.slice(0, Math.floor(value.length * 0.7)))); } catch (_) {}
      }
    }
  }

  function makeItemKey(ws, relPath) {
    var cleanPath = Parser ? Parser.normalizePath(relPath) : String(relPath || '');
    if (ws && ws.kind === 'github') {
      return 'gh:' + String(ws.owner || '').toLowerCase() + '/' + String(ws.repo || '').toLowerCase() + '::' + cleanPath;
    }
    return (ws ? ws.kind : 'local') + ':' + String(ws ? (ws.repo || ws.name || '') : '') + '::' + cleanPath;
  }

  function toSnapshot(item, tsOverride) {
    return {
      key: item.key,
      wsId: item.wsId || (item.ws ? item.ws.id : ''),
      wsName: item.wsName || (item.ws ? item.ws.name : ''),
      bookId: item.bookId || (item.book ? item.book.id : ''),
      bookName: item.bookName || (item.book ? item.book.name : ''),
      bookSubpath: item.bookSubpath !== undefined ? item.bookSubpath : (item.book ? item.book.subpath : ''),
      path: item.path,
      route: item.route,
      sha: item.sha || (item.node ? item.node.sha : ''),
      title: item.title || item.fallbackTitle || '未命名条目',
      snippet: item.snippet || '',
      readMin: item.readMin || 1,
      hasAudio: Boolean(item.hasAudio || item.audioEntry),
      ts: tsOverride || Date.now()
    };
  }

  /* ---------------- 收藏、历史与作用域 ---------------- */

  function loadStars() {
    var arr = safeReadJson(STORAGE_STARS, []);
    return Array.isArray(arr) ? arr : [];
  }

  function saveStars(list) {
    safeWriteJson(STORAGE_STARS, (list || []).slice(0, MAX_STARS));
  }

  function buildStarMap(list) {
    var map = Object.create(null);
    (list || []).forEach(function (it) {
      if (it && it.key) map[it.key] = true;
    });
    return map;
  }

  function toggleStar(itemSnapshot) {
    var list = loadStars();
    var idx = list.findIndex(function (x) { return x && x.key === itemSnapshot.key; });
    var starred = false;
    if (idx !== -1) {
      list.splice(idx, 1);
      starred = false;
    } else {
      list.unshift(toSnapshot(itemSnapshot, Date.now()));
      if (list.length > MAX_STARS) list = list.slice(0, MAX_STARS);
      starred = true;
    }
    saveStars(list);
    return { list: list, starred: starred };
  }

  function loadHistory() {
    var arr = safeReadJson(STORAGE_HISTORY, []);
    return Array.isArray(arr) ? arr : [];
  }

  function recordHistory(itemSnapshot) {
    if (!itemSnapshot || !itemSnapshot.key) return loadHistory();
    var list = loadHistory().filter(function (x) { return x && x.key !== itemSnapshot.key; });
    list.unshift(toSnapshot(itemSnapshot, Date.now()));
    if (list.length > MAX_HISTORY) list = list.slice(0, MAX_HISTORY);
    safeWriteJson(STORAGE_HISTORY, list);
    return list;
  }

  function clearHistory() {
    safeWriteJson(STORAGE_HISTORY, []);
    return [];
  }

  function buildVisitedSet(historyList) {
    var set = new Set();
    (historyList || []).forEach(function (it) {
      if (it && it.key) set.add(it.key);
    });
    return set;
  }

  function getSavedScope() {
    try { return localStorage.getItem(STORAGE_SCOPE) || 'all'; } catch (_) { return 'all'; }
  }

  function setSavedScope(scope) {
    try { localStorage.setItem(STORAGE_SCOPE, scope || 'all'); } catch (_) {}
  }

  /* ---------------- 路径美化与标题/摘要提取 ---------------- */

  function humanizeFileTitle(relPath) {
    var segs = String(relPath || '').split('/').filter(Boolean);
    var file = segs[segs.length - 1] || '未命名';
    file = file.replace(/\.md$/i, '');
    if (/^(?:index|readme)$/i.test(file) && segs.length > 1) {
      file = segs[segs.length - 2];
    }
    var cleaned = file.replace(/^@+\s*/, '').replace(/^\d+[-_.\s]+/, '').replace(/[-_]+/g, ' ').trim();
    return cleaned || file.replace(/^@+\s*/, '') || file;
  }

  function parseFrontmatterField(rawMd, fieldName) {
    var text = String(rawMd || '').replace(/\r\n/g, '\n');
    if (!text.startsWith('---\n')) return '';
    var endIdx = text.indexOf('\n---\n', 4);
    if (endIdx === -1) return '';
    var yaml = text.slice(4, endIdx);
    var re = new RegExp('^\\s*' + fieldName + '\\s*:\\s*["\']?([^"\'\\n]+)["\']?', 'm');
    var m = yaml.match(re);
    return m ? m[1].trim() : '';
  }

  function stripMarkdownForSnippet(mdBody) {
    var s = String(mdBody || '');
    s = s.replace(/```[\s\S]*?```/g, ' ');
    s = s.replace(/~~~[\s\S]*?~~~/g, ' ');
    s = s.replace(/\$\$[\s\S]*?\$\$/g, ' ');
    s = s.replace(/^\s*:::.*$/gm, ' ');
    s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/<[^>]+>/g, ' ');
    s = s.replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, ' ');
    s = s.replace(/\|/g, ' ');
    s = s.replace(/^\s*#{1,6}\s+.*$/gm, ' ');
    s = s.replace(/^\s*>\s?/gm, '');
    s = s.replace(/^\s*[-*+]\s+/gm, '');
    s = s.replace(/^\s*\d+\.\s+/gm, '');
    s = s.replace(/`([^`]+)`/g, '$1');
    s = s.replace(/[*_~]+/g, '');
    s = s.replace(/\$[^$]+\$/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  function extractTitleAndSnippet(rawMd, fallbackTitle) {
    var normalized = String(rawMd || '').replace(/\r\n/g, '\n');
    var fmTitle = parseFrontmatterField(normalized, 'title');
    var fmHook = parseFrontmatterField(normalized, 'hook') || parseFrontmatterField(normalized, 'description');

    var extracted = Parser ? Parser.extractFrontmatter(normalized) : { body: normalized };
    var body = extracted.body || normalized;

    var h1Match = body.match(/^\s*#\s+(.+)$/m);
    var h2Match = body.match(/^\s*##\s+(.+)$/m);
    var rawHeading = fmTitle || (h1Match && h1Match[1]) || (h2Match && h2Match[1]) || fallbackTitle || '未命名';
    var title = String(rawHeading).replace(/`([^`]+)`/g, '$1').replace(/[*_~]+/g, '').replace(/<[^>]+>/g, '').trim();

    var cleanBody = stripMarkdownForSnippet(body);
    var snippetSource = fmHook || cleanBody;
    var snippet = snippetSource.length > SNIPPET_LEN
      ? (snippetSource.slice(0, SNIPPET_LEN).trim() + '…')
      : snippetSource;
    if (!snippet) snippet = '点击展开完整内容阅读。';

    var readMin = Math.max(1, Math.round(cleanBody.length / 450));
    return {
      title: title || fallbackTitle || '未命名',
      snippet: snippet,
      readMin: readMin
    };
  }

  /* ---------------- 独立 @ 目录规则与候选池扫描 ---------------- */

  function stripAt(str) {
    return Parser && Parser.stripAtPrefix ? Parser.stripAtPrefix(str) : String(str || '').replace(/^@+\s*/, '');
  }

  function hasAt(str) {
    return Parser && Parser.hasAtPrefix ? Parser.hasAtPrefix(str) : /^@/.test(String(str || '').trim());
  }

  function isSparksWorkspace(ws) {
    if (!ws) return false;
    if (hasAt(ws.name) || hasAt(ws.repo)) return true;
    var rootSegs = String(ws.rootSubpath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    for (var i = 0; i < rootSegs.length; i++) {
      if (hasAt(rootSegs[i])) return true;
    }
    return false;
  }

  /**
   * 独立判定某个 .md 文件是否属于 Sparks（不依赖 Doc Hub 的 ws.books 列表）：
   * - 书架本身以 @ 开头：纳入书架下所有非忽略目录/文件
   * - 书架未以 @ 开头：仅当目录路径中存在至少一个以 @ 开头的目录段时才纳入
   */
  function resolveSparksGroup(ws, filePath, wsIsAt) {
    var normPath = Parser ? Parser.normalizePath(filePath) : String(filePath || '');
    var segs = normPath.split('/').filter(Boolean);
    if (!segs.length) return null;
    var dirSegs = segs.slice(0, -1);

    for (var i = 0; i < dirSegs.length; i++) {
      if (Parser && Parser.isIgnoredSegment && Parser.isIgnoredSegment(dirSegs[i])) {
        return null;
      }
    }

    var firstAtIdx = -1;
    for (var j = 0; j < dirSegs.length; j++) {
      if (hasAt(dirSegs[j])) {
        firstAtIdx = j;
        break;
      }
    }

    if (firstAtIdx !== -1) {
      var groupEnd = firstAtIdx;
      while (groupEnd + 1 < dirSegs.length && hasAt(dirSegs[groupEnd + 1])) {
        groupEnd++;
      }
      var groupSubpath = dirSegs.slice(0, groupEnd + 1).join('/');
      var groupName = stripAt(dirSegs[groupEnd]);
      var relInGroup = segs.slice(groupEnd + 1).join('/');
      return {
        groupId: groupSubpath,
        groupSubpath: groupSubpath,
        groupName: groupName,
        relInGroup: relInGroup
      };
    }

    if (wsIsAt) {
      var topSub = dirSegs.length > 0 ? dirSegs[0] : '';
      var displayName = topSub ? stripAt(topSub) : stripAt(ws.name || ws.repo);
      return {
        groupId: topSub || '__root__',
        groupSubpath: topSub,
        groupName: displayName,
        relInGroup: topSub ? segs.slice(1).join('/') : segs.join('/')
      };
    }

    return null;
  }

  /**
   * 单趟遍历 tree 为所有包含 _audio/ 的分组建立音频映射，复杂度 O(T) 而非 O(G * T)。
   */
  function buildAllAudioMaps(tree) {
    var byPrefix = Object.create(null);
    var marker = '_audio/';
    for (var i = 0; i < tree.length; i++) {
      var n = tree[i];
      if (!n || n.type !== 'blob') continue;
      var p = n.path;
      var idx = p.indexOf(marker);
      if (idx === -1) continue;
      if (idx > 0 && p.charCodeAt(idx - 1) !== 47 /* '/' */) continue;

      var subPrefix = p.slice(0, idx);
      var aRel = p.slice(idx + marker.length);
      var isMeta = /\.meta\.json$/i.test(aRel);
      var extMatch = isMeta ? null : aRel.match(/\.(mp3|wav|m4a|ogg)$/i);
      if (!isMeta && !extMatch) continue;

      var entry = byPrefix[subPrefix];
      if (!entry) {
        entry = { audioMap: Object.create(null), audioMetaMap: Object.create(null) };
        byPrefix[subPrefix] = entry;
      }
      if (isMeta) {
        entry.audioMetaMap[Parser.normalizeRouteLink('/' + aRel.replace(/\.meta\.json$/i, ''))] = n;
      } else {
        var ext = extMatch[1].toLowerCase();
        var routeKey = Parser.normalizeRouteLink('/' + aRel.replace(/\.(?:mp3|wav|m4a|ogg)$/i, ''));
        var mime = ext === 'wav' ? 'audio/wav' : (ext === 'm4a' ? 'audio/mp4' : (ext === 'ogg' ? 'audio/ogg' : 'audio/mpeg'));
        if (!entry.audioMap[routeKey] || ext === 'mp3') {
          entry.audioMap[routeKey] = { node: n, mime: mime, ext: ext };
        }
      }
    }
    return byPrefix;
  }

  var EMPTY_AUDIO_MAPS = { audioMap: Object.create(null), audioMetaMap: Object.create(null) };

  function filterByScope(items, scope) {
    if (!Array.isArray(items) || !items.length) return [];
    if (!scope || scope === 'all') return items.slice();
    return items.filter(function (it) {
      return matchesScope(scope, it.wsId, it.groupId);
    });
  }

  function matchesScope(scope, wsId, groupId) {
    if (!scope || scope === 'all') return true;
    if (scope.indexOf('ws:') === 0) return wsId === scope.slice(3);
    if (scope.indexOf('group:') === 0) {
      var rest = scope.slice(6);
      var sep = rest.indexOf('::');
      if (sep === -1) return true;
      return wsId === rest.slice(0, sep) && groupId === rest.slice(sep + 2);
    }
    return true;
  }

  async function scanCandidatePool(workspaces, globalToken, fsHandlesMap, scope) {
    var allItems = [];
    var sources = [];
    var skippedFs = [];
    var errors = [];
    var handles = fsHandlesMap || {};

    for (var w = 0; w < workspaces.length; w++) {
      var ws = workspaces[w];
      var cleanWsName = stripAt(ws.name || ws.repo || '');

      if (ws.kind === 'github' && !(ws.token || globalToken || '').trim()) {
        errors.push({ wsName: cleanWsName, message: '缺少 GitHub Token，已跳过' });
        continue;
      }

      try {
        var tree = await Store.fetchWorkspaceTree(ws, globalToken, handles[ws.id] || null);
        var treeMap = Object.create(null);
        for (var t = 0; t < tree.length; t++) {
          if (tree[t].type === 'blob') treeMap[tree[t].path] = tree[t];
        }

        var wsIsAt = isSparksWorkspace(ws);
        var grouped = Object.create(null);
        var groupMeta = Object.create(null);
        var audioByPrefix = buildAllAudioMaps(tree);

        for (var i = 0; i < tree.length; i++) {
          var node = tree[i];
          if (node.type !== 'blob' || !/\.md$/i.test(node.path)) continue;
          var grp = resolveSparksGroup(ws, node.path, wsIsAt);
          if (!grp) continue;

          if (!grouped[grp.groupId]) {
            grouped[grp.groupId] = [];
            groupMeta[grp.groupId] = grp;
          }
          grouped[grp.groupId].push({ node: node, relInBook: grp.relInGroup });
        }

        var groupIds = Object.keys(grouped).sort();
        if (!groupIds.length) continue;

        var sourceGroups = [];
        for (var b = 0; b < groupIds.length; b++) {
          var gId = groupIds[b];
          var entries = grouped[gId];
          var gm = groupMeta[gId];
          var hasNonIndex = entries.some(function (e) {
            return !/^(?:index|readme)\.md$/i.test(e.relInBook);
          });
          var subPrefix = gm.groupSubpath ? (gm.groupSubpath + '/') : '';
          var audioMaps = audioByPrefix[subPrefix] || EMPTY_AUDIO_MAPS;
          var addedCount = 0;

          var syntheticBook = {
            id: ws.id + '_sp_' + gm.groupId,
            name: gm.groupName,
            subpath: gm.groupSubpath,
            accent: 'amber'
          };

          for (var j = 0; j < entries.length; j++) {
            var ent = entries[j];
            if (hasNonIndex && /^(?:index|readme)\.md$/i.test(ent.relInBook)) continue;

            var route = Parser.normalizeRouteLink('/' + ent.relInBook.replace(/\.md$/i, ''));
            var fallbackTitle = humanizeFileTitle(ent.relInBook);
            var audioEntry = audioMaps.audioMap[route] || null;
            var audioMetaNode = audioMaps.audioMetaMap[route] || null;

            addedCount++;
            allItems.push({
              key: makeItemKey(ws, ent.node.path),
              wsId: ws.id,
              wsName: cleanWsName,
              groupId: gm.groupId,
              bookId: syntheticBook.id,
              bookName: gm.groupName,
              bookSubpath: gm.groupSubpath,
              path: ent.node.path,
              route: route,
              sha: ent.node.sha || ent.node.path,
              fallbackTitle: fallbackTitle,
              title: fallbackTitle,
              snippet: '',
              readMin: 1,
              hasAudio: Boolean(audioEntry),
              hydrated: false,
              // 运行时对象（序列化时由 toSnapshot 剥离）
              ws: ws,
              book: syntheticBook,
              node: ent.node,
              tree: tree,
              treeMap: treeMap,
              audioEntry: audioEntry,
              audioMetaNode: audioMetaNode
            });
          }

          if (addedCount > 0) {
            sourceGroups.push({
              id: gm.groupId,
              name: gm.groupName,
              subpath: gm.groupSubpath,
              count: addedCount
            });
          }
        }

        if (sourceGroups.length > 0) {
          sources.push({
            wsId: ws.id,
            wsName: cleanWsName,
            kind: ws.kind,
            totalCount: sourceGroups.reduce(function (acc, g) { return acc + g.count; }, 0),
            groups: sourceGroups
          });
        }
      } catch (err) {
        if (err && (err.code === 'FS_PERMISSION_REQUIRED' || err.code === 'FS_HANDLE_MISSING')) {
          skippedFs.push(ws);
        } else {
          errors.push({ wsName: cleanWsName, message: err && err.message ? err.message : String(err) });
        }
      }
    }

    var pool = filterByScope(allItems, scope);

    return {
      allItems: allItems,
      pool: pool,
      sources: sources,
      skippedFs: skippedFs,
      errors: errors
    };
  }

  async function hydrateOne(item, globalToken, fsHandlesMap) {
    if (!item || item.hydrated || !item.ws || !item.node) return item;
    try {
      var fsHandle = (fsHandlesMap && fsHandlesMap[item.ws.id]) || null;
      var rawMd = await Store.fetchWorkspaceFileText(item.ws, item.node, globalToken, fsHandle, false);
      var meta = extractTitleAndSnippet(rawMd, item.fallbackTitle);
      item.title = meta.title;
      item.snippet = meta.snippet;
      item.readMin = meta.readMin;
      item.rawMdCache = rawMd;
      item.hydrated = true;
    } catch (_) {
      item.snippet = '点击尝试读取全文…';
      item.hydrated = true;
    }
    return item;
  }

  async function hydrateItems(items, globalToken, fsHandlesMap) {
    if (!Array.isArray(items) || !items.length) return items;
    var tasks = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i] && !items[i].hydrated) {
        tasks.push(hydrateOne(items[i], globalToken, fsHandlesMap));
      }
    }
    if (tasks.length) await Promise.all(tasks);
    return items;
  }

  root.DocHubFeedStore = {
    makeItemKey: makeItemKey,
    toSnapshot: toSnapshot,
    loadStars: loadStars,
    saveStars: saveStars,
    buildStarMap: buildStarMap,
    toggleStar: toggleStar,
    loadHistory: loadHistory,
    recordHistory: recordHistory,
    clearHistory: clearHistory,
    buildVisitedSet: buildVisitedSet,
    getSavedScope: getSavedScope,
    setSavedScope: setSavedScope,
    extractTitleAndSnippet: extractTitleAndSnippet,
    matchesScope: matchesScope,
    filterByScope: filterByScope,
    buildAllAudioMaps: buildAllAudioMaps,
    scanCandidatePool: scanCandidatePool,
    hydrateOne: hydrateOne,
    hydrateItems: hydrateItems
  };
})(window);
