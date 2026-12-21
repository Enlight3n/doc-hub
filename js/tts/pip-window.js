/* Doc Hub · js/tts/pip-window.js
 * L1 叶子原语：Document Picture-in-Picture 系统级置顶悬浮窗
 * 直接迁入真实 Vue 托管的播放器节点，关窗时无损还原回主页面容器。
 */
(function (root) {
  'use strict';

  function isSupported() {
    return Boolean(root.documentPictureInPicture && typeof root.documentPictureInPicture.requestWindow === 'function');
  }

  function syncThemeToWindow(pipWin, isDark, accent) {
    if (!pipWin || pipWin.closed) return;
    try {
      pipWin.document.documentElement.classList.toggle('dark', Boolean(isDark));
      pipWin.document.body.setAttribute('data-accent', accent || 'emerald');
    } catch (_) {}
  }

  function copyStylesheets(targetDoc) {
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute('href');
      if (!href) continue;
      var link = targetDoc.createElement('link');
      link.rel = 'stylesheet';
      link.href = links[i].href;
      targetDoc.head.appendChild(link);
    }
  }

  function createPipManager(options) {
    var pipWin = null;
    var parkedNode = null;
    var originParent = null;

    function restoreToOrigin() {
      if (parkedNode && originParent && parkedNode.parentNode !== originParent) {
        try { originParent.appendChild(parkedNode); } catch (_) {}
      }
      parkedNode = null;
      originParent = null;
      pipWin = null;
      if (options && options.onStateChange) options.onStateChange(false);
    }

    function close() {
      var win = pipWin;
      restoreToOrigin();
      if (win && !win.closed) {
        try { win.close(); } catch (_) {}
      }
    }

    async function open(nodeEl, isDark, accent) {
      if (!isSupported() || !nodeEl) return false;
      if (pipWin && !pipWin.closed) {
        try { pipWin.focus(); } catch (_) {}
        return true;
      }

      var win = await root.documentPictureInPicture.requestWindow({
        width: 520,
        height: 92
      });
      pipWin = win;
      originParent = nodeEl.parentNode;
      parkedNode = nodeEl;

      win.document.title = '听书歌词 · Doc Hub';
      copyStylesheets(win.document);
      win.document.body.className = 'dh-pip-body dh-pip-lyrics';
      syncThemeToWindow(win, isDark, accent);
      win.document.body.appendChild(nodeEl);

      if (options && typeof options.onKeydown === 'function') {
        win.addEventListener('keydown', options.onKeydown);
      }

      win.addEventListener('pagehide', function () {
        if (options && typeof options.onKeydown === 'function') {
          try { win.removeEventListener('keydown', options.onKeydown); } catch (_) {}
        }
        restoreToOrigin();
      }, { once: true });

      if (options && options.onStateChange) options.onStateChange(true);
      return true;
    }

    function setExpanded(expanded) {
      if (!pipWin || pipWin.closed) return;
      try {
        pipWin.document.body.classList.toggle('dh-pip-expanded', Boolean(expanded));
        var chromeH = Math.max(0, (pipWin.outerHeight || 0) - (pipWin.innerHeight || 0));
        var targetInnerH = expanded ? 380 : 96;
        var targetW = Math.max(420, pipWin.outerWidth || 520);
        pipWin.resizeTo(targetW, targetInnerH + chromeH);
      } catch (_) {}
    }

    function syncTheme(isDark, accent) {
      syncThemeToWindow(pipWin, isDark, accent);
    }

    return {
      isSupported: isSupported,
      open: open,
      close: close,
      setExpanded: setExpanded,
      syncTheme: syncTheme,
      getDocument: function () { return (pipWin && !pipWin.closed) ? pipWin.document : document; },
      isOpen: function () { return Boolean(pipWin && !pipWin.closed); }
    };
  }

  root.DocHubTtsPip = {
    isSupported: isSupported,
    createPipManager: createPipManager
  };
})(window);
