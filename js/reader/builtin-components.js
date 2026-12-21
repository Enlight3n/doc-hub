/* Doc Hub · js/reader/builtin-components.js
 * L2 叶子原语：内置通用排版交互组件（若私有仓存在同名 .vue 将自动覆盖）
 */
(function (root) {
  'use strict';

  function buildBuiltinComponents(onNavigate) {
    var Vue = root.Vue;

    var RefTip = {
      name: 'RefTip',
      props: {
        label: { type: String, default: '参考定理' },
        source: { type: String, default: '' },
        summary: { type: String, default: '' },
        to: { type: String, default: '' }
      },
      setup: function (props) {
        var open = Vue.ref(false);
        function toggle(e) { e.stopPropagation(); open.value = !open.value; }
        function jump(e) {
          e.preventDefault();
          e.stopPropagation();
          open.value = false;
          if (props.to) onNavigate(props.to);
        }
        return function () {
          return Vue.h('span', {
            class: 'dh-reftip-wrap',
            style: 'position:relative;display:inline-block;',
            onMouseenter: function () { open.value = true; },
            onMouseleave: function () { open.value = false; }
          }, [
            Vue.h('button', {
              type: 'button',
              onClick: toggle,
              style: 'display:inline-flex;align-items:center;gap:4px;padding:1px 8px;margin:0 2px;border-radius:999px;border:1px solid var(--ec-border-strong);background:var(--vp-c-brand-soft);color:var(--vp-c-brand-1);font-size:12.5px;font-weight:600;cursor:pointer;line-height:1.5;'
            }, ['↗ ', props.label]),
            open.value ? Vue.h('span', {
              class: 'dh-reftip-pop',
              style: 'position:absolute;left:0;bottom:calc(100% + 6px);z-index:50;width:290px;max-width:78vw;padding:10px 12px;border-radius:10px;border:1px solid var(--ec-border-strong);background:var(--vp-c-bg-elv);box-shadow:0 10px 28px rgba(0,0,0,0.24);text-align:left;display:block;font-size:12.5px;line-height:1.55;color:var(--vp-c-text-1);'
            }, [
              props.source ? Vue.h('span', {
                style: 'display:block;font-size:11px;font-weight:700;color:var(--vp-c-brand-1);margin-bottom:3px;'
              }, props.source) : null,
              Vue.h('span', { style: 'display:block;color:var(--vp-c-text-2);' }, props.summary),
              props.to ? Vue.h('button', {
                type: 'button',
                onClick: jump,
                style: 'margin-top:7px;padding:2px 8px;border-radius:6px;border:1px solid var(--ec-border-strong);background:var(--vp-c-brand-soft);color:var(--vp-c-brand-1);font-size:11.5px;font-weight:600;cursor:pointer;'
              }, '跳转原章节 →') : null
            ]) : null
          ]);
        };
      }
    };

    var ByteLayoutBar = {
      name: 'ByteLayoutBar',
      props: {
        kicker: { type: String, default: 'MEMORY LAYOUT' },
        title: { type: String, default: '' },
        subtitle: { type: String, default: '' },
        rows: { type: Array, default: function () { return []; } },
        footnote: { type: String, default: '' }
      },
      setup: function (props) {
        var toneMap = {
          accent: { bg: 'var(--vp-c-brand-soft)', border: 'var(--ec-border-strong)', fg: 'var(--vp-c-brand-1)' },
          good: { bg: 'var(--ec-good-soft)', border: 'rgba(16,185,129,0.32)', fg: 'var(--ec-good)' },
          warn: { bg: 'var(--ec-warn-soft)', border: 'rgba(245,158,11,0.32)', fg: 'var(--ec-warn)' },
          bad: { bg: 'var(--ec-bad-soft)', border: 'rgba(244,63,94,0.32)', fg: 'var(--ec-bad)' },
          cool: { bg: 'var(--ec-cool-soft)', border: 'rgba(14,165,233,0.32)', fg: 'var(--ec-cool)' },
          violet: { bg: 'var(--ec-violet-soft)', border: 'rgba(139,92,246,0.32)', fg: 'var(--ec-violet)' },
          muted: { bg: 'var(--vp-c-bg-soft)', border: 'var(--vp-c-border)', fg: 'var(--vp-c-text-2)' }
        };
        return function () {
          return Vue.h('div', { class: 'ec-card' }, [
            props.kicker ? Vue.h('div', { class: 'ec-kicker' }, props.kicker) : null,
            props.title ? Vue.h('div', { class: 'ec-card-title' }, props.title) : null,
            props.subtitle ? Vue.h('div', { class: 'ec-card-sub', style: 'margin-bottom:12px;' }, props.subtitle) : null,
            Vue.h('div', { class: 'ec-grid-bg', style: 'display:flex;flex-direction:column;gap:12px;' },
              (props.rows || []).map(function (row, idx) {
                return Vue.h('div', { key: idx }, [
                  (row.header || row.hlsl) ? Vue.h('div', {
                    style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;'
                  }, [
                    Vue.h('span', { style: 'font-weight:650;color:var(--vp-c-text-1);' }, row.header || ''),
                    row.hlsl ? Vue.h('code', {
                      style: 'font-family:var(--vp-font-family-mono);font-size:11px;padding:1px 6px;border-radius:5px;background:var(--vp-c-bg-soft);color:var(--vp-c-brand-1);'
                    }, row.hlsl) : null
                  ]) : null,
                  Vue.h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px;' },
                    (row.fields || []).map(function (f, fIdx) {
                      var t = toneMap[f.tone] || toneMap.muted;
                      var span = Math.max(1, Number(f.span || 3));
                      return Vue.h('div', {
                        key: fIdx,
                        style: 'flex:' + span + ' 1 110px;padding:8px 10px;border-radius:8px;border:1px solid ' + t.border + ';background:' + t.bg + ';min-width:0;'
                      }, [
                        Vue.h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:4px;' }, [
                          Vue.h('span', { style: 'font-family:var(--vp-font-family-mono);font-size:12px;font-weight:700;color:' + t.fg + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' }, f.name || ''),
                          f.badge ? Vue.h('span', { style: 'font-family:var(--vp-font-family-mono);font-size:10.5px;padding:1px 5px;border-radius:4px;background:rgba(0,0,0,0.08);color:' + t.fg + ';white-space:nowrap;' }, f.badge) : null
                        ]),
                        f.meta ? Vue.h('div', { style: 'font-size:11.5px;color:var(--vp-c-text-2);margin-top:3px;line-height:1.4;' }, f.meta) : null
                      ]);
                    }))
                ]);
              })
            ),
            props.footnote ? Vue.h('div', { style: 'margin-top:10px;font-size:12px;color:var(--vp-c-text-2);line-height:1.55;' }, props.footnote) : null
          ]);
        };
      }
    };

    var FormulaCard = {
      name: 'FormulaCard',
      props: {
        kicker: { type: String, default: 'EQUATION' },
        title: { type: String, default: '' },
        lines: { type: Array, default: function () { return []; } },
        notes: { type: Array, default: function () { return []; } }
      },
      setup: function (props) {
        return function () {
          return Vue.h('div', { class: 'ec-card dh-formula-card' }, [
            props.kicker ? Vue.h('div', { class: 'ec-kicker' }, props.kicker) : null,
            props.title ? Vue.h('div', { class: 'ec-card-title', style: 'margin-bottom:10px;' }, props.title) : null,
            Vue.h('div', {
              class: 'ec-grid-bg',
              style: 'font-family:var(--vp-font-family-mono);font-size:13.5px;line-height:1.75;color:var(--vp-c-brand-1);font-weight:600;'
            }, (props.lines || []).map(function (ln, idx) {
              return Vue.h('div', { key: idx, innerHTML: ln });
            })),
            (props.notes && props.notes.length) ? Vue.h('div', {
              style: 'margin-top:10px;display:grid;gap:6px;'
            }, props.notes.map(function (n, idx) {
              return Vue.h('div', {
                key: idx,
                style: 'display:flex;gap:8px;align-items:baseline;font-size:12.5px;line-height:1.5;'
              }, [
                Vue.h('code', {
                  style: 'font-family:var(--vp-font-family-mono);font-size:11.5px;padding:1px 6px;border-radius:5px;background:var(--vp-c-brand-soft);color:var(--vp-c-brand-1);white-space:nowrap;'
                }, n.sym || ''),
                Vue.h('span', { style: 'color:var(--vp-c-text-2);' }, n.desc || '')
              ]);
            })) : null
          ]);
        };
      }
    };

    return {
      RefTip: RefTip,
      ByteLayoutBar: ByteLayoutBar,
      FormulaCard: FormulaCard
    };
  }

  root.DocHubBuiltins = {
    build: buildBuiltinComponents
  };
})(window);
