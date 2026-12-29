/* Doc Hub · js/parser.js
 * VitePress config.mts 零构建解析器、子书自动扫描器、YAML Frontmatter 解析与保留 Vue 组件绑定的 Markdown 编译器
 */
(function (root) {
  'use strict';

  function normalizePath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  }

  function hasAtPrefix(str) {
    return /^@/.test(String(str || '').trim());
  }

  function stripAtPrefix(str) {
    var s = String(str || '').trim();
    var stripped = s.replace(/^@+\s*/, '');
    return stripped || s;
  }

  var IGNORED_DIR_NAMES = {
    '.vitepress': 1, 'node_modules': 1, '_archive': 1, '_shared': 1,
    '_audio': 1, 'tools': 1, 'scripts': 1, 'assets': 1, 'images': 1, 'public': 1, '.git': 1
  };

  /* Unity 风格路径忽略规则：任意段以 '.' 开头或以 '~' 结尾（显式豁免 docs~ / Documentation~ 文档根），或命中系统保留目录名 */
  function isIgnoredSegment(seg) {
    if (!seg) return false;
    if (seg.charAt(0) === '.') return true;
    if (seg.charAt(seg.length - 1) === '~' && !/^(?:docs|documentation)~$/i.test(seg)) return true;
    return Boolean(IGNORED_DIR_NAMES[seg]);
  }

  function isIgnoredPath(relPath) {
    var parts = String(relPath || '').replace(/\\/g, '/').split('/');
    for (var i = 0; i < parts.length; i++) {
      if (isIgnoredSegment(parts[i])) return true;
    }
    return false;
  }

  /* 从书籍 subpath 提取所属一级书架原始目录名（单层平铺书或 Unity docs~ 直属子书返回空串 ''） */
  function extractShelfRaw(subpath, rootSubpath) {
    var normSub = normalizePath(subpath);
    var normRoot = normalizePath(rootSubpath);
    var rel = normSub;
    if (normRoot && rel.indexOf(normRoot + '/') === 0) {
      rel = rel.slice(normRoot.length + 1);
    } else if (normRoot && rel === normRoot) {
      return '';
    }
    if (!rel) return '';
    var parts = rel.split('/');
    if (parts.length <= 1) return '';
    if (/^(?:docs|documentation)~$/i.test(parts[0])) {
      return parts.length >= 3 ? parts[1] : '';
    }
    if (/^assets$/i.test(parts[0]) && /^docs~$/i.test(parts[1] || '')) {
      return parts.length >= 4 ? parts[2] : '';
    }
    return parts[0];
  }

  /* 去掉书架目录前的排序编号前缀（如 '01-运行时' -> '运行时'），用于界面干净展示 */
  function formatShelfLabel(shelfRaw) {
    var s = String(shelfRaw || '').trim();
    if (!s) return '';
    return s.replace(/^\d+\s*[-_.]\s*/, '').trim() || s;
  }

  /* 扫描汇总仓或工程文档目录（支持可选 rootSubpath，例如 docs 或 Docs~），两级发现：
   * 1) 所有含 .vitepress/config.* 的独立 VitePress 子书（自动排除 rootSubpath 下 '.' 开头或 '~' 结尾的目录）
   * 2) 该目录下尚未被 VitePress 子书覆盖、且直接/间接含 .md 的子文件夹（支持两级书架分类父目录）
   * 同时零额外请求统计每本书的正文篇数 (docCount) 与离线音频数 (audioCount) */
  function countBookAssetsInTree(tree, bookSubpath) {
    var prefix = normalizePath(bookSubpath);
    var pfx = prefix ? (prefix + '/') : '';
    var totalMd = 0;
    var chapterMd = 0;
    var audioStems = {};

    for (var i = 0; i < tree.length; i++) {
      var n = tree[i];
      if (n.type !== 'blob') continue;
      if (pfx && n.path.indexOf(pfx) !== 0) continue;
      var rel = pfx ? n.path.slice(pfx.length) : n.path;
      if (!rel) continue;

      if (rel.indexOf('_audio/') === 0 && /\.(?:mp3|m4a|ogg|wav)$/i.test(rel)) {
        var stem = rel.slice(7).replace(/\.(?:mp3|m4a|ogg|wav)$/i, '');
        if (stem && !/^index$/i.test(stem)) audioStems[stem] = 1;
        continue;
      }

      if (!/\.md$/i.test(rel) || isIgnoredPath(rel)) continue;
      totalMd++;
      var baseName = rel.split('/').pop();
      if (!/^(?:index|readme|writing_guide|queue_.*)\.md$/i.test(baseName)) {
        chapterMd++;
      }
    }

    return {
      docCount: chapterMd > 0 ? chapterMd : totalMd,
      audioCount: Object.keys(audioStems).length
    };
  }

  function discoverSubBooksInTree(tree, owner, repo, branch, rootSubpath) {
    var discovered = [];
    var coveredPrefixes = [];
    var shelfDirSet = {};
    var normRoot = normalizePath(rootSubpath);
    var rootPrefix = normRoot ? (normRoot + '/') : '';
    var defaultGroup = normRoot ? (repo + '/' + normRoot) : repo;
    var accentCycle = ['cobalt', 'emerald', 'amber', 'violet'];

    function pickAccent(name, idx, shelfRaw) {
      var ctx = (shelfRaw ? (shelfRaw + ' ') : '') + (name || '');
      if (/运行时|虚拟机|编译|热更|JIT|Lua|VM/i.test(ctx)) return 'violet';
      if (/GPU|渲染|图形|着色|视觉|后处理|特效|Shader|Render/i.test(ctx)) return 'cobalt';
      if (/设计|行业|典籍|文史|专题|Archive|Notes|模块|modules/i.test(ctx)) return 'amber';
      if (/ECS|线程|Core|架构|战斗|动画|联机|世界|UI|Arch/i.test(ctx)) return 'emerald';
      return accentCycle[idx % accentCycle.length];
    }

    function friendlyBookTitle(rawName) {
      var clean = stripAtPrefix(rawName);
      if (/^modules$/i.test(clean)) return '模块导读';
      return clean;
    }

    var configFiles = tree.filter(function (n) {
      if (n.type !== 'blob') return false;
      if (rootPrefix && n.path.indexOf(rootPrefix) !== 0) return false;
      if (!/(?:^|\/)\.vitepress\/config\.(?:mts|ts|mjs|js)$/.test(n.path)) return false;
      var bookPrefix = n.path.replace(/\/?\.vitepress\/config\.(?:mts|ts|mjs|js)$/, '');
      var relPrefix = rootPrefix ? bookPrefix.slice(rootPrefix.length) : bookPrefix;
      return !isIgnoredPath(relPrefix);
    }).sort(function (a, b) {
      return a.path.localeCompare(b.path, 'zh-CN', { numeric: true });
    });

    configFiles.forEach(function (cf, idx) {
      var prefix = cf.path.replace(/\/?\.vitepress\/config\.(?:mts|ts|mjs|js)$/, '');
      var displayName = friendlyBookTitle(prefix ? prefix.split('/').pop() : repo);
      var shelfRaw = extractShelfRaw(prefix, normRoot);
      if (shelfRaw) shelfDirSet[shelfRaw] = true;
      coveredPrefixes.push(prefix ? (prefix + '/') : '');
      var counts = countBookAssetsInTree(tree, prefix);
      discovered.push({
        id: 'src_' + repo + '_' + (prefix || 'root').replace(/[^\w\-]/g, '_') + '_' + Date.now().toString(36) + idx,
        name: displayName,
        description: '',
        docCount: counts.docCount,
        audioCount: counts.audioCount,
        configNode: cf,
        group: defaultGroup,
        owner: owner,
        repo: repo,
        branch: branch || 'main',
        subpath: prefix,
        accent: pickAccent(displayName, idx, shelfRaw)
      });
    });

    // 二级扫描：rootSubpath 下未被覆盖的纯 Markdown 子书（若一级目录是已知书架或纯分类父目录，则下钻一级拆为子书）
    var topDirDirectMd = {};
    var topDirSubChildren = {};
    var directBookSet = {};
    var hasRootMd = false;

    tree.forEach(function (n) {
      if (n.type !== 'blob' || !/\.md$/i.test(n.path)) return;
      if (rootPrefix && n.path.indexOf(rootPrefix) !== 0) return;
      var alreadyCovered = coveredPrefixes.some(function (cp) {
        return cp === '' || n.path.indexOf(cp) === 0;
      });
      if (alreadyCovered) return;
      var rel = rootPrefix ? n.path.slice(rootPrefix.length) : n.path;
      if (isIgnoredPath(rel)) return;
      var parts = rel.split('/');
      if (parts.length === 1) {
        hasRootMd = true;
        return;
      }
      var topDir = parts[0];
      if (!topDir) return;
      if (/^(?:docs|documentation)~$/i.test(topDir) && parts.length >= 3 && parts[1]) {
        directBookSet[topDir + '/' + parts[1]] = true;
        return;
      }
      if (/^assets$/i.test(topDir) && parts.length >= 4 && /^docs~$/i.test(parts[1]) && parts[2]) {
        directBookSet[topDir + '/' + parts[1] + '/' + parts[2]] = true;
        return;
      }
      if (parts.length === 2) {
        topDirDirectMd[topDir] = true;
      } else if (parts.length >= 3 && parts[1]) {
        if (!topDirSubChildren[topDir]) topDirSubChildren[topDir] = {};
        topDirSubChildren[topDir][parts[1]] = true;
      }
    });

    Object.keys(topDirDirectMd).forEach(function (td) {
      directBookSet[td] = true;
    });
    Object.keys(topDirSubChildren).forEach(function (td) {
      if (topDirDirectMd[td]) return;
      if (shelfDirSet[td] || /^\d+\s*[-_.]/.test(td)) {
        Object.keys(topDirSubChildren[td]).forEach(function (child) {
          directBookSet[td + '/' + child] = true;
        });
      } else {
        directBookSet[td] = true;
      }
    });

    var subDirs = Object.keys(directBookSet).sort(function (a, b) {
      return a.localeCompare(b, 'zh-CN', { numeric: true });
    });
    subDirs.forEach(function (dirName, idx) {
      var fullSub = normRoot ? (normRoot + '/' + dirName) : dirName;
      var shortTitle = friendlyBookTitle(dirName.split('/').pop() || dirName);
      var shelfRaw = extractShelfRaw(fullSub, normRoot);
      var counts = countBookAssetsInTree(tree, fullSub);
      discovered.push({
        id: 'src_' + repo + '_' + fullSub.replace(/[^\w\-]/g, '_') + '_' + Date.now().toString(36) + '_f' + idx,
        name: shortTitle,
        description: '',
        docCount: counts.docCount,
        audioCount: counts.audioCount,
        group: defaultGroup,
        owner: owner,
        repo: repo,
        branch: branch || 'main',
        subpath: fullSub,
        accent: pickAccent(shortTitle, configFiles.length + idx, shelfRaw)
      });
    });

    // 如果没有子书但根目录本身有 md 文件，则按整目录挂载
    if (!discovered.length && hasRootMd) {
      var rootCounts = countBookAssetsInTree(tree, normRoot);
      discovered.push({
        id: 'src_' + repo + '_' + (normRoot || 'root').replace(/[^\w\-]/g, '_') + '_' + Date.now().toString(36),
        name: normRoot ? normRoot.split('/').pop() : repo,
        description: '',
        docCount: rootCounts.docCount,
        audioCount: rootCounts.audioCount,
        group: normRoot ? repo : '其他仓库',
        owner: owner,
        repo: repo,
        branch: branch || 'main',
        subpath: normRoot,
        accent: pickAccent(normRoot || repo, 0, '')
      });
    }

    return discovered;
  }

  /* 按括号平衡精确截取 [...] 或 {...} 字面量（正确忽略字符串字面量与注释中的括号） */
  function extractBalancedLiteral(text, openIndex, openChar, closeChar) {
    if (!text || openIndex < 0 || text[openIndex] !== openChar) return '';
    var depth = 0;
    var inStr = '';
    var escaped = false;
    var inLineComment = false;
    var inBlockComment = false;
    for (var i = openIndex; i < text.length; i++) {
      var ch = text[i];
      var next = text[i + 1];
      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') { inBlockComment = false; i++; }
        continue;
      }
      if (inStr) {
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === inStr) inStr = '';
        continue;
      }
      if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
      if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
      if (ch === '\'' || ch === '"' || ch === '`') { inStr = ch; continue; }
      if (ch === openChar) depth++;
      else if (ch === closeChar) {
        depth--;
        if (depth === 0) return text.slice(openIndex, i + 1);
      }
    }
    return '';
  }

  /* 引号对称匹配提取 config.mts 中的字符串字段（防止双引号内容里含英文单引号时被提前截断） */
  function grabConfigStringProp(configText, propName) {
    var re = new RegExp('\\b' + propName + '\\s*:\\s*([\'\"`])((?:\\\\.|(?!\\1)[^\\r\\n])*)\\1');
    var m = String(configText || '').match(re);
    return m ? m[2].replace(/\\(['"`\\])/g, '$1').trim() : '';
  }

  function extractVitePressMeta(configText) {
    return {
      title: grabConfigStringProp(configText, 'title'),
      description: grabConfigStringProp(configText, 'description')
    };
  }

  /* 从 VitePress config.mts 源码中安全提取 title 与 sidebar 章节树（支持任意层嵌套与 const docsSidebar 变量引用） */
  function parseVitePressConfig(configText, markdownPathsInBook) {
    var bookTitle = grabConfigStringProp(configText, 'title');

    var groups = [];
    try {
      var arrayVarMap = {};
      var varRegex = /const\s+([A-Za-z0-9_$]+)\s*=\s*\[/g;
      var vm;
      while ((vm = varRegex.exec(configText)) !== null) {
        var arrStart = vm.index + vm[0].length - 1;
        var balancedArr = extractBalancedLiteral(configText, arrStart, '[', ']');
        var parsedArr = balancedArr ? evalObjectLiteralSafe(balancedArr) : null;
        if (Array.isArray(parsedArr)) {
          arrayVarMap[vm[1]] = parsedArr;
        }
      }

      if (Object.keys(arrayVarMap).length > 0) {
        var firstKey = Object.keys(arrayVarMap)[0];
        groups = normalizeSidebarGroups(arrayVarMap[firstKey]);
      } else {
        var sbArrMatch = configText.match(/sidebar\s*:\s*\[/);
        if (sbArrMatch) {
          var sbStart = sbArrMatch.index + sbArrMatch[0].length - 1;
          var sbLiteral = extractBalancedLiteral(configText, sbStart, '[', ']');
          var directArr = sbLiteral ? evalObjectLiteralSafe(sbLiteral) : null;
          if (Array.isArray(directArr)) groups = normalizeSidebarGroups(directArr);
        } else {
          var sbObjMatch = configText.match(/sidebar\s*:\s*\{/);
          if (sbObjMatch) {
            var objStart = sbObjMatch.index + sbObjMatch[0].length - 1;
            var objLiteral = extractBalancedLiteral(configText, objStart, '{', '}');
            var directObj = objLiteral ? evalObjectLiteralSafe(objLiteral) : null;
            if (directObj && typeof directObj === 'object') {
              var merged = [];
              Object.keys(directObj).forEach(function (k) {
                if (Array.isArray(directObj[k])) {
                  merged = merged.concat(normalizeSidebarGroups(directObj[k]));
                }
              });
              groups = dedupSidebarGroups(merged);
            }
          }
        }
      }
    } catch (_) {}

    if (!groups || groups.length === 0) {
      groups = buildFallbackSidebarFromFiles(markdownPathsInBook);
    }

    return { title: bookTitle, sidebar: groups };
  }

  /* 剥离单/双/无插值反引号字符串与注释（注释替换为空格防拼接绕过，含 ${ 的模板字面量原样保留供安全正则检查） */
  function stripQuotedStringsForGuard(src) {
    var out = '';
    var i = 0;
    var n = src.length;
    while (i < n) {
      var ch = src.charAt(i);
      var next = src.charAt(i + 1);
      if (ch === '/' && next === '/') {
        out += ' ';
        i += 2;
        while (i < n && src.charAt(i) !== '\n') i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        out += ' ';
        i += 2;
        while (i < n && !(src.charAt(i) === '*' && src.charAt(i + 1) === '/')) i++;
        i += 2;
        continue;
      }
      if (ch === '\'' || ch === '"' || ch === '`') {
        var quote = ch;
        var j = i + 1;
        var hasTplExpr = false;
        while (j < n) {
          var c = src.charAt(j);
          if (c === '\\') { j += 2; continue; }
          if (quote === '`' && c === '$' && src.charAt(j + 1) === '{') hasTplExpr = true;
          if (c === quote) { j++; break; }
          j++;
        }
        out += hasTplExpr ? src.slice(i, j) : '""';
        i = j;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  function evalObjectLiteralSafe(literalStr) {
    var codeSkeleton = stripQuotedStringsForGuard(literalStr);
    if (/\b(?:window|document|globalThis|self|top|parent|frames|fetch|XMLHttpRequest|localStorage|sessionStorage|indexedDB|Function|eval)\b/.test(codeSkeleton)) {
      return null;
    }
    try {
      return (new Function('return (' + literalStr + ')'))();
    } catch (_) {
      return null;
    }
  }

  function normalizeSidebarGroups(rawArr) {
    var out = [];
    (rawArr || []).forEach(function (g) {
      if (!g) return;
      if (Array.isArray(g.items)) {
        var parsed = normalizeSidebarGroupNode(g);
        if (parsed.items.length || parsed.subGroups.length) {
          out.push(parsed);
        }
      } else if (g.link) {
        if (!out.length) out.push({ text: '目录', collapsed: false, items: [], subGroups: [] });
        out[0].items.push({ text: g.text || g.link, link: normalizeRouteLink(g.link) });
      }
    });
    return out;
  }

  function normalizeSidebarGroupNode(g) {
    var items = [];
    var subGroups = [];
    (g.items || []).forEach(function (it) {
      if (!it) return;
      if (it.link) {
        items.push({ text: it.text || it.link, link: normalizeRouteLink(it.link) });
      } else if (Array.isArray(it.items)) {
        var sub = normalizeSidebarGroupNode(it);
        if (sub.items.length || sub.subGroups.length) {
          subGroups.push(sub);
        }
      }
    });
    return {
      text: g.text || '章节目录',
      collapsed: !!g.collapsed,
      items: items,
      subGroups: subGroups
    };
  }

  function dedupSidebarGroups(groups) {
    var seen = {};
    return groups.filter(function (g) {
      var sig = g.text + ':' + (g.items[0] ? g.items[0].link : '');
      if (seen[sig]) return false;
      seen[sig] = true;
      return true;
    });
  }

  function normalizeRouteLink(link) {
    var s = String(link || '').trim();
    if (!s || s === '/') return '/index';
    s = s.replace(/\.md$/i, '').replace(/\/$/, '/index');
    if (s.charAt(0) !== '/') s = '/' + s;
    return s;
  }

  function buildFallbackSidebarFromFiles(mdPaths) {
    var byGroup = {};
    (mdPaths || []).sort().forEach(function (relPath) {
      if (/^README\.md$/i.test(relPath) && mdPaths.indexOf('index.md') !== -1) return;
      var noExt = relPath.replace(/\.md$/i, '');
      var parts = noExt.split('/');
      var groupName = parts.length > 1 ? parts[0] : '概览';
      var subName = parts.length > 2 ? parts[1] : '';
      if (!byGroup[groupName]) byGroup[groupName] = { items: [], subMap: {} };
      var fileBase = parts[parts.length - 1];
      var label = fileBase === 'index'
        ? (parts.length > 1 ? stripAtPrefix(parts[parts.length - 2]) + ' 首页' : '首页导览')
        : stripAtPrefix(fileBase);
      var entry = { text: label, link: '/' + noExt };
      if (subName) {
        if (!byGroup[groupName].subMap[subName]) byGroup[groupName].subMap[subName] = [];
        byGroup[groupName].subMap[subName].push(entry);
      } else {
        byGroup[groupName].items.push(entry);
      }
    });
    return Object.keys(byGroup).map(function (k) {
      var g = byGroup[k];
      var subGroups = Object.keys(g.subMap).map(function (sk) {
        return { text: stripAtPrefix(sk), items: g.subMap[sk] };
      });
      return { text: stripAtPrefix(k), items: g.items, subGroups: subGroups };
    });
  }

  /* 解析 YAML Frontmatter（专门支持 VitePress layout: home 的 hero 与 features 卡片） */
  function extractFrontmatter(rawMd) {
    var text = String(rawMd || '').replace(/\r\n/g, '\n');
    if (!text.startsWith('---\n')) {
      return { frontmatter: {}, body: text };
    }
    var endIdx = text.indexOf('\n---\n', 4);
    if (endIdx === -1) return { frontmatter: {}, body: text };

    var yamlStr = text.slice(4, endIdx);
    var body = text.slice(endIdx + 5);
    var fm = parseSimpleHomeYaml(yamlStr);
    return { frontmatter: fm, body: body };
  }

  function parseSimpleHomeYaml(yaml) {
    var fm = { actions: [], features: [] };
    if (/layout\s*:\s*home/.test(yaml)) fm.layout = 'home';
    var grab = function (key) {
      var m = yaml.match(new RegExp('^\\s*' + key + '\\s*:\\s*["\']?([^"\'\\n]+)["\']?', 'm'));
      return m ? m[1].trim() : '';
    };
    fm.heroName = grab('name');
    fm.heroText = grab('text');
    fm.heroTagline = grab('tagline');

    var sections = yaml.split(/\n(?=features:|actions:|\s{2}actions:)/);
    sections.forEach(function (sec) {
      if (/^\s*actions:/.test(sec)) {
        var items = sec.split(/\n\s*-\s+/);
        items.slice(1).forEach(function (blk) {
          var t = (blk.match(/text\s*:\s*["']?([^"'\n]+)["']?/) || [])[1];
          var l = (blk.match(/link\s*:\s*["']?([^"'\n]+)["']?/) || [])[1];
          var th = (blk.match(/theme\s*:\s*["']?([^"'\n]+)["']?/) || [])[1] || 'alt';
          if (t && l) fm.actions.push({ text: t.trim(), link: normalizeRouteLink(l.trim()), theme: th.trim() });
        });
      } else if (/^features:/.test(sec)) {
        var fItems = sec.split(/\n\s*-\s+/);
        fItems.slice(1).forEach(function (blk) {
          var ic = (blk.match(/icon\s*:\s*["']?([^"'\n]+)["']?/) || [])[1] || '📘';
          var ti = (blk.match(/title\s*:\s*["']?([^"'\n]+)["']?/) || [])[1] || '';
          var de = (blk.match(/details\s*:\s*["']?([^"'\n]+)["']?/) || [])[1] || '';
          if (ti) fm.features.push({ icon: ic.trim(), title: ti.trim(), details: de.trim() });
        });
      }
    });
    return fm;
  }

  function slugifyHeading(raw) {
    return String(raw || '')
      .replace(/<[^>]+>/g, '')
      .replace(/[`*~]/g, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^\w\u4e00-\u9fa5\-]/g, '');
  }

  /* 核心三阶段编译器：
   * 1. 隔离围栏代码块 ➔ 隔离 PascalCase Vue 组件标签（完整保留 :rows="[...]" 多行绑定与大小写）
   * 2. 处理 ::: info/tip/warning 容器并交由 markdown-it 渲染，给所有 <code>/<pre> 注入 v-pre 防泛型 <T> 报错
   * 3. 原样回填 Vue 组件标签并提取 h2/h3 右侧单行目录
   */
  /* 引号感知的 PascalCase Vue 标签提取器：跳过行内反引号代码段，并忽略属性值引号内部的 /> 或 >，防止泛型 <T> 或动态绑定中的 <br/> 被误拆 */
  function extractPascalVueTags(input, vueTags) {
    var out = '';
    var i = 0;
    var n = input.length;
    while (i < n) {
      if (input.charCodeAt(i) === 96) {
        var tickEnd = i;
        while (tickEnd < n && input.charCodeAt(tickEnd) === 96) tickEnd++;
        var ticks = input.slice(i, tickEnd);
        var closeTick = input.indexOf(ticks, tickEnd);
        var nl = input.indexOf('\n', tickEnd);
        if (closeTick !== -1 && (nl === -1 || closeTick < nl)) {
          out += input.slice(i, closeTick + ticks.length);
          i = closeTick + ticks.length;
          continue;
        }
      }
      if (input.charCodeAt(i) === 60 && i + 1 < n) {
        var c1 = input.charCodeAt(i + 1);
        if (c1 >= 65 && c1 <= 90) {
          var nameMatch = input.slice(i + 1).match(/^([A-Z][A-Za-z0-9]*)\b/);
          if (nameMatch) {
            var tagName = nameMatch[1];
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
              if (ch === '"' || ch === "'") {
                quote = ch;
                j++;
                continue;
              }
              if (ch === '/' && input.charAt(j + 1) === '>') {
                selfClosed = true;
                openEnd = j + 2;
                break;
              }
              if (ch === '>') {
                openEnd = j + 1;
                break;
              }
              j++;
            }
            if (openEnd !== -1) {
              var endPos = openEnd;
              if (!selfClosed) {
                var closeNeedle = '</' + tagName + '>';
                var closeIdx = input.indexOf(closeNeedle, openEnd);
                if (closeIdx !== -1) {
                  endPos = closeIdx + closeNeedle.length;
                }
              }
              var fullTag = input.slice(i, endPos);
              var id = vueTags.length;
              vueTags.push(fullTag);
              var isInline = tagName === 'RefTip';
              out += isInline ? ('@@DH_VUE_INLINE_' + id + '@@') : ('\n\n@@DH_VUE_BLOCK_' + id + '@@\n\n');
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

  /* 离线/CDN 降级用极简 Markdown 渲染器 */
  function fallbackRenderMarkdown(src) {
    var lines = String(src || '').split('\n');
    var out = [];
    var inList = '';
    function closeList() {
      if (inList) { out.push('</' + inList + '>'); inList = ''; }
    }
    function inlineFmt(s) {
      return s
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
    }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var trimmed = ln.trim();
      if (!trimmed) { closeList(); continue; }
      if (/^<\/?div\b/.test(trimmed) || /^@@DH_/.test(trimmed)) {
        closeList();
        out.push(ln);
        continue;
      }
      var hm = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (hm) {
        closeList();
        var lv = hm[1].length;
        out.push('<h' + lv + '>' + inlineFmt(hm[2]) + '</h' + lv + '>');
        continue;
      }
      if (trimmed.indexOf('> ') === 0) {
        closeList();
        out.push('<blockquote><p>' + inlineFmt(trimmed.slice(2)) + '</p></blockquote>');
        continue;
      }
      var olm = trimmed.match(/^\d+\.\s+(.*)$/);
      if (olm) {
        if (inList !== 'ol') { closeList(); out.push('<ol>'); inList = 'ol'; }
        out.push('<li>' + inlineFmt(olm[1]) + '</li>');
        continue;
      }
      var ulm = trimmed.match(/^[-*]\s+(.*)$/);
      if (ulm) {
        if (inList !== 'ul') { closeList(); out.push('<ul>'); inList = 'ul'; }
        out.push('<li>' + inlineFmt(ulm[1]) + '</li>');
        continue;
      }
      closeList();
      out.push('<p>' + inlineFmt(trimmed) + '</p>');
    }
    closeList();
    return out.join('\n');
  }

  /* 归一化内联 <svg>：
   * 1. 提取 <style> 内的标签/类规则并按 CSS 层叠优先级（属性 light-dark -> 标签规则 -> 类规则 -> 原有内联 style）合并进元素 style
   * 2. 移除 <style> 节点（防止被 Vue 3 模板编译器作为副作用标签静默剔除，同时彻底消除同页多 SVG 类名串染）
   * 3. 将 XML 表现属性中的 light-dark(...) 提升为 CSS style 声明，确保经由 CSS Color 5 引擎随 color-scheme 实时联动亮暗主题
   * 4. 为根 <svg> 注入 v-pre，防止内部花括号或特殊符号被 Vue 模板误解析 */
  function normalizeInlineSvg(rawSvg) {
    var tagRules = [];
    var classRules = [];
    var cleaned = String(rawSvg || '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, function (_, cssText) {
        var pureCss = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '');
        var ruleRe = /([^{}]+)\{([^{}]*)\}/g;
        var rm;
        while ((rm = ruleRe.exec(pureCss)) !== null) {
          var decls = rm[2].trim().replace(/;+\s*$/, '');
          if (!decls) continue;
          var selectors = rm[1].split(',');
          for (var s = 0; s < selectors.length; s++) {
            var sel = selectors[s].trim();
            if (!sel) continue;
            if (sel.charAt(0) === '.' && /^\.[A-Za-z0-9_-]+$/.test(sel)) {
              classRules.push({ name: sel.slice(1), decls: decls });
            } else if (/^[A-Za-z][A-Za-z0-9-]*$/.test(sel)) {
              tagRules.push({ name: sel.toLowerCase(), decls: decls });
            }
          }
        }
        return '';
      });

    return cleaned.replace(/<([A-Za-z][A-Za-z0-9-]*)((?:\s+[^\s>"'\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"'=<>`]+))?)*)\s*(\/?)>/g, function (_, tagName, rawAttrs, selfClose) {
      var lowerTag = tagName.toLowerCase();
      var attrs = rawAttrs || '';
      var attrLdDecls = [];
      var existingStyles = [];
      var classList = [];

      var classMatch = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (classMatch) {
        var clsStr = (classMatch[1] !== undefined ? classMatch[1] : classMatch[2]).trim();
        if (clsStr) classList = clsStr.split(/\s+/);
      }

      attrs = attrs.replace(/\s+(fill|stroke|stop-color|flood-color|lighting-color|color)\s*=\s*(?:"(light-dark\([^"]+\))"|'(light-dark\([^']+\))')/gi, function (__, prop, v1, v2) {
        attrLdDecls.push(prop.toLowerCase() + ': ' + (v1 || v2));
        return '';
      });

      attrs = attrs.replace(/\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, function (__, s1, s2) {
        var st = (s1 !== undefined ? s1 : s2).trim().replace(/;+\s*$/, '');
        if (st) existingStyles.push(st);
        return '';
      });

      var styleParts = [];
      for (var a = 0; a < attrLdDecls.length; a++) styleParts.push(attrLdDecls[a]);
      for (var t = 0; t < tagRules.length; t++) {
        if (tagRules[t].name === lowerTag) styleParts.push(tagRules[t].decls);
      }
      if (classList.length && classRules.length) {
        for (var c = 0; c < classRules.length; c++) {
          if (classList.indexOf(classRules[c].name) !== -1) styleParts.push(classRules[c].decls);
        }
      }
      for (var e = 0; e < existingStyles.length; e++) styleParts.push(existingStyles[e]);

      if (lowerTag === 'svg' && !/\bv-pre\b/.test(attrs)) {
        attrs = ' v-pre' + attrs;
      }
      if (styleParts.length) {
        var merged = styleParts.join('; ').replace(/"/g, '\'');
        attrs += ' style="' + merged + '"';
      }
      return '<' + tagName + attrs + (selfClose ? '/>' : '>');
    });
  }

  function compileVitePressMarkdown(bodyMd) {
    var fences = [];
    var step1 = String(bodyMd || '').replace(/```([^\n]*)\n([\s\S]*?)```/g, function (_, info, code) {
      var id = fences.length;
      var lang = String(info || '').trim().split(/\s+/)[0] || 'text';
      fences.push({ lang: lang, code: code });
      return '\n\n@@DH_FENCE_' + id + '@@\n\n';
    });

    // 临时保护单/多反引号行内代码，避免其中的 <svg>、PascalCase 泛型或 $x$ 被后续阶段误提取
    var inlineCodes = [];
    step1 = step1.replace(/(`+)([^\n]+?)\1/g, function (m) {
      var id = inlineCodes.length;
      inlineCodes.push(m);
      return '@@DH_ICODE_' + id + '@@';
    });

    // 隔离并归一化内联 <svg>（避免空行被 CommonMark 截断成 <p>，并内联 <style> 与 light-dark 属性）
    var svgBlocks = [];
    step1 = step1.replace(/<svg\b[\s\S]*?<\/svg>/gi, function (rawSvg) {
      var id = svgBlocks.length;
      svgBlocks.push(normalizeInlineSvg(rawSvg));
      return '\n\n@@DH_SVG_' + id + '@@\n\n';
    });

    var vueTags = [];
    step1 = extractPascalVueTags(step1, vueTags);

    // 提取块级 $$...$$ 与行内 $...$ LaTeX 公式（交由 KaTeX 渲染，strict:false 兼容中文 \text{}）
    var mathItems = [];
    step1 = step1.replace(/\$\$([\s\S]+?)\$\$/g, function (_, expr) {
      var id = mathItems.length;
      mathItems.push({ display: true, expr: expr.trim() });
      return '\n\n@@DH_MATH_BLOCK_' + id + '@@\n\n';
    });
    step1 = step1.replace(/(^|[^\\$])\$([^\s$\n](?:[^$\n]*?[^\s$\n])?)\$(?!\$)/g, function (_, lead, expr) {
      var id = mathItems.length;
      mathItems.push({ display: false, expr: expr.trim() });
      return lead + '@@DH_MATH_INLINE_' + id + '@@';
    });

    // 还原行内反引号代码，交给 markdown-it 正常渲染
    step1 = step1.replace(/@@DH_ICODE_(\d+)@@/g, function (_, idx) {
      return inlineCodes[Number(idx)] || '';
    });

    // VitePress ::: info / tip / warning / danger 容器
    step1 = step1.replace(/^:::\s*(info|tip|warning|danger)(?:[ \t]+([^\n]*))?\n([\s\S]*?)^:::\s*$/gm, function (_, kind, customTitle, inner) {
      var defaultTitles = { info: '提示', tip: '技巧', warning: '注意', danger: '警告' };
      var title = (customTitle || defaultTitles[kind] || kind).trim();
      return '\n\n<div class="custom-block ' + kind + '"><div class="custom-block-title">' +
        escapeHtml(title) + '</div>\n\n' + inner + '\n\n</div>\n\n';
    });

    var html = window.markdownit
      ? window.markdownit({ html: true, linkify: true, typographer: false }).render(step1)
      : fallbackRenderMarkdown(step1);

    // 给行内 <code> 加上 v-pre，防止 GpuBuffer<T> 或 {{ }} 被 Vue 模板编译器误解析
    html = html.replace(/<code>/g, '<code v-pre>');

    // 还原高亮代码块（全部包裹 v-pre + 委托复制按钮）
    html = html.replace(/<p>@@DH_FENCE_(\d+)@@<\/p>|@@DH_FENCE_(\d+)@@/g, function (_, a, b) {
      var item = fences[Number(a !== undefined ? a : b)];
      if (!item) return '';
      var highlighted = escapeHtml(item.code);
      if (window.hljs && item.lang && item.lang !== 'text') {
        try {
          if (window.hljs.getLanguage(item.lang)) {
            highlighted = window.hljs.highlight(item.code, { language: item.lang, ignoreIllegals: true }).value;
          } else if (item.lang === 'hlsl' && window.hljs.getLanguage('cpp')) {
            highlighted = window.hljs.highlight(item.code, { language: 'cpp', ignoreIllegals: true }).value;
          }
        } catch (_) {}
      }
      var rawLines = String(item.code || '').replace(/\r\n?/g, '\n').split('\n');
      var hlLines = highlighted.replace(/\r\n?/g, '\n').split('\n');
      var openSpans = [];
      var wrappedHtml = hlLines.map(function (lineHtml, idx) {
        var prefix = openSpans.join('');
        var tagRe = /<\/?span\b[^>]*>/gi;
        var m;
        while ((m = tagRe.exec(lineHtml)) !== null) {
          if (m[0].charAt(1) === '/') {
            if (openSpans.length) openSpans.pop();
          } else {
            openSpans.push(m[0]);
          }
        }
        var suffix = '';
        for (var k = 0; k < openSpans.length; k++) suffix += '</span>';

        var rawLine = rawLines[idx] != null ? rawLines[idx] : '';
        var leadMatch = rawLine.match(/^[ \t]*/);
        var leadStr = leadMatch ? leadMatch[0] : '';
        var indentCols = 0;
        for (var c = 0; c < leadStr.length; c++) {
          indentCols += (leadStr.charAt(c) === '\t') ? 2 : 1;
        }
        return '<span class="dh-code-line" style="--indent:' + indentCols + '">' + prefix + lineHtml + suffix + '</span>';
      }).join('');

      var encodedRaw = encodeURIComponent(item.code);
      return '<div class="dh-code-block" v-pre>' +
        '<div class="dh-code-head"><span>' + escapeHtml(item.lang) + '</span>' +
        '<button type="button" class="dh-copy-btn" data-copy="' + encodedRaw + '">复制</button></div>' +
        '<pre><code>' + wrappedHtml + '</code></pre></div>';
    });

    // 提取 h2 / h3 生成锚点与右侧本页目录
    var outline = [];
    var usedSlugs = {};
    html = html.replace(/<(h[23])>([\s\S]*?)<\/\1>/g, function (_, tag, innerHtml) {
      var plain = innerHtml.replace(/<[^>]+>/g, '').trim();
      var slug = slugifyHeading(plain) || ('sec-' + outline.length);
      if (usedSlugs[slug]) {
        usedSlugs[slug] += 1;
        slug = slug + '-' + usedSlugs[slug];
      } else {
        usedSlugs[slug] = 1;
      }
      outline.push({
        level: tag === 'h2' ? 2 : 3,
        title: plain,
        slug: slug
      });
      return '<' + tag + ' id="' + slug + '">' + innerHtml + '</' + tag + '>';
    });

    // 还原 KaTeX 数学公式（包裹 v-pre 防止渲染产物被 Vue 模板编译器误解析）
    function renderMathHtml(item) {
      if (!item) return '';
      if (window.katex && typeof window.katex.renderToString === 'function') {
        try {
          var rendered = window.katex.renderToString(item.expr, {
            displayMode: !!item.display,
            throwOnError: false,
            strict: false
          });
          return item.display
            ? '<div class="dh-math-block" v-pre>' + rendered + '</div>'
            : '<span class="dh-math-inline" v-pre>' + rendered + '</span>';
        } catch (_) {}
      }
      return item.display
        ? '<div class="dh-math-block" v-pre><code>' + escapeHtml(item.expr) + '</code></div>'
        : '<code v-pre>' + escapeHtml(item.expr) + '</code>';
    }
    html = html.replace(/<p>@@DH_MATH_BLOCK_(\d+)@@<\/p>|@@DH_MATH_BLOCK_(\d+)@@/g, function (_, a, b) {
      return renderMathHtml(mathItems[Number(a !== undefined ? a : b)]);
    });
    html = html.replace(/@@DH_MATH_INLINE_(\d+)@@/g, function (_, a) {
      return renderMathHtml(mathItems[Number(a)]);
    });

    // 还原块级与行内 Vue 组件标签
    html = html.replace(/<p>@@DH_VUE_BLOCK_(\d+)@@<\/p>|@@DH_VUE_BLOCK_(\d+)@@/g, function (_, a, b) {
      return vueTags[Number(a !== undefined ? a : b)] || '';
    });
    html = html.replace(/@@DH_VUE_INLINE_(\d+)@@/g, function (_, a) {
      return vueTags[Number(a)] || '';
    });

    // 还原归一化后的内联 <svg> 图表
    html = html.replace(/<p>@@DH_SVG_(\d+)@@<\/p>|@@DH_SVG_(\d+)@@/g, function (_, a, b) {
      return svgBlocks[Number(a !== undefined ? a : b)] || '';
    });

    return {
      templateHtml: html,
      outline: outline
    };
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  root.DocHubParser = {
    normalizePath: normalizePath,
    normalizeRouteLink: normalizeRouteLink,
    hasAtPrefix: hasAtPrefix,
    stripAtPrefix: stripAtPrefix,
    isIgnoredSegment: isIgnoredSegment,
    isIgnoredPath: isIgnoredPath,
    extractShelfRaw: extractShelfRaw,
    formatShelfLabel: formatShelfLabel,
    discoverSubBooksInTree: discoverSubBooksInTree,
    extractVitePressMeta: extractVitePressMeta,
    parseVitePressConfig: parseVitePressConfig,
    extractFrontmatter: extractFrontmatter,
    compileVitePressMarkdown: compileVitePressMarkdown
  };
})(window);
