(function (injectedIpc) {
  try {
    if (window.top !== window) return;

    const ipcRenderer = injectedIpc || (typeof require === 'function' ? require('electron').ipcRenderer : null);
    if (!ipcRenderer) return;

    const IDS = {
      style: 'agy-buddy-widget-style',
      pill: 'agy-buddy-input-pill',
      popover: 'agy-buddy-popover',
    };

    const FINGERPRINT = {"version":"0.4.3","buildHash":"feafae13","label":"v0.4.3 · build feafae13"};

    const CSS = `
#${IDS.pill} {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: fit-content;
  max-width: calc(100% - 16px);
  height: 18px;
  margin: 7px auto 0;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--foreground, #94a3b8) 18%, transparent);
  background: color-mix(in srgb, var(--foreground, #94a3b8) 6%, transparent);
  color: var(--muted-foreground, #9ca3af);
  font-size: 10.5px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  -webkit-app-region: no-drag;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}
#${IDS.pill}:hover {
  color: var(--foreground, #f3f4f6);
  border-color: rgba(56, 189, 248, 0.45);
  background: rgba(56, 189, 248, 0.1);
}
#${IDS.pill}.is-floating-fallback {
  position: fixed;
  right: 16px;
  bottom: 14px;
  margin: 0;
  z-index: 2147483150;
  background: var(--card, rgba(20, 24, 33, 0.92));
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
}
#${IDS.pill}.is-open,
#${IDS.pill}[aria-expanded="true"] {
  color: var(--foreground, #f8fafc);
  border-color: rgba(56, 189, 248, 0.65);
  background: rgba(56, 189, 248, 0.16);
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.18);
}
#${IDS.pill} > * {
  pointer-events: none;
}
#${IDS.pill} .ab-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #22c55e;
  flex-shrink: 0;
}
#${IDS.pill}.is-running .ab-dot {
  background: #38bdf8;
  box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.25);
}
#${IDS.pill}.is-loading .ab-dot {
  background: #f59e0b;
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.25);
}
#${IDS.pill}.is-error .ab-dot {
  background: #ef4444;
  box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.25);
}
#${IDS.pill} .ab-brand {
  font-weight: 600;
  color: var(--foreground, #e5e7eb);
}
#${IDS.pill} .ab-meta {
  opacity: 0.85;
}
#${IDS.popover} {
  position: fixed;
  width: 390px;
  max-width: calc(100vw - 24px);
  max-height: min(460px, calc(100vh - 24px));
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border, rgba(148, 163, 184, 0.24));
  background: var(--card, #141821);
  color: var(--foreground, #e5e7eb);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
  font-size: 12px;
  z-index: 2147483200;
  -webkit-app-region: no-drag;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(6px) scale(0.985);
  transform-origin: bottom center;
  transition:
    opacity 160ms cubic-bezier(0.2, 0, 0, 1),
    transform 160ms cubic-bezier(0.2, 0, 0, 1),
    visibility 0s linear 160ms;
}
#${IDS.popover}.is-open {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translateY(0) scale(1);
  transition:
    opacity 160ms cubic-bezier(0.2, 0, 0, 1),
    transform 160ms cubic-bezier(0.2, 0, 0, 1),
    visibility 0s linear 0s;
}
@media (prefers-reduced-motion: reduce) {
  #${IDS.popover} {
    transition: none;
    transform: none;
  }
}
#${IDS.popover} .ab-error-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(239, 68, 68, 0.4);
  background: rgba(239, 68, 68, 0.12);
  color: #fca5a5;
  font-size: 11px;
}
#${IDS.popover} .ab-error-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
#${IDS.popover} .ab-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
#${IDS.popover} .ab-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
#${IDS.popover} .ab-title {
  font-weight: 700;
  font-size: 13px;
}
#${IDS.popover} .ab-pill-ver {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.14);
  color: #38bdf8;
}
#${IDS.popover} .ab-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
#${IDS.popover} .ab-btn {
  border: 1px solid var(--border, rgba(148, 163, 184, 0.25));
  background: color-mix(in srgb, var(--foreground, #fff) 6%, transparent);
  color: inherit;
  border-radius: 6px;
  padding: 3px 7px;
  font-size: 11px;
  cursor: pointer;
}
#${IDS.popover} .ab-btn:hover {
  background: color-mix(in srgb, var(--foreground, #fff) 13%, transparent);
}
#${IDS.popover} .ab-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
#${IDS.popover} .ab-status {
  font-size: 11px;
  color: var(--muted-foreground, #9ca3af);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
#${IDS.popover} .ab-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
#${IDS.popover} .ab-kpi {
  padding: 6px 7px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--foreground, #fff) 4%, transparent);
  border: 1px solid color-mix(in srgb, var(--foreground, #fff) 8%, transparent);
}
#${IDS.popover} .ab-kpi-k {
  font-size: 10px;
  color: var(--muted-foreground, #9ca3af);
}
#${IDS.popover} .ab-kpi-v {
  font-size: 13px;
  font-weight: 700;
  margin-top: 2px;
}
#${IDS.popover} .ab-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
#${IDS.popover} .ab-select {
  flex: 1 1 auto;
  min-width: 0;
  padding: 4px 6px;
  border-radius: 6px;
  border: 1px solid var(--border, rgba(148, 163, 184, 0.25));
  background: var(--background, #0f131a);
  color: var(--foreground, #e5e7eb);
  font-size: 11.5px;
}
#${IDS.popover} .ab-tasks {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 220px;
}
#${IDS.popover} .ab-task {
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--foreground, #fff) 10%, transparent);
  background: color-mix(in srgb, var(--foreground, #fff) 3%, transparent);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
#${IDS.popover} .ab-task-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
}
#${IDS.popover} .ab-task-prompt {
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
#${IDS.popover} .ab-badge {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  font-weight: 600;
}
#${IDS.popover} .ab-badge.run { background: rgba(56, 189, 248, 0.16); color: #38bdf8; }
#${IDS.popover} .ab-badge.ok { background: rgba(34, 197, 94, 0.16); color: #22c55e; }
#${IDS.popover} .ab-badge.err { background: rgba(239, 68, 68, 0.16); color: #ef4444; }
#${IDS.popover} .ab-empty {
  padding: 12px 6px;
  text-align: center;
  color: var(--muted-foreground, #9ca3af);
  font-size: 11px;
}
#${IDS.popover} .ab-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid color-mix(in srgb, var(--foreground, #fff) 8%, transparent);
  font-size: 10px;
  color: var(--muted-foreground, #9ca3af);
}
`;

    function createDockController(deps) {
  const {
    doc,
    win,
    ipcRenderer,
    clipboard,
    fingerprint = { version: '0.4.3', buildHash: 'dev', label: 'v0.4.3 · build dev' },
    ids = {
      style: 'agy-buddy-widget-style',
      pill: 'agy-buddy-input-pill',
      popover: 'agy-buddy-popover',
    },
    css = '',
    AbortCtrlCtor = typeof AbortController === 'function' ? AbortController : null,
    MutationObsCtor = typeof MutationObserver === 'function' ? MutationObserver : null,
    onConsoleInfo = (msg) => { try { console.info(msg); } catch {} },
    onConsoleError = (msg, err) => { try { console.error(msg, err); } catch {} },
    pollIntervalMs = 4500,
  } = deps;

  if (win && win.__AGY_BUDDY_DOCK_ABORT__ && typeof win.__AGY_BUDDY_DOCK_ABORT__.abort === 'function') {
    try { win.__AGY_BUDDY_DOCK_ABORT__.abort(); } catch {}
    win.__AGY_BUDDY_DOCK_ABORT__ = null;
  }
  if (win && win.__AGY_BUDDY_DOCK_CONTROLLER__ && typeof win.__AGY_BUDDY_DOCK_CONTROLLER__.dispose === 'function') {
    try { win.__AGY_BUDDY_DOCK_CONTROLLER__.dispose(); } catch {}
  }

  let disposed = false;
  let isOpen = false;
  let openToken = 0;
  let activeRefreshToken = 0;
  let loading = false;
  let error = '';
  let badgeError = '';
  let overview = null;
  let badge = { running: 0, total: 0, defaultModel: '' };
  let dockAbort = null;
  let pollTimer = null;
  let mountObserver = null;
  let mountDebounce = null;

  function formatErr(err) {
    const raw = err && err.message ? err.message : String(err || '未知错误');
    const oneLine = String(raw).replace(/\s+/g, ' ').trim();
    return oneLine.length > 160 ? (oneLine.slice(0, 157) + '...') : oneLine;
  }

  function markNoTr(node) {
    if (!node || typeof node.setAttribute !== 'function') return node;
    node.setAttribute('translate', 'no');
    node.setAttribute('data-no-translate', 'true');
    node.setAttribute('data-ag-localization-skip', 'true');
    node.setAttribute('data-agy-no-translate', 'true');
    node.setAttribute('data-antigravity-zh-skip', '1');
    return node;
  }

  function el(tag, opts, children) {
    const node = markNoTr(doc.createElement(tag));
    if (opts) {
      if (opts.id) node.id = opts.id;
      if (opts.className) node.className = opts.className;
      if (opts.text !== undefined) node.textContent = String(opts.text);
      if (opts.title) node.title = String(opts.title);
      if (opts.type) node.type = String(opts.type);
      if (opts.value !== undefined) node.value = String(opts.value);
      if (opts.disabled !== undefined) node.disabled = Boolean(opts.disabled);
      if (opts.attrs && typeof node.setAttribute === 'function') {
        for (const [k, v] of Object.entries(opts.attrs)) {
          node.setAttribute(k, String(v));
        }
      }
      if (opts.onClick) node.addEventListener('click', opts.onClick);
      if (opts.onChange) node.addEventListener('change', opts.onChange);
    }
    if (Array.isArray(children)) {
      for (const c of children) {
        if (c !== null && c !== undefined) {
          node.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
        }
      }
    }
    return node;
  }

  function getPill() {
    return doc.getElementById(ids.pill);
  }

  function getPopover() {
    return doc.getElementById(ids.popover);
  }

  function injectStyles() {
    if (!css || doc.getElementById(ids.style)) return;
    const st = markNoTr(doc.createElement('style'));
    st.id = ids.style;
    st.textContent = css;
    const head = doc.head || doc.documentElement || doc.body;
    if (head && typeof head.appendChild === 'function') {
      head.appendChild(st);
    }
  }

  function syncVisibilityClasses(pop, pill) {
    if (pill) {
      pill.classList.toggle('is-open', isOpen);
      if (typeof pill.setAttribute === 'function') {
        pill.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      }
    }
    if (pop) {
      pop.classList.toggle('is-open', isOpen);
      if (typeof pop.setAttribute === 'function') {
        pop.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
      }
      if (pop.style) {
        pop.style.zIndex = '2147483200';
        pop.style.pointerEvents = isOpen ? 'auto' : 'none';
        pop.style.visibility = isOpen ? 'visible' : 'hidden';
        pop.style.opacity = isOpen ? '1' : '0';
      }
    }
  }

  function ensurePopoverMounted() {
    injectStyles();
    let pop = getPopover();
    const host = doc.body || doc.documentElement;
    if (!pop) {
      if (!host) return null;
      pop = el('div', {
        id: ids.popover,
        attrs: {
          'data-agy-buddy-popover': '1',
          role: 'dialog',
          'aria-label': 'AGY Buddy 控制小窗',
          'aria-hidden': isOpen ? 'false' : 'true',
        },
      });
      host.appendChild(pop);
    } else {
      if (typeof pop.setAttribute === 'function' && pop.getAttribute('data-agy-buddy-popover') !== '1') {
        pop.setAttribute('data-agy-buddy-popover', '1');
      }
      if (doc.body && pop.parentElement !== doc.body) {
        doc.body.appendChild(pop);
      }
    }
    if (pop.style) {
      pop.style.zIndex = '2147483200';
    }
    return pop;
  }

  function isVisibleEl(node) {
    if (!node || typeof node.getBoundingClientRect !== 'function') return false;
    const r = node.getBoundingClientRect();
    return Boolean(r && r.width > 0 && r.height > 0);
  }

  function findInputBox() {
    if (typeof doc.querySelectorAll !== 'function') return null;
    const selectors = [
      '[data-testid="agent-input-box"]',
      '[data-testid*="input-box"]',
    ];
    for (const sel of selectors) {
      const list = doc.querySelectorAll(sel);
      for (const n of list) {
        if (isVisibleEl(n)) return n;
      }
      if (list[0]) return list[0];
    }
    return null;
  }

  function updatePillContent(pill) {
    if (!pill) return;
    const hasErr = Boolean(error);
    pill.classList.toggle('is-running', !hasErr && !loading && badge.running > 0);
    pill.classList.toggle('is-loading', Boolean(loading));
    pill.classList.toggle('is-error', !loading && hasErr);
    pill.classList.toggle('is-open', isOpen);
    if (typeof pill.setAttribute === 'function') {
      pill.setAttribute('data-agy-buddy-trigger', '1');
      pill.setAttribute('aria-haspopup', 'dialog');
      pill.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }

    const label = loading
      ? '连接中...'
      : hasErr
        ? '连接异常'
        : badge.running > 0
          ? ('运行中 ' + badge.running)
          : (badge.defaultModel ? badge.defaultModel : (badge.total > 0 ? (badge.total + ' 任务') : '控制小窗'));
    const nextTitle = hasErr
      ? ('AGY Buddy (' + fingerprint.label + ') 连接异常: ' + error)
      : badgeError
        ? ('AGY Buddy (' + fingerprint.label + ') 状态同步异常: ' + badgeError)
        : ('AGY Buddy (' + fingerprint.label + ') — 点击展开/收起本地控制小窗');
    pill.title = nextTitle;

    const metaText = '· ' + label;
    if (!pill.children || pill.children.length !== 3) {
      pill.replaceChildren(
        el('span', { className: 'ab-dot' }),
        el('span', { className: 'ab-brand', text: 'AGY Buddy' }),
        el('span', { className: 'ab-meta', text: metaText }),
      );
      return;
    }
    const metaNode = pill.children[2];
    if (metaNode && metaNode.textContent !== metaText) {
      metaNode.textContent = metaText;
    }
  }

  function positionPopover(popover, pill) {
    if (!popover) return;
    const vw = Math.max(240, (win && win.innerWidth) || 800);
    const vh = Math.max(200, (win && win.innerHeight) || 600);
    const popW = Math.min(390, vw - 24);
    const maxPopH = Math.min(460, vh - 24);
    const rectH = typeof popover.getBoundingClientRect === 'function' ? popover.getBoundingClientRect().height : 0;
    const measuredH = popover.offsetHeight || rectH || 260;
    const popH = Math.min(maxPopH, Math.max(120, measuredH));

    const r = pill && typeof pill.getBoundingClientRect === 'function' ? pill.getBoundingClientRect() : null;
    const hasPillBox = Boolean(r && (r.width > 0 || r.height > 0));
    const left = hasPillBox
      ? Math.max(12, Math.min(vw - popW - 12, r.left + r.width / 2 - popW / 2))
      : Math.max(12, Math.round((vw - popW) / 2));

    let top;
    let placedAbove = true;
    if (!hasPillBox) {
      top = Math.max(12, vh - popH - 64);
    } else {
      const spaceAbove = r.top - 12;
      const spaceBelow = vh - r.bottom - 12;
      if (spaceAbove >= popH || spaceAbove >= spaceBelow) {
        top = r.top - popH - 8;
        placedAbove = true;
      } else {
        top = r.bottom + 8;
        placedAbove = false;
      }
    }
    const clampedTop = Math.max(12, Math.min(vh - popH - 12, top));
    popover.style.left = Math.round(left) + 'px';
    popover.style.top = Math.round(clampedTop) + 'px';
    popover.style.bottom = 'auto';
    popover.style.transformOrigin = placedAbove ? 'bottom center' : 'top center';
  }

  function formatTaskStatus(status) {
    if (status === 'running') return ['run', '运行中'];
    if (status === 'completed') return ['ok', '已完成'];
    return ['err', status || '异常'];
  }

  function renderPopoverContents(pop) {
    if (!pop) return;
    const ov = overview;
    const health = (ov && ov.health) || {};
    const stats = (ov && ov.stats) || {};
    const prefs = (ov && ov.prefs) || {};
    const catalogModels = (ov && ov.catalog && Array.isArray(ov.catalog.models)) ? ov.catalog.models : [];
    const tasks = (ov && Array.isArray(ov.tasks)) ? ov.tasks.slice(0, 6) : [];

    const inTok = stats.totalInputTokens || 0;
    const cacheTok = stats.totalCacheReadTokens || 0;
    const cachePct = inTok > 0 ? Math.min(100, Math.round((cacheTok / inTok) * 100)) : 0;

    const head = el('div', { className: 'ab-head' }, [
      el('div', { className: 'ab-title-wrap' }, [
        el('span', { className: 'ab-title', text: 'AGY Buddy' }),
        el('span', { className: 'ab-pill-ver', text: 'v' + ((ov && ov.pluginVersion) || fingerprint.version) }),
      ]),
      el('div', { className: 'ab-actions' }, [
        el('button', {
          className: 'ab-btn',
          type: 'button',
          text: loading ? '同步中...' : '刷新',
          disabled: loading,
          onClick: () => refreshOverview({ refresh: true, expectedToken: openToken }),
        }),
        el('button', {
          className: 'ab-btn',
          type: 'button',
          text: '0积分测',
          disabled: loading,
          onClick: () => refreshOverview({ refresh: true, probeAuth: true, expectedToken: openToken }),
        }),
        el('button', {
          className: 'ab-btn',
          type: 'button',
          text: '独立窗',
          onClick: async () => {
            try {
              await ipcRenderer.invoke('agy-buddy:open-browser');
            } catch (err) {
              error = '打开浏览器失败: ' + formatErr(err);
              updatePillContent(getPill());
              if (isOpen) renderPopover();
            }
          },
        }),
        el('button', {
          className: 'ab-btn',
          type: 'button',
          text: '✕',
          attrs: { 'aria-label': '关闭小窗' },
          onClick: () => setOpen(false),
        }),
      ]),
    ]);

    const statusText = loading && !ov
      ? '正在唤醒并连接本地 Sidecar...'
      : error
        ? ('连接失败: ' + error)
        : !ov
          ? '等待连接本地 Sidecar...'
          : !health.installed
            ? '未检测到 codebuddy CLI'
            : health.ready
              ? ('CLI v' + (health.version || '?') + ' · 已就绪' + (health.authProbe ? (health.authProbe.ok ? ' (实测正常)' : ' (实测失败)') : ''))
              : ('CLI v' + (health.version || '?') + ' · 未登录');

    const statusLine = el('div', { className: 'ab-status' }, [
      el('span', { text: statusText }),
    ]);

    const children = [head, statusLine];

    if (error) {
      children.push(
        el('div', { className: 'ab-error-box' }, [
          el('span', { className: 'ab-error-text', text: error, title: error }),
          el('button', {
            className: 'ab-btn',
            type: 'button',
            text: loading ? '重试中...' : '重试',
            disabled: loading,
            onClick: () => refreshOverview({ refresh: false, expectedToken: openToken }),
          }),
        ])
      );
    }

    const kpis = el('div', { className: 'ab-kpis' }, [
      el('div', { className: 'ab-kpi' }, [
        el('div', { className: 'ab-kpi-k', text: '运行中' }),
        el('div', { className: 'ab-kpi-v', text: String(stats.runningTasks || 0) }),
      ]),
      el('div', { className: 'ab-kpi' }, [
        el('div', { className: 'ab-kpi-k', text: '累计任务' }),
        el('div', { className: 'ab-kpi-v', text: String(stats.totalTasks || 0) }),
      ]),
      el('div', { className: 'ab-kpi' }, [
        el('div', { className: 'ab-kpi-k', text: '实测积分' }),
        el('div', { className: 'ab-kpi-v', text: String(stats.totalCredits || 0) }),
      ]),
      el('div', { className: 'ab-kpi' }, [
        el('div', { className: 'ab-kpi-k', text: '缓存命中' }),
        el('div', { className: 'ab-kpi-v', text: cachePct + '%' }),
      ]),
    ]);

    const modelSelect = el('select', {
      className: 'ab-select',
      onChange: async (ev) => {
        const val = ev.target ? ev.target.value : '';
        try {
          await ipcRenderer.invoke('agy-buddy:set-default-model', val);
          if (isOpen) await refreshOverview({ refresh: false, expectedToken: openToken });
        } catch (err) {
          error = '保存默认模型失败: ' + formatErr(err);
          updatePillContent(getPill());
          if (isOpen) renderPopover();
        }
      },
    });
    modelSelect.appendChild(el('option', { value: '', text: '默认模型：跟随账号默认' }));
    for (const m of catalogModels) {
      if (!m || !m.cliSupported) continue;
      const label = m.id + ' (' + (m.effectiveCreditsLabel || '未知') + ')';
      modelSelect.appendChild(el('option', { value: m.id, text: label }));
    }
    modelSelect.value = prefs.defaultModel || '';

    const modelRow = el('div', { className: 'ab-row' }, [
      el('span', { className: 'ab-kpi-k', text: '默认模型' }),
      modelSelect,
    ]);

    const taskListEl = el('div', { className: 'ab-tasks' });
    if (tasks.length === 0) {
      taskListEl.appendChild(el('div', { className: 'ab-empty', text: '暂无子代理任务记录' }));
    } else {
      for (const t of tasks) {
        const pair = formatTaskStatus(t.status);
        const metaParts = [t.model || t.requested_model || 'default'];
        if (typeof t.credits === 'number') metaParts.push(t.credits + ' 积分');
        if (typeof t.elapsed_ms === 'number') metaParts.push((t.elapsed_ms / 1000).toFixed(1) + 's');

        const rightControls = [];
        if (t.status === 'running') {
          rightControls.push(
            el('button', {
              className: 'ab-btn',
              type: 'button',
              text: '中止',
              onClick: async () => {
                try {
                  await ipcRenderer.invoke('agy-buddy:cancel-task', t.task_id);
                  if (isOpen) await refreshOverview({ refresh: false, expectedToken: openToken });
                } catch (err) {
                  error = '中止任务失败: ' + formatErr(err);
                  updatePillContent(getPill());
                  if (isOpen) renderPopover();
                }
              },
            })
          );
        } else if (t.session_id) {
          rightControls.push(
            el('button', {
              className: 'ab-btn',
              type: 'button',
              text: '复制会话',
              onClick: async () => {
                try {
                  if (clipboard && typeof clipboard.writeText === 'function') {
                    await clipboard.writeText(String(t.session_id));
                  }
                } catch (err) {
                  error = '复制会话失败: ' + formatErr(err);
                  if (isOpen) renderPopover();
                }
              },
            })
          );
        }

        taskListEl.appendChild(
          el('div', { className: 'ab-task' }, [
            el('div', { className: 'ab-task-top' }, [
              el('span', { className: 'ab-badge ' + pair[0], text: pair[1] }),
              el('span', { className: 'ab-kpi-k', text: metaParts.join(' · ') }),
              ...rightControls,
            ]),
            el('div', { className: 'ab-task-prompt', text: t.prompt_preview || t.task_id }),
          ])
        );
      }
    }

    const foot = el('div', { className: 'ab-foot' }, [
      el('span', { text: fingerprint.label }),
      el('span', { text: 'Esc / 点击外部收起' }),
    ]);

    children.push(kpis, modelRow, taskListEl, foot);
    pop.replaceChildren(...children);
  }

  function renderPopover() {
    const pop = ensurePopoverMounted();
    const pill = getPill();
    if (!pop) {
      updatePillContent(pill);
      return;
    }
    syncVisibilityClasses(pop, pill);
    if (!isOpen) return;
    renderPopoverContents(pop);
    positionPopover(pop, pill);
  }

  async function refreshOverview(opts) {
    if (disposed) return;
    const o = opts && typeof opts === 'object' ? opts : {};
    const callToken = typeof o.expectedToken === 'number' ? o.expectedToken : openToken;
    if (!isOpen || callToken !== openToken) return;
    if (loading && activeRefreshToken === callToken && !o.refresh && !o.probeAuth) return;

    activeRefreshToken = callToken;
    loading = true;
    error = '';
    updatePillContent(getPill());
    if (isOpen) renderPopover();

    try {
      const res = await ipcRenderer.invoke('agy-buddy:get-overview', {
        refresh: Boolean(o.refresh),
        probeAuth: Boolean(o.probeAuth),
      });
      if (disposed || !isOpen || callToken !== openToken) return;
      const nextOverview = res && res.data ? res.data : null;
      if (!nextOverview) {
        throw new Error('Sidecar 返回了空的概览数据');
      }
      overview = nextOverview;
      badgeError = '';
      if (overview && overview.stats) {
        badge = {
          running: overview.stats.runningTasks || 0,
          total: overview.stats.totalTasks || 0,
          defaultModel: (overview.prefs && overview.prefs.defaultModel) || '',
        };
      }
    } catch (err) {
      if (disposed || !isOpen || callToken !== openToken) return;
      error = formatErr(err);
    } finally {
      if (!disposed && activeRefreshToken === callToken) {
        loading = false;
        updatePillContent(getPill());
        if (isOpen && callToken === openToken) {
          renderPopover();
        }
      }
    }
  }

  function setOpen(nextOpen) {
    if (disposed) return isOpen;
    isOpen = Boolean(nextOpen);
    openToken += 1;
    const myToken = openToken;

    const pop = ensurePopoverMounted();
    const pill = getPill();

    if (isOpen) {
      error = '';
      if (pop) {
        if (!overview && !loading) {
          loading = true;
        }
        if (!pop.children || pop.children.length === 0 || (!overview && loading)) {
          renderPopoverContents(pop);
        }
        positionPopover(pop, pill);
      } else {
        error = '宿主页面尚未就绪，无法挂载小窗容器';
      }
      syncVisibilityClasses(pop, pill);
      updatePillContent(pill);
      void refreshOverview({ refresh: false, expectedToken: myToken });
      return true;
    }

    loading = false;
    syncVisibilityClasses(pop, pill);
    updatePillContent(pill);
    return false;
  }

  function toggleOpen() {
    return setOpen(!isOpen);
  }

  function mountControls() {
    if (disposed) return;
    injectStyles();
    const pop = ensurePopoverMounted();
    if (pop) syncVisibilityClasses(pop, null);

    let pill = getPill();
    if (!pill) {
      pill = el('button', {
        id: ids.pill,
        type: 'button',
        attrs: {
          'data-agy-buddy-trigger': '1',
          'aria-haspopup': 'dialog',
          'aria-expanded': isOpen ? 'true' : 'false',
        },
      });
    }

    const inputBox = findInputBox();
    if (inputBox && inputBox.parentElement) {
      const statsSibling =
        inputBox.nextElementSibling && inputBox.nextElementSibling.id === 'gemini-neko-stats-bar'
          ? inputBox.nextElementSibling
          : null;
      const anchor = statsSibling || inputBox;
      pill.classList.toggle('is-floating-fallback', false);
      if (pill.previousElementSibling !== anchor) {
        anchor.insertAdjacentElement('afterend', pill);
      }
    } else {
      const host = doc.body || doc.documentElement;
      if (!host) return;
      pill.classList.toggle('is-floating-fallback', true);
      if (pill.parentElement !== host) {
        host.appendChild(pill);
      }
    }
    updatePillContent(pill);
  }

  function matchesDockSelector(node, selector, attrName) {
    if (!node) return false;
    if (typeof Element === 'function' && node instanceof Element && typeof node.closest === 'function') {
      return Boolean(node.closest(selector));
    }
    let cur = node;
    while (cur) {
      if (typeof cur.getAttribute === 'function' && cur.getAttribute(attrName) === '1') {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function mountGlobalListeners() {
    if (win && win.__AGY_BUDDY_DOCK_ABORT__ && typeof win.__AGY_BUDDY_DOCK_ABORT__.abort === 'function') {
      win.__AGY_BUDDY_DOCK_ABORT__.abort();
      win.__AGY_BUDDY_DOCK_ABORT__ = null;
    }
    if (dockAbort && typeof dockAbort.abort === 'function') {
      dockAbort.abort();
      dockAbort = null;
    }
    if (!AbortCtrlCtor || !doc || typeof doc.addEventListener !== 'function') return;
    dockAbort = new AbortCtrlCtor();
    if (win) win.__AGY_BUDDY_DOCK_ABORT__ = dockAbort;
    const signal = dockAbort.signal;

    // 1. Single capture-phase pointerdown delegation handles both trigger toggle and outside close
    doc.addEventListener(
      'pointerdown',
      (e) => {
        if (!e || e.button !== 0) return;
        const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
        const hitTrigger = path.some((node) =>
          matchesDockSelector(node, '[data-agy-buddy-trigger="1"]', 'data-agy-buddy-trigger'),
        );
        const hitPopover = path.some((node) =>
          matchesDockSelector(node, '[data-agy-buddy-popover="1"]', 'data-agy-buddy-popover'),
        );

        if (hitTrigger) {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          setOpen(!isOpen);
          return;
        }
        if (isOpen && !hitPopover) {
          setOpen(false);
        }
      },
      { capture: true, signal },
    );

    // 2. Capture-phase click interceptor only swallows default/propagation on trigger, never changes isOpen
    doc.addEventListener(
      'click',
      (e) => {
        if (!e) return;
        const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
        const hitTrigger = path.some((node) =>
          matchesDockSelector(node, '[data-agy-buddy-trigger="1"]', 'data-agy-buddy-trigger'),
        );
        if (hitTrigger) {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
        }
      },
      { capture: true, signal },
    );

    doc.addEventListener(
      'keydown',
      (e) => {
        if (!isOpen || !e || e.key !== 'Escape') return;
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        setOpen(false);
      },
      { capture: true, signal },
    );

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener(
        'resize',
        () => {
          if (!isOpen) return;
          const pop = getPopover();
          if (pop) positionPopover(pop, getPill());
        },
        { signal },
      );
    }
  }

  async function refreshBadge() {
    if (disposed) return;
    try {
      const res = await ipcRenderer.invoke('agy-buddy:get-badge');
      if (disposed) return;
      if (res && res.ok) {
        badgeError = '';
        badge = {
          running: res.running || 0,
          total: res.total || 0,
          defaultModel: res.defaultModel || '',
        };
        updatePillContent(getPill());
      } else if (res && res.error) {
        badgeError = formatErr(res.error);
        updatePillContent(getPill());
      }
    } catch (err) {
      if (disposed) return;
      badgeError = formatErr(err);
      updatePillContent(getPill());
    }
  }

  function boot() {
    if (disposed) return;
    onConsoleInfo('[AGY Buddy Dock] loaded v' + fingerprint.version + ' (' + fingerprint.buildHash + ')');
    mountGlobalListeners();
    mountControls();
    void refreshBadge();

    if (MutationObsCtor && !mountObserver) {
      const observeTarget = doc.documentElement || doc.body;
      if (observeTarget) {
        mountObserver = new MutationObsCtor(() => {
          if (mountDebounce || disposed) return;
          mountDebounce = setTimeout(() => {
            mountDebounce = null;
            if (disposed) return;
            try {
              mountControls();
            } catch (err) {
              error = '挂载控制条失败: ' + formatErr(err);
              updatePillContent(getPill());
            }
          }, 120);
        });
        mountObserver.observe(observeTarget, { childList: true, subtree: true });
      }
    }

    if (!pollTimer && pollIntervalMs > 0) {
      pollTimer = setInterval(() => {
        if (disposed || (doc && doc.hidden)) return;
        mountControls();
        void refreshBadge();
        if (isOpen && !loading) {
          void refreshOverview({ refresh: false, expectedToken: openToken });
        }
      }, pollIntervalMs);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    isOpen = false;
    openToken += 1;
    if (win && win.__AGY_BUDDY_DOCK_ABORT__ && win.__AGY_BUDDY_DOCK_ABORT__ === dockAbort) {
      try { delete win.__AGY_BUDDY_DOCK_ABORT__; } catch { win.__AGY_BUDDY_DOCK_ABORT__ = null; }
    }
    if (dockAbort && typeof dockAbort.abort === 'function') {
      dockAbort.abort();
      dockAbort = null;
    }
    if (mountObserver && typeof mountObserver.disconnect === 'function') {
      mountObserver.disconnect();
      mountObserver = null;
    }
    if (mountDebounce) {
      clearTimeout(mountDebounce);
      mountDebounce = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (win && win.__AGY_BUDDY_DOCK_CONTROLLER__ === controller) {
      try { delete win.__AGY_BUDDY_DOCK_CONTROLLER__; } catch { win.__AGY_BUDDY_DOCK_CONTROLLER__ = null; }
    }
  }

  const controller = {
    fingerprint,
    boot,
    dispose,
    mountControls,
    mountGlobalListeners,
    setOpen,
    toggleOpen,
    isOpen: () => isOpen,
    getOpenToken: () => openToken,
    getState: () => ({
      isOpen,
      openToken,
      loading,
      error,
      badgeError,
      hasOverview: Boolean(overview),
      badge,
    }),
    refreshOverview,
    refreshBadge,
  };

  if (win) {
    win.__AGY_BUDDY_DOCK_CONTROLLER__ = controller;
  }

  return controller;
}

    const controller = createDockController({
      doc: document,
      win: window,
      ipcRenderer,
      clipboard: typeof navigator !== 'undefined' ? navigator.clipboard : null,
      fingerprint: FINGERPRINT,
      ids: IDS,
      css: CSS,
    });

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        try {
          controller.boot();
        } catch (err) {
          try { console.error('[AGY Buddy Dock] boot error:', err); } catch {}
        }
      }, { once: true });
    } else {
      controller.boot();
    }
  } catch (err) {
    try { console.error('[AGY Buddy Dock] preload error:', err); } catch {}
  }
})(typeof ipcRenderer !== 'undefined' ? ipcRenderer : undefined);
