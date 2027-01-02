/*
 * dsh-plugin-bun — DSH client half (web / desktop).
 *
 * Hand-written classic script (no build step, no ESM import/export, no JSX).
 * DSH loads this file through window.__ModuleLoader__.load({ id, factory }).
 *
 * The Host half (lib/index.js) exposes three authenticated routes:
 *   GET  /api/dsh-plugin-bun.state    → the Bun status payload
 *   POST /api/dsh-plugin-bun.upgrade  → upgrade Bun to the latest version
 *   POST /api/dsh-plugin-bun.install  → retry installing Bun when it is missing
 *
 * The payload carries every word, taken from the same lib/strings.js the phone
 * half imports — so both ends stay in sync.
 * This half renders:
 *   · a 'conversation.composer.dock' pill      — Bun version / update available
 *   · a 'conversation.session.panel.section'    — version, latest and the upgrade button
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || !window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') {
    try { console.warn('[dsh-plugin-bun] __ModuleLoader__ unavailable; client plugin was not registered'); } catch (e) {}
    return;
  }

  window.__ModuleLoader__.load({
    id: 'dsh-plugin-bun',
    factory: function (require) {
      var React = require('react');

      var STATE_ROUTE = '/api/dsh-plugin-bun.state';
      var UPGRADE_ROUTE = '/api/dsh-plugin-bun.upgrade';
      var INSTALL_ROUTE = '/api/dsh-plugin-bun.install';
      var POLL_MS = 10000;

      /* ------------------------------------------------------------------ *
       * Shared status store (one poll for every consumer)
       * ------------------------------------------------------------------ */
      var listeners = [];
      var snapshot = { data: null, error: null, busy: false };
      var timer = null;
      var jobPending = false;
      var currentJob = null;
      var fetchSeq = 0;
      var appliedSeq = 0;

      function publish() {
        for (var i = 0; i < listeners.length; i++) {
          try { listeners[i](); } catch (e) { /* a broken consumer must not stop the others */ }
        }
      }

      /* 只接受比已应用响应更新的结果，避免慢回来的轮询把刚拿到的操作结果盖掉。 */
      function commit(id, next) {
        if (id < appliedSeq) return false;
        appliedSeq = id;
        snapshot = next;
        publish();
        return true;
      }

      function subscribe(listener) {
        listeners.push(listener);
        return function () {
          var i = listeners.indexOf(listener);
          if (i >= 0) listeners.splice(i, 1);
          if (listeners.length === 0) stopPolling();
        };
      }

      function getSnapshot() {
        return snapshot;
      }

      function refresh(force) {
        var url = force ? STATE_ROUTE + '?refresh=1' : STATE_ROUTE;
        var id = ++fetchSeq;
        return fetch(url, { credentials: 'same-origin', headers: { accept: 'application/json' } })
          .then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.json();
          })
          .then(function (data) {
            commit(id, { data: data, error: null, busy: jobPending });
            return data;
          })
          .catch(function (error) {
            // 一次轮询失败不该把已经拿到的版本信息清空，只把错误挂上去。
            commit(id, { data: snapshot.data, error: String((error && error.message) || error), busy: jobPending });
            throw error;
          });
      }

      function ensurePolling() {
        if (timer !== null) return;
        timer = setInterval(function () { refresh(false).catch(function () {}); }, POLL_MS);
        refresh(false).catch(function () {});
      }

      function stopPolling() {
        if (timer === null) return;
        clearInterval(timer);
        timer = null;
      }

      /* 升级与重试安装走同一条 POST 流程，只是路由不同。 */
      function requestJob(route) {
        // 面板上的「升级 / 安装」按钮与胶囊点击可能几乎同时命中；
        // 复用已在进行中的那个 Promise，避免重复发 POST、重复起后台任务。
        if (currentJob) return currentJob;
        var pendingKind = route === UPGRADE_ROUTE ? 'upgrade' : 'install';
        jobPending = true;
        var id = ++fetchSeq;
        appliedSeq = id;
        snapshot = { data: snapshot.data, error: null, busy: true, result: '', pendingKind: pendingKind };
        publish();
        var job = fetch(route, { method: 'POST', credentials: 'same-origin' })
          .then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.json();
          })
          .then(function (payload) {
            jobPending = false;
            commit(++fetchSeq, {
              data: payload, error: null, busy: false,
              result: (payload && payload.result) || '', pendingKind: pendingKind,
            });
            return payload;
          })
          .catch(function (error) {
            jobPending = false;
            commit(++fetchSeq, {
              data: snapshot.data, error: String((error && error.message) || error),
              busy: false, result: '', pendingKind: pendingKind,
            });
            throw error;
          })
          .finally(function () {
            currentJob = null;
          });
        currentJob = job;
        return currentJob;
      }

      function upgrade() { return requestJob(UPGRADE_ROUTE); }
      function install() { return requestJob(INSTALL_ROUTE); }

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

      /**
       * Pick the language bundle the host sent. Everything the UI shows
       * comes from here, so the web half never hardcodes its own wording.
       */
      function bundle(data) {
        if (!data || !data.langs) return null;
        return isEnglish() ? data.langs.en : data.langs.zh;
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
        disabled: { opacity: '0.6', cursor: 'default' },
      };

      /* ------------------------------------------------------------------ *
       * Consumer components
       * ------------------------------------------------------------------ */
      function useBunState() {
        var state = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
        React.useEffect(function () { ensurePolling(); }, []);
        return state;
      }

      /** Composer pill: the Bun reading, or the update prompt. */
      function BunPill() {
        var state = useBunState();
        var data = state.data;
        var b = bundle(data);
        var raw = (data && data.raw) || {};
        var busy = state.busy || raw.busy === true;
        var job = raw.job || state.pendingKind || '';
        var label;
        var tone;
        if (busy) {
          label = b ? (job === 'upgrade' ? b.labels.upgrading : b.labels.installing) : 'Bun';
          tone = 'dotWarn';
        } else if (raw.outdated) {
          label = b ? b.labels.updateAvailable : 'Bun update';
          tone = 'dotWarn';
        } else if (raw.runnable) {
          label = 'Bun ' + raw.version;
          tone = 'dotGood';
        } else if (raw.installed) {
          label = b ? b.labels.notRunnable : 'Bun';
          tone = 'dotBad';
        } else {
          label = b ? b.labels.notInstalled : 'Bun';
          tone = 'dotWarn';
        }
        var onClick = function () {
          if (busy) return;
          if (raw.outdated) { upgrade().catch(function () {}); return; }
          if (!raw.installed || !raw.runnable) { install().catch(function () {}); return; }
          refresh(true).catch(function () {});
        };
        return React.createElement(
          'button',
          {
            type: 'button', style: busy ? Object.assign({}, STYLE.pill, STYLE.disabled) : STYLE.pill,
            onClick: onClick,
            disabled: busy,
            title: b ? b.derived.caption : '', 'data-bun-pill': '1',
          },
          React.createElement('span', { style: STYLE[tone] }),
          React.createElement('span', null, label),
        );
      }

      /** Session panel section: the full reading. */
      function BunSection() {
        var state = useBunState();
        var data = state.data;
        var b = bundle(data);
        var raw = (data && data.raw) || {};
        var busy = state.busy || raw.busy === true;
        var job = raw.job || state.pendingKind || '';
        var model = b ? b.model : null;
        var labels = b ? b.labels : null;

        var rows = React.createElement(
          'div',
          { style: STYLE.rows },
          React.createElement('div', { style: STYLE.row },
            React.createElement('span', { style: STYLE.key }, labels ? labels.status : 'Status'),
            React.createElement('span', { style: STYLE.value }, b ? b.derived.status : '—')),
          model ? model.rows.map(function (row) {
            return React.createElement('div', { key: row.field, style: STYLE.row },
              React.createElement('span', { style: STYLE.key }, row.key),
              React.createElement('span', { style: STYLE.value }, raw[row.field] === undefined ? '—' : raw[row.field]));
          }) : null
        );

        /* Actions come from the host payload (same list the phone half binds
         * to): the upgrade button only shows up when a newer Bun exists. */
        var actionList = (b && b.actions) || [];
        var actions = React.createElement(
          'div',
          { style: STYLE.actions },
          actionList.map(function (action) {
            var isUpgrade = action.action === 'upgrade';
            var isInstall = action.action === 'install';
            var disabled = (isUpgrade || isInstall) && busy;
            var btnStyle = action.style === 'primary' ? Object.assign({}, STYLE.button, STYLE.primary) : STYLE.button;
            if (disabled) btnStyle = Object.assign({}, btnStyle, STYLE.disabled);
            return React.createElement('button', {
              key: action.action, type: 'button',
              style: btnStyle,
              disabled: disabled,
              onClick: function () {
                if (isUpgrade) { upgrade().catch(function () {}); return; }
                if (isInstall) { install().catch(function () {}); return; }
                refresh(true).catch(function () {});
              },
            }, disabled
              ? (labels ? (isUpgrade || job === 'upgrade' ? labels.upgrading : labels.installing) : '…')
              : action.label);
          })
        );

        var note = React.createElement('p', { style: STYLE.note }, b ? b.derived.note : '');
        var log = raw.log && raw.log !== '—'
          ? React.createElement('pre', { style: STYLE.note }, raw.log)
          : null;
        var error = state.error
          ? React.createElement('p', { style: STYLE.note, role: 'alert' },
              (labels ? labels.unreachable : 'Host unreachable: ') + state.error)
          : null;
        /* 后台任务没启动起来时（例如安装脚本拉不到），把原因显示出来而不是静默。 */
        var failed = state.result === 'failed'
          ? React.createElement('p', { style: STYLE.note, role: 'alert' },
              state.pendingKind === 'upgrade'
                ? (labels ? labels.upgradeFailed : 'Could not start the upgrade')
                : (labels ? labels.installFailed : 'Could not start the installer'))
          : null;
        return React.createElement(
          'div',
          { style: STYLE.section, 'data-bun-section': '1' },
          rows,
          actions,
          note,
          error,
          failed,
          log,
        );
      }

      return {
        name: 'dsh-plugin-bun',
        inject: ['slots'],
        apply: function (ctx) {
          if (!React) {
            try { console.error('[dsh-plugin-bun] React module is unavailable'); } catch (e) {}
            return;
          }
          try {
            ctx.effect(function () { return function () { stopPolling(); listeners.length = 0; }; });
          } catch (e) { /* 老宿主可能没有 effect */ }
          try {
            ctx.slots.inject('conversation.composer.dock', function () {
              return ctx.slots.register({
                name: 'conversation.composer.dock', id: 'bun', order: 20,
                label: function () { return 'Bun'; },
              }, BunPill);
            });
          } catch (e) {
            try { console.error('[dsh-plugin-bun] failed to register the composer pill:', e); } catch (e2) {}
          }
          try {
            ctx.slots.inject('conversation.session.panel.section', function () {
              return ctx.slots.register({
                name: 'conversation.session.panel.section', id: 'bun', order: 100,
                label: function () {
                  var data = getSnapshot().data;
                  var b = bundle(data);
                  return b ? b.model.title : 'Bun';
                },
              }, BunSection);
            });
          } catch (e) {
            try { console.error('[dsh-plugin-bun] failed to register the session panel section:', e); } catch (e2) {}
          }
        },
      };
    },
  });
})();
