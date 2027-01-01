/*
 * dsh-go-plugin-bun — DSH client half (web / desktop).
 *
 * Hand-written classic script (no build step, no ESM import/export, no JSX).
 * DSH loads this file through window.__ModuleLoader__.load({ id, factory }).
 *
 * The Host half (lib/index.js) exposes two authenticated routes:
 *   GET  /api/dsh-go-plugin-bun.state    → the Bun status snapshot
 *   POST /api/dsh-go-plugin-bun.install  → start the official installer
 *
 * This half renders:
 *   · a 'conversation.composer.dock' pill  — Bun version / not installed
 *   · a 'conversation.session.panel.section' — status, path and common commands
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || !window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') {
    try { console.warn('[dsh-go-plugin-bun] __ModuleLoader__ unavailable; client plugin was not registered'); } catch (e) {}
    return;
  }

  window.__ModuleLoader__.load({
    id: 'dsh-go-plugin-bun',
    factory: function (require) {
      var React = require('react');

      var STATE_ROUTE = '/api/dsh-go-plugin-bun.state';
      var INSTALL_ROUTE = '/api/dsh-go-plugin-bun.install';
      var POLL_MS = 10000;

      /* ------------------------------------------------------------------ *
       * Shared status store (one poll for every consumer)
       * ------------------------------------------------------------------ */
      var listeners = [];
      var snapshot = { data: null, error: null, busy: false };
      var timer = null;

      function publish() {
        for (var i = 0; i < listeners.length; i++) {
          try { listeners[i](); } catch (e) { /* a broken consumer must not stop the others */ }
        }
      }

      function subscribe(listener) {
        listeners.push(listener);
        return function () {
          var i = listeners.indexOf(listener);
          if (i >= 0) listeners.splice(i, 1);
        };
      }

      function getSnapshot() {
        return snapshot;
      }

      function refresh() {
        return fetch(STATE_ROUTE, { credentials: 'same-origin', headers: { accept: 'application/json' } })
          .then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.json();
          })
          .then(function (data) {
            snapshot = { data: data, error: null, busy: false };
            publish();
            return data;
          })
          .catch(function (error) {
            snapshot = { data: null, error: String((error && error.message) || error), busy: false };
            publish();
            throw error;
          });
      }

      function ensurePolling() {
        if (timer !== null) return;
        timer = setInterval(function () { refresh().catch(function () {}); }, POLL_MS);
        refresh().catch(function () {});
      }

      function install() {
        snapshot = { data: snapshot.data, error: null, busy: true };
        publish();
        return fetch(INSTALL_ROUTE, { method: 'POST', credentials: 'same-origin' })
          .then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.json();
          })
          .then(function (payload) {
            snapshot = { data: payload && payload.state ? payload.state : snapshot.data, error: null, busy: false };
            publish();
            return payload;
          })
          .catch(function (error) {
            snapshot = { data: snapshot.data, error: String((error && error.message) || error), busy: false };
            publish();
            throw error;
          });
      }

      /* ------------------------------------------------------------------ *
       * Locale (the active UI language, read from the document element)
       * ------------------------------------------------------------------ */
      function isEnglish() {
        try {
          var lang = document.documentElement.lang || navigator.language || '';
          return String(lang).toLowerCase().indexOf('en') === 0;
        } catch (e) {
          return false;
        }
      }

      function text(en, zh) {
        return isEnglish() ? en : zh;
      }

      /* ------------------------------------------------------------------ *
       * Common commands (copy to the clipboard)
       * ------------------------------------------------------------------ */
      var TOOLS = [
        { cmd: 'bun run', en: 'Run a JS / TS script', zh: '运行 JS / TS 脚本' },
        { cmd: 'bun install', en: 'Install dependencies', zh: '安装 package.json 依赖' },
        { cmd: 'bun test', en: 'Run tests', zh: '运行测试' },
        { cmd: 'bunx', en: 'Run a package binary', zh: '临时运行 npm 包里的命令' },
        { cmd: 'bun build --compile', en: 'Compile to a single executable', zh: '打包成单个可执行文件' },
        { cmd: 'bun upgrade', en: 'Upgrade Bun', zh: '升级 Bun' },
      ];

      function copy(value) {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(value);
          }
        } catch (e) { /* fall through to the textarea path */ }
        try {
          var area = document.createElement('textarea');
          area.value = value;
          area.setAttribute('readonly', 'readonly');
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          document.execCommand('copy');
          document.body.removeChild(area);
        } catch (e2) { /* nothing else to try */ }
        return Promise.resolve();
      }

      /* ------------------------------------------------------------------ *
       * Styling (theme tokens only, so the pill follows the active theme)
       * ------------------------------------------------------------------ */
      var STYLE = {
        pill: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '12px',
          lineHeight: '20px',
          padding: '2px 10px',
          borderRadius: '999px',
          border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.35))',
          background: 'var(--dsw-alias-interactive-bg-hover, transparent)',
          color: 'var(--dsw-alias-label-secondary, inherit)',
          cursor: 'pointer',
        },
        dotGood: { width: '8px', height: '8px', borderRadius: '50%', background: 'var(--dsw-alias-state-success-primary, #3a9d5d)' },
        dotWarn: { width: '8px', height: '8px', borderRadius: '50%', background: 'var(--dsw-alias-state-warning-primary, #c08a24)' },
        dotBad: { width: '8px', height: '8px', borderRadius: '50%', background: 'var(--dsw-alias-state-error-primary, #c0483d)' },
        section: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '4px 0' },
        rows: { display: 'flex', flexDirection: 'column', gap: '4px' },
        row: { display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' },
        key: { color: 'var(--dsw-alias-label-tertiary, inherit)' },
        value: { color: 'var(--dsw-alias-label-primary, inherit)', fontFamily: 'ui-monospace, monospace', textAlign: 'right' },
        note: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary, inherit)', margin: 0 },
        actions: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
        button: {
          fontSize: '12px',
          padding: '4px 12px',
          borderRadius: 'var(--dsw-radius-sm, 6px)',
          border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.35))',
          background: 'var(--dsw-alias-interactive-bg-hover, transparent)',
          color: 'var(--dsw-alias-label-primary, inherit)',
          cursor: 'pointer',
        },
        primary: {
          border: 'none',
          background: 'var(--dsw-specific-menu, rgba(128,128,128,0.2))',
          fontWeight: '600',
        },
        list: { display: 'flex', flexDirection: 'column', gap: '2px' },
        listRow: {
          display: 'flex',
          justifyContent: 'space-between',
          gap: '12px',
          fontSize: '12px',
          padding: '2px 0',
          cursor: 'pointer',
          border: 'none',
          background: 'none',
          color: 'inherit',
          textAlign: 'left',
        },
        mono: { fontFamily: 'ui-monospace, monospace' },
      };

      /* ------------------------------------------------------------------ *
       * Consumer components
       * ------------------------------------------------------------------ */
      function useBunState() {
        var state = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
        React.useEffect(function () { ensurePolling(); }, []);
        return state;
      }

      /** Composer pill: the Bun reading, or the install prompt. */
      function BunPill() {
        var state = useBunState();
        var data = state.data;
        var label;
        var tone;
        if (state.busy) {
          label = text('Installing Bun…', '正在安装 Bun…');
          tone = 'dotWarn';
        } else if (data && data.installed && data.version && data.version !== '—') {
          label = 'Bun ' + data.version;
          tone = 'dotGood';
        } else if (data && data.installed) {
          label = text('Bun not runnable', 'Bun 跑不起来');
          tone = 'dotBad';
        } else if (data) {
          label = text('Bun not installed', 'Bun 未安装');
          tone = 'dotWarn';
        } else {
          label = 'Bun';
          tone = 'dotWarn';
        }
        var onClick = function () {
          if (data && data.installed && data.version && data.version !== '—') {
            copy('bun --version');
            return;
          }
          install().catch(function () {});
        };
        return React.createElement(
          'button',
          { type: 'button', style: STYLE.pill, onClick: onClick, title: data ? data.caption : '', 'data-bun-pill': '1' },
          React.createElement('span', { style: STYLE[tone] }),
          React.createElement('span', null, label),
        );
      }

      /** Session panel section: the full reading. */
      function BunSection() {
        var state = useBunState();
        var data = state.data;
        var rows = React.createElement(
          'div',
          { style: STYLE.rows },
          React.createElement('div', { style: STYLE.row },
            React.createElement('span', { style: STYLE.key }, text('Status', '状态')),
            React.createElement('span', { style: STYLE.value }, data ? data.status : text('Reading…', '读取中…'))),
          React.createElement('div', { style: STYLE.row },
            React.createElement('span', { style: STYLE.key }, text('Version', '版本')),
            React.createElement('span', { style: STYLE.value }, data ? data.version : '—')),
          React.createElement('div', { style: STYLE.row },
            React.createElement('span', { style: STYLE.key }, text('Target', '平台')),
            React.createElement('span', { style: STYLE.value }, data ? data.target : '—')),
          React.createElement('div', { style: STYLE.row },
            React.createElement('span', { style: STYLE.key }, text('Path', '路径')),
            React.createElement('span', { style: STYLE.value }, data ? data.path : '—')),
        );
        var actions = React.createElement(
          'div',
          { style: STYLE.actions },
          React.createElement('button', {
            type: 'button', style: STYLE.button, disabled: state.busy,
            onClick: function () { install().catch(function () {}); },
          }, state.busy ? text('Installing…', '正在安装…') : text('Install Bun', '安装 Bun')),
          React.createElement('button', {
            type: 'button', style: STYLE.button,
            onClick: function () { refresh().catch(function () {}); },
          }, text('Refresh', '刷新')),
        );
        var list = React.createElement(
          'div',
          { style: STYLE.list },
          TOOLS.map(function (tool) {
            return React.createElement('button', {
              key: tool.cmd, type: 'button', style: STYLE.listRow,
              onClick: function () { copy(tool.cmd); },
            },
              React.createElement('span', { style: STYLE.mono }, tool.cmd),
              React.createElement('span', { style: STYLE.key }, text(tool.en, tool.zh)));
          }),
        );
        var note = React.createElement('p', { style: STYLE.note },
          data ? data.note : text('Bun comes from github.com/oven-sh/bun.', 'Bun 来自 github.com/oven-sh/bun。'));
        var log = data && data.log && data.log !== '—'
          ? React.createElement('pre', { style: STYLE.note }, data.log)
          : null;
        var error = state.error
          ? React.createElement('p', { style: STYLE.note, role: 'alert' }, text('Host unreachable: ', '读不到宿主：') + state.error)
          : null;
        return React.createElement(
          'div',
          { style: STYLE.section, 'data-bun-section': '1' },
          rows,
          actions,
          list,
          note,
          error,
          log,
        );
      }

      return {
        name: 'dsh-go-plugin-bun',
        inject: ['slots'],
        apply: function (ctx) {
          if (!React) {
            try { console.error('[dsh-go-plugin-bun] React module is unavailable'); } catch (e) {}
            return;
          }
          try {
            ctx.slots.inject('conversation.composer.dock', function () {
              return ctx.slots.register({
                name: 'conversation.composer.dock', id: 'bun', order: 20,
                label: function () { return 'Bun'; },
              }, BunPill);
            });
          } catch (e) {
            try { console.error('[dsh-go-plugin-bun] failed to register the composer pill:', e); } catch (e2) {}
          }
          try {
            ctx.slots.inject('conversation.session.panel.section', function () {
              return ctx.slots.register({
                name: 'conversation.session.panel.section', id: 'bun', order: 100,
                label: function () { return text('Bun runtime', 'Bun 运行时'); },
              }, BunSection);
            });
          } catch (e) {
            try { console.error('[dsh-go-plugin-bun] failed to register the session panel section:', e); } catch (e2) {}
          }
        },
      };
    },
  });
})();
