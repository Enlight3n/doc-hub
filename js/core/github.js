/* Doc Hub · js/github.js
 * GitHub Trees API + Blobs API 客户端，内置 IndexedDB 按 Blob SHA 永久离线缓存与同源 Token 检测
 */
(function (root) {
  'use strict';

  var DB_NAME = 'dochub_blob_cache_v1';
  var STORE_NAME = 'blobs';
  var dbPromise = null;

  function openCacheDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      try {
        var req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function (e) {
          var db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = function (e) { resolve(e.target.result); };
        req.onerror = function () { resolve(null); };
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function getCachedBlob(sha) {
    if (!sha) return null;
    var db = await openCacheDb();
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var req = tx.objectStore(STORE_NAME).get(sha);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function setCachedBlob(sha, text) {
    if (!sha) return;
    var db = await openCacheDb();
    if (!db) return;
    try {
      var tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(text, sha);
    } catch (_) {}
  }

  function safeGetStorage(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeSetStorage(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (_) {}
  }

  function decodeBase64Utf8(b64) {
    var clean = String(b64 || '').replace(/\s+/g, '');
    var bin = atob(clean);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function buildHeaders(token) {
    var h = { 'Accept': 'application/vnd.github+json' };
    if (token && token.trim()) {
      h['Authorization'] = 'Bearer ' + token.trim();
    }
    return h;
  }

  function explainStatus(status, repoLabel) {
    if (status === 401) return 'GitHub Token 无效或已过期 (401)';
    if (status === 403) return '无权访问 ' + repoLabel + ' 或触发 API 限流 (403)';
    if (status === 404) return '未找到仓库或分支 ' + repoLabel + '（请确认私有仓已创建且 Token 拥有 Contents 只读权限）';
    return 'GitHub 请求异常 (' + status + ')';
  }

  /* 单次请求拉取整仓目录树（含每个文件的精确 blob sha） */
  async function fetchRepoTree(source, globalToken) {
    var token = (source.token || globalToken || '').trim();
    var owner = (source.owner || '').trim();
    var repo = (source.repo || '').trim();
    var branch = (source.branch || 'main').trim();
    var label = owner + '/' + repo + '@' + branch;

    var url = 'https://api.github.com/repos/' +
      encodeURIComponent(owner) + '/' +
      encodeURIComponent(repo) + '/git/trees/' +
      encodeURIComponent(branch) + '?recursive=1';

    try {
      var res = await fetch(url, {
        method: 'GET',
        headers: buildHeaders(token),
        cache: 'no-store'
      });
      if (!res.ok) {
        throw new Error(explainStatus(res.status, label));
      }
      var data = await res.json();
      return Array.isArray(data.tree) ? data.tree : [];
    } catch (err) {
      throw new Error(err && err.message ? err.message : ('无法连接 GitHub API: ' + label));
    }
  }

  /* 按 blob sha 读取文件内容：命中 IndexedDB 时 0 网络耗时离线直出 */
  async function fetchBlobText(source, globalToken, sha, bypassCache) {
    if (!bypassCache && sha) {
      var hit = await getCachedBlob(sha);
      if (hit !== null) return hit;
    }
    var token = (source.token || globalToken || '').trim();
    var url = 'https://api.github.com/repos/' +
      encodeURIComponent(source.owner.trim()) + '/' +
      encodeURIComponent(source.repo.trim()) + '/git/blobs/' +
      encodeURIComponent(sha);

    try {
      var res = await fetch(url, {
        method: 'GET',
        headers: buildHeaders(token)
      });
      if (!res.ok) {
        throw new Error(explainStatus(res.status, source.owner + '/' + source.repo));
      }
      var json = await res.json();
      var text = decodeBase64Utf8(json.content || '');
      if (sha) await setCachedBlob(sha, text);
      return text;
    } catch (err) {
      throw new Error(err && err.message ? err.message : '读取 GitHub 文件 Blob 失败');
    }
  }

  function decodeBase64Bytes(b64) {
    var clean = String(b64 || '').replace(/\s+/g, '');
    var bin = atob(clean);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  /* 按 blob sha 拉取二进制音频 (.mp3 / .wav)，永久缓存至 IndexedDB，二次收听 0 流量离线秒播 */
  async function fetchBlobAudioBytes(source, globalToken, sha) {
    var cacheKey = 'bin_' + sha;
    if (sha) {
      var hit = await getCachedBlob(cacheKey);
      if (hit) return hit;
    }
    var token = (source.token || globalToken || '').trim();
    var url = 'https://api.github.com/repos/' +
      encodeURIComponent(source.owner.trim()) + '/' +
      encodeURIComponent(source.repo.trim()) + '/git/blobs/' +
      encodeURIComponent(sha);

    var headers = { 'Accept': 'application/vnd.github.raw+json' };
    if (token) headers['Authorization'] = 'Bearer ' + token;

    try {
      var res = await fetch(url, { method: 'GET', headers: headers });
      if (!res.ok) {
        throw new Error(explainStatus(res.status, source.owner + '/' + source.repo));
      }
      var ct = (res.headers.get('content-type') || '').toLowerCase();
      var bytes;
      if (ct.indexOf('application/json') !== -1) {
        var json = await res.json();
        bytes = decodeBase64Bytes(json.content || '');
      } else {
        var buf = await res.arrayBuffer();
        bytes = new Uint8Array(buf);
      }
      if (sha && bytes && bytes.byteLength > 0) {
        await setCachedBlob(cacheKey, bytes);
      }
      return bytes;
    } catch (err) {
      throw new Error(err && err.message ? err.message : '拉取章节音频失败');
    }
  }

  /* 检测同域名下是否已保存 GitHub Token 与 Owner */
  function detectSiblingIdeaPoolAuth() {
    return {
      token: safeGetStorage('gh_token', '').trim(),
      owner: safeGetStorage('gh_owner', '').trim() || 'Enlight3n'
    };
  }

  root.DocHubGitHub = {
    safeGetStorage: safeGetStorage,
    safeSetStorage: safeSetStorage,
    fetchRepoTree: fetchRepoTree,
    fetchBlobText: fetchBlobText,
    fetchBlobAudioBytes: fetchBlobAudioBytes,
    detectSiblingIdeaPoolAuth: detectSiblingIdeaPoolAuth
  };
})(window);
