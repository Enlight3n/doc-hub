/* Doc Hub · js/reader/sfc-loader.js
 * L2 子指挥：仓库自定义 .vue 组件编译注册与动态文章挂载/卸载闭环
 */
(function (root) {
  'use strict';

  var Parser = root.DocHubParser;
  var Store = root.DocHubStore;
  var Builtins = root.DocHubBuiltins;

  function createSfcRenderer(deps) {
    var Vue = root.Vue;
    var mountedArticleApp = null;

    function clearDynamicSfcStyles() {
      var oldStyles = document.querySelectorAll('style[data-dh-sfc="1"]');
      for (var i = 0; i < oldStyles.length; i++) oldStyles[i].remove();
    }

    function unmount() {
      if (mountedArticleApp) {
        try { mountedArticleApp.unmount(); } catch (_) {}
        mountedArticleApp = null;
      }
      var host = document.getElementById('dh-article-mount');
      if (host) host.innerHTML = '';
    }

    function registerRepoComponents(ws, book, tree, treeMap) {
      clearDynamicSfcStyles();
      var registry = Object.assign({}, Builtins.build(deps.navigateToRoute));
      if (!root['vue3-sfc-loader']) return registry;

      var loadModule = root['vue3-sfc-loader'].loadModule;
      var sub = Parser.normalizePath(book.subpath);
      var compPrefix = sub ? (sub + '/.vitepress/theme/components/') : '.vitepress/theme/components/';
      var sharedPrefix = '_shared/theme/';

      var sfcOptions = {
        moduleCache: {
          vue: Vue,
          typescript: root.ts,
          vitepress: {
            withBase: function (p) { return p; },
            useData: function () {
              return {
                isDark: deps.isDark,
                site: Vue.ref({ title: deps.displayBookName.value, base: '/' }),
                page: Vue.ref({ relativePath: deps.currentRoute.value })
              };
            },
            useRoute: function () { return { path: deps.currentRoute.value }; },
            useRouter: function () { return { go: function (to) { deps.navigateToRoute(to); } }; }
          }
        },
        getFile: async function (relUrl) {
          var cleanPath = Parser.normalizePath(relUrl);
          var node = treeMap[cleanPath];
          if (!node && !/\.(vue|ts|js|css|json)$/.test(cleanPath)) {
            var exts = ['.ts', '.js', '.vue'];
            for (var i = 0; i < exts.length; i++) {
              if (treeMap[cleanPath + exts[i]]) {
                cleanPath = cleanPath + exts[i];
                node = treeMap[cleanPath];
                break;
              }
            }
          }
          if (!node) throw new Error('未找到组件依赖文件: ' + cleanPath);
          var content = await Store.fetchWorkspaceFileText(ws, node, deps.getGlobalToken(), deps.getFsHandle(), false);
          return {
            getContentData: function () { return content; },
            type: cleanPath.endsWith('.vue') ? '.vue' : (cleanPath.endsWith('.ts') ? '.ts' : (cleanPath.endsWith('.css') ? '.css' : '.mjs'))
          };
        },
        addStyle: function (textContent) {
          var style = document.createElement('style');
          style.setAttribute('data-dh-sfc', '1');
          style.textContent = textContent;
          document.head.appendChild(style);
        }
      };

      tree.forEach(function (node) {
        if (node.type !== 'blob' || !node.path.endsWith('.vue')) return;
        if (node.path.indexOf(compPrefix) === 0 || node.path.indexOf(sharedPrefix) === 0) {
          var baseName = node.path.split('/').pop().replace(/\.vue$/, '');
          if (!/^[A-Z][A-Za-z0-9]*$/.test(baseName)) return;
          registry[baseName] = Vue.defineAsyncComponent({
            loader: function () { return loadModule('/' + node.path, sfcOptions); },
            errorComponent: {
              setup: function () {
                return function () {
                  return Vue.h('div', { class: 'custom-block warning' }, [
                    Vue.h('div', { class: 'custom-block-title' }, '交互组件加载提示 (' + baseName + ')'),
                    Vue.h('div', '该自定义 Vue 组件在运行时编译时遇到未解析依赖，正文其余部分不受影响。')
                  ]);
                };
              }
            }
          });
        }
      });

      return registry;
    }

    function mountTemplate(templateHtml, componentsRegistry, onMountedCallback) {
      unmount();
      Vue.nextTick(function () {
        var host = document.getElementById('dh-article-mount');
        if (!host) return;
        try {
          var subApp = Vue.createApp({
            template: '<div class="vp-doc">' + templateHtml + '</div>',
            components: componentsRegistry
          });
          Object.keys(componentsRegistry).forEach(function (name) {
            subApp.component(name, componentsRegistry[name]);
          });
          subApp.config.warnHandler = function () {};
          subApp.mount(host);
          mountedArticleApp = subApp;
        } catch (_) {
          host.innerHTML = '<div class="vp-doc">' + templateHtml + '</div>';
        }
        if (onMountedCallback) setTimeout(onMountedCallback, 60);
      });
    }

    return {
      registerRepoComponents: registerRepoComponents,
      mountTemplate: mountTemplate,
      unmount: unmount
    };
  }

  root.DocHubSfcLoader = {
    create: createSfcRenderer
  };
})(window);
