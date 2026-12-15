// dsh-archived-session-delete — browser half (plain Module Loader bundle, no build step).
// Adds a destructive item to the "..." menu of archived Session rows and an
// official-primitives Modal confirmation in the frame-wide shell.overlay slot.
window.__ModuleLoader__.load({ id: 'dsh-archived-session-delete', factory: (require) => {
  var module = { exports: {} }
  var exports = module.exports
  Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

  const React = require('react')
  const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client')
  const SCRIPT_URL = typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : ''

  const NS = 'dshSessionDelete'
  const zh = {
    'menu.delete': '永久删除',
    'action.delete': '永久删除',
    'confirm.title': '永久删除此会话？',
    'confirm.desc': '“{title}”将被永久删除，且无法恢复。',
    'confirm.scopeLabel': '将被永久删除的内容',
    'confirm.scope.log': '会话的全部消息记录与本地日志',
    'confirm.scope.registry': '工作区归属与归档记录',
    'confirm.scope.cache': '会话标题等界面缓存',
    'confirm.cancel': '取消',
    'confirm.action': '永久删除',
    'confirm.pending': '正在删除…',
    'confirm.close': '关闭',
    'error.failed': '删除失败：{message}',
  }
  const en = {
    'menu.delete': 'Delete permanently',
    'action.delete': 'Delete permanently',
    'confirm.title': 'Permanently delete this session?',
    'confirm.desc': '“{title}” will be permanently deleted. This cannot be undone.',
    'confirm.scopeLabel': 'Permanently deleted',
    'confirm.scope.log': 'All messages and local session logs',
    'confirm.scope.registry': 'Workspace membership and archive record',
    'confirm.scope.cache': 'Session title and interface cache',
    'confirm.cancel': 'Cancel',
    'confirm.action': 'Delete permanently',
    'confirm.pending': 'Deleting…',
    'confirm.close': 'Close',
    'error.failed': 'Delete failed: {message}',
  }

  // The dialog must outlive the row menu that opened it, so the request lives
  // in a module-level external store observed by the shell.overlay entry.
  let pendingDelete = null
  const pendingListeners = new Set()
  function setPendingDelete(next) {
    pendingDelete = next
    for (const listener of [...pendingListeners]) listener()
  }
  function subscribePending(listener) {
    pendingListeners.add(listener)
    return () => { pendingListeners.delete(listener) }
  }
  function getPendingDelete() { return pendingDelete }

  function apiUrl(path) {
    try {
      const page = new URL(window.location.href)
      const base = SCRIPT_URL ? new URL(SCRIPT_URL, page) : page
      return new URL(path.replace(/^\/+/, ''), base.origin + '/').toString()
    } catch {
      return path
    }
  }

  async function performDelete(sessionId) {
    try {
      const response = await fetch(apiUrl('/dsh-archived-session-delete/delete'), {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })
      const text = await response.text().catch(() => '')
      let data = null
      try { data = text ? JSON.parse(text) : null } catch { data = null }
      if (!response.ok || !data || data.ok !== true) {
        return { ok: false, error: (data && data.error) || ('HTTP ' + response.status) }
      }
      return { ok: true, data }
    } catch (error) {
      return { ok: false, error: String(error && error.message ? error.message : error) }
    }
  }

  function DeleteArchivedRowButton(props) {
    const sessionId = props.sessionId
    const displayTitle = props.displayTitle
    const t = props.t
    const subscribe = props.subscribe
    const getSnapshot = props.getSnapshot
    const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    const subscribeSessions = props.subscribeSessions
    const getSessionsSnapshot = props.getSessionsSnapshot
    const sessionsSnapshot = React.useSyncExternalStore(subscribeSessions, getSessionsSnapshot, getSessionsSnapshot)
    const summary = sessionsSnapshot && sessionsSnapshot.byId ? sessionsSnapshot.byId[sessionId] : undefined
    const archived = Boolean(snapshot && Array.isArray(snapshot.archivedSessionIds) && snapshot.archivedSessionIds.includes(sessionId))
    if (!archived || (summary && summary.running)) return null
    return React.createElement(primitives.Tooltip, {
      label: t('action.delete'),
      side: 'bottom',
      align: 'end',
      delayMs: 500,
      portal: true,
    }, React.createElement('button', {
      type: 'button',
      className: 'dshSd_rowIconButton dshSd_rowDelete',
      'aria-label': t('action.delete'),
      onClick: () => {
        setPendingDelete({ sessionId, displayTitle: displayTitle || sessionId })
      },
    }, React.createElement(primitives.IconTrashOutlineRegular, { size: 14 })))
  }

  function DeleteConfirmForm(props) {
    const request = props.request
    const t = props.t
    const deletingState = React.useState(false)
    const deleting = deletingState[0]
    const setDeleting = deletingState[1]
    const errorState = React.useState(null)
    const error = errorState[0]
    const setError = errorState[1]

    const close = React.useCallback(() => {
      if (deleting) return
      setPendingDelete(null)
    }, [deleting])

    const confirm = React.useCallback(() => {
      if (deleting) return
      setDeleting(true)
      setError(null)
      void performDelete(request.sessionId).then((result) => {
        if (result.ok) {
          // The Host already emitted api-session/removed and the Workspace feed
          // published the archive-set change; closing the dialog reveals the
          // updated sidebar immediately without a page refresh.
          setPendingDelete(null)
          return
        }
        setDeleting(false)
        setError(result.error)
      })
    }, [deleting, request.sessionId])

    const scope = React.createElement('ul', {
      className: 'dshSd_scope',
      'aria-label': t('confirm.scopeLabel'),
    },
    React.createElement('li', { key: 'log' }, t('confirm.scope.log')),
    React.createElement('li', { key: 'registry' }, t('confirm.scope.registry')),
    React.createElement('li', { key: 'cache' }, t('confirm.scope.cache')))

    return React.createElement(primitives.Modal, {
      open: true,
      onClose: close,
      closeLabel: t('confirm.close'),
      title: t('confirm.title'),
      description: t('confirm.desc', { title: request.displayTitle }),
      footer: React.createElement(React.Fragment, null,
        React.createElement(primitives.Button, {
          variant: 'outline',
          disabled: deleting,
          'data-modal-autofocus': '',
          onClick: close,
        }, t('confirm.cancel')),
        React.createElement(primitives.Button, {
          variant: 'outline',
          className: 'dshSd_deleteAction',
          disabled: deleting,
          onClick: confirm,
        }, t('confirm.action'))),
    },
    scope,
    deleting ? React.createElement('div', { className: 'dshSd_deleteStatus', role: 'status' }, t('confirm.pending')) : null,
    error !== null ? React.createElement('div', { className: 'dshSd_error', role: 'alert' }, t('error.failed', { message: error })) : null)
  }

  function DeleteConfirmDialog(props) {
    const request = React.useSyncExternalStore(subscribePending, getPendingDelete, getPendingDelete)
    if (request === null) return null
    return React.createElement(DeleteConfirmForm, { key: request.sessionId, request, t: props.t })
  }

  function apply(ctx) {
    ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-archived-session-delete: dictionaries')
    const workspaces = ctx.get('workspaces')
    const list = workspaces.list
    const subscribe = (listener) => list.subscribe(listener)
    const getSnapshot = () => list.getSnapshot()
    const sessions = ctx.get('sessions')
    const sessionList = sessions.list
    const subscribeSessions = (listener) => sessionList.subscribe(listener)
    const getSessionsSnapshot = () => sessionList.getSnapshot()
    const t = ctx.locale.bind(NS)
    // Register the stock trash glyph for the structured menu action. The
    // contribution is afterContent with order 650, so it renders after the
    // built-in Archive action (order 600) in the menu footer, without its own
    // separator: Archive above, permanent Delete below.
    ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
      name: 'contextMenu.icon',
      key: 'dshSessionDelete.trash',
    }, primitives.IconTrashOutlineRegular))
    ctx.effect(() => ctx.contextMenus.register({
      id: 'session.dsh-permanent-delete',
      target: 'session',
      order: 650,
      observe: () => [sessionList, ctx.locale],
      resolve: ({ sessionId, displayTitle }) => {
        const snapshot = sessionList.getSnapshot()
        const summary = snapshot && snapshot.byId ? snapshot.byId[sessionId] : undefined
        if (summary && summary.running) return []
        return [{
          id: 'permanent-delete',
          label: t('menu.delete'),
          icon: { key: 'dshSessionDelete.trash' },
          danger: true,
          afterContent: true,
          run: () => {
            setPendingDelete({ sessionId, displayTitle: displayTitle || sessionId })
          },
        }]
      },
    }), 'dsh-archived-session-delete: permanent delete menu contribution')
    // Archived rows get an official-style hover icon button next to the other
    // row actions: the stock trash glyph in the theme's error color.
    ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
      name: 'sidebar.workspaces.session.row.action',
      id: 'dsh-archived-session-delete.row-delete',
      order: 650,
      locale: NS,
      inject: () => ({ subscribe, getSnapshot, subscribeSessions, getSessionsSnapshot }),
    }, DeleteArchivedRowButton))
    // Frame-wide layer: the confirmation outlives the row menu that opened it.
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'dsh-archived-session-delete.delete-confirm',
      locale: NS,
    }, DeleteConfirmDialog))
  }

  exports.name = 'archived-session-delete-ui'
  exports.inject = ['slots', 'locale', 'workspaces', 'sessions', 'contextMenus']
  exports.apply = apply
  return module.exports
}, meta: () => ({ stylesheets: { 'dsh-archived-session-delete/client.css': { text: () => [
  '.dshSd_deleteAction:not(:disabled){color:var(--dsw-alias-state-error-primary)}',
  '.dshSd_deleteStatus{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
  '.dshSd_error{margin-top:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}',
  '.dshSd_scope{margin:0 0 8px;padding-left:18px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}',
  '.dshSd_scope li{overflow-wrap:anywhere}',
  '.dshSd_rowIconButton{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px;border:none;border-radius:var(--dsw-radius-xs);padding:0;background:transparent;cursor:pointer;color:var(--dsw-alias-label-tertiary)}',
  '.dshSd_rowIconButton>svg{width:14px;height:14px}',
  '.dshSd_rowIconButton:focus-visible{outline-offset:-2px}',
  '.dshSd_rowDelete{color:var(--dsw-alias-state-error-primary)}',
  '@media (hover:hover){.dshSd_rowDelete:hover{color:var(--dsw-alias-state-error-secondary);background:var(--dsw-alias-interactive-bg-hover)}}',
  '.dshSd_rowDelete:active{background:var(--dsw-alias-interactive-bg-active)}',
].join('') } } }) })
