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

  root.DocHubTTS = {
    extractSpokenSegments: extractSpokenSegments,
    pickBestChineseVoice: pickBestChineseVoice,
    setupMediaSession: setupMediaSession
  };
})(window);
