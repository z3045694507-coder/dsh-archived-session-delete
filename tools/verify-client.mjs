// Exercises the browser half without Electron: evaluates the real Module
// Loader bundle with a minimal hook-capable fake React, fake primitives, and a
// fake Cordis context. Verifies the official-primitives confirmation modal.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const code = readFileSync(resolve(here, '..', 'lib', 'client.js'), 'utf8')
const SESSION_ID = 'session-2f744f84-f8b9-473f-b56f-266a489fa34c'

let definition = null
const reloads = []
const fetches = []
const window = {
  location: { href: 'http://127.0.0.1:64629/', reload() { reloads.push(Date.now()) } },
  __ModuleLoader__: { load(def) { definition = def } },
}
const sandbox = {
  window,
  document: undefined,
  URL,
  fetch: async (url, init) => {
    fetches.push({ url, init })
    return { ok: true, status: 200, async text() { return JSON.stringify({ ok: true }) } }
  },
  console,
  setTimeout,
  clearTimeout,
}
vm.runInNewContext(code, sandbox, { filename: 'dsh-archived-session-delete/lib/client.js' })
assert.ok(definition, 'bundle registered with the Module Loader')
assert.equal(definition.id, 'dsh-archived-session-delete')
assert.equal(typeof definition.meta, 'function')
const meta = definition.meta()
const css = meta.stylesheets['dsh-archived-session-delete/client.css'].text()
for (const cls of ['dshSd_deleteAction', 'dshSd_deleteStatus', 'dshSd_error', 'dshSd_scope', 'dshSd_rowIconButton', 'dshSd_rowDelete']) assert.match(css, new RegExp(cls))
assert.match(css, /--dsw-alias-state-error-primary/)
assert.match(css, /--dsw-alias-state-error-secondary/)
assert.match(css, /--dsw-alias-interactive-bg-hover/)
console.log('PASS bundle registers with Module Loader and ships token-styled CSS')

// Minimal hook-capable React stand-in. Each mounted instance keeps its own
// hook slots; tests explicitly re-render an instance after invoking callbacks.
const instances = new Map()
let currentInstance = null
const fakeReact = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat(Infinity) }
  },
  useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot() },
  useState(initial) {
    const inst = currentInstance
    const index = inst.cursor++
    if (!(index in inst.values)) inst.values[index] = typeof initial === 'function' ? initial() : initial
    return [inst.values[index], (value) => { inst.values[index] = typeof value === 'function' ? value(inst.values[index]) : value }]
  },
  useCallback(fn) { return fn },
}
function renderInstance(key, component, props) {
  let inst = instances.get(key)
  if (inst === undefined) { inst = { values: [], cursor: 0 }; instances.set(key, inst) }
  inst.cursor = 0
  currentInstance = inst
  return component(props)
}
function resetInstance(key) { instances.delete(key) }

const MenuItemButton = Symbol('MenuItemButton')
const Modal = Symbol('Modal')
const Button = Symbol('Button')
const Tooltip = Symbol('Tooltip')
const IconTrashOutlineRegular = Symbol('IconTrashOutlineRegular')
const exports = definition.factory((name) => {
  if (name === 'react') return fakeReact
  if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return { MenuItemButton, Modal, Button, Tooltip, IconTrashOutlineRegular }
  throw new Error(`unexpected require: ${name}`)
})
assert.equal(exports.name, 'archived-session-delete-ui')
assert.deepEqual([...exports.inject], ['slots', 'locale', 'workspaces', 'sessions', 'contextMenus'])
assert.equal(typeof exports.apply, 'function')

let archivedIds = [SESSION_ID]
const runningIds = new Set()
const list = {
  subscribe() { return () => {} },
  getSnapshot() { return { archivedSessionIds: archivedIds } },
}
const sessionList = {
  subscribe() { return () => {} },
  getSnapshot() { return { byId: { [SESSION_ID]: { running: runningIds.has(SESSION_ID) } } } },
}
const dictionaries = {}
const registrations = {}
const menuContributions = new Map()
const ctx = {
  effect(fn) { return fn() },
  locale: {
    register(ns, dicts) { dictionaries[ns] = dicts; return () => {} },
    bind(ns) { return (key) => dictionaries[ns].zh[key] },
  },
  contextMenus: {
    register(contribution) { menuContributions.set(contribution.id, contribution); return () => menuContributions.delete(contribution.id) },
  },
  get(name) {
    if (name === 'workspaces') return { list }
    if (name === 'sessions') return { list: sessionList }
    return undefined
  },
  slots: {
    inject(name, fn) { fn(); assert.ok(name === 'contextMenu.icon' || name === 'shell.overlay' || name === 'sidebar.workspaces.session.row.action', name); return () => {} },
    register(options, component) { registrations[options.name] = { options, component }; return () => {} },
  },
}
exports.apply(ctx)
assert.ok(dictionaries.dshSessionDelete?.zh && dictionaries.dshSessionDelete?.en, 'locale dictionaries registered')
const iconRegistration = registrations['contextMenu.icon']
const rowRegistration = registrations['sidebar.workspaces.session.row.action']
const overlayRegistration = registrations['shell.overlay']
assert.ok(iconRegistration && rowRegistration && overlayRegistration, 'menu icon + row action + overlay entries registered')
assert.equal(iconRegistration.options.key, 'dshSessionDelete.trash')
assert.equal(iconRegistration.component, IconTrashOutlineRegular)
assert.equal(rowRegistration.component.name, 'DeleteArchivedRowButton')
assert.equal(overlayRegistration.component.name, 'DeleteConfirmDialog')
const injected = rowRegistration.options.inject()
const t = (key, vars) => dictionaries.dshSessionDelete.zh[key].replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ''))

const overlayProps = { t }
const menuContribution = menuContributions.get('session.dsh-permanent-delete')
assert.ok(menuContribution, 'structured context-menu contribution registered')
assert.equal(menuContribution.target, 'session')
assert.equal(menuContribution.order, 650)
assert.ok(menuContribution.order > 600, 'permanent delete sorts after built-in Archive (order 600)')
const menuTarget = { sessionId: SESSION_ID, displayTitle: '一个测试会话' }
const observedSources = menuContribution.observe(menuTarget)
assert.equal(observedSources.length, 2)
assert.equal(observedSources[0], sessionList)
assert.equal(observedSources[1], ctx.locale)
const menuSignal = new AbortController().signal

// Nothing is pending initially: the overlay renders null.
assert.equal(renderInstance('dialog', overlayRegistration.component, overlayProps), null)

// Running sessions do not offer permanent deletion.
runningIds.add(SESSION_ID)
assert.equal((await menuContribution.resolve(menuTarget, menuSignal)).length, 0)
runningIds.delete(SESSION_ID)

// Every idle session — archived or not — resolves to an afterContent danger
// action ordered after Archive, with the stock trash glyph and no extra
// separator, so the menu footer reads: Archive above, permanent Delete below.
archivedIds = []
const ordinaryActions = await menuContribution.resolve(menuTarget, menuSignal)
assert.equal(ordinaryActions.length, 1)
const ordinaryAction = ordinaryActions[0]
assert.equal(ordinaryAction.id, 'permanent-delete')
assert.equal(ordinaryAction.label, '永久删除')
assert.equal(ordinaryAction.icon.key, 'dshSessionDelete.trash')
assert.equal(ordinaryAction.danger, true)
assert.equal(ordinaryAction.afterContent, true)
assert.equal(ordinaryAction.separatorBefore, undefined, 'no separator between Archive and permanent Delete')
assert.equal(typeof ordinaryAction.run, 'function')
archivedIds = [SESSION_ID]
const archivedActions = await menuContribution.resolve(menuTarget, menuSignal)
assert.equal(archivedActions.length, 1)
assert.equal(archivedActions[0].label, '永久删除')
assert.equal(archivedActions[0].afterContent, true)
assert.equal(archivedActions[0].danger, true)
assert.equal(fetches.length, 0)

// Archived rows also get a hover trash icon button using the stock glyph,
// official Tooltip and theme error color; ordinary rows get nothing.
const rowProps = {
  sessionId: SESSION_ID,
  displayTitle: '一个测试会话',
  subscribe: injected.subscribe,
  getSnapshot: injected.getSnapshot,
  subscribeSessions: injected.subscribeSessions,
  getSessionsSnapshot: injected.getSessionsSnapshot,
  t,
}
archivedIds = []
assert.equal(renderInstance('row', rowRegistration.component, rowProps), null)
archivedIds = [SESSION_ID]
runningIds.add(SESSION_ID)
assert.equal(renderInstance('row', rowRegistration.component, rowProps), null)
runningIds.delete(SESSION_ID)
const rowAction = renderInstance('row', rowRegistration.component, rowProps)
assert.equal(rowAction.type, Tooltip)
assert.equal(rowAction.props.label, '永久删除')
assert.equal(rowAction.props.side, 'bottom')
assert.equal(rowAction.props.align, 'end')
assert.equal(rowAction.props.delayMs, 500)
assert.equal(rowAction.props.portal, true)
const rowButton = rowAction.children[0]
assert.equal(rowButton.type, 'button')
assert.equal(rowButton.props.type, 'button')
assert.equal(rowButton.props.className, 'dshSd_rowIconButton dshSd_rowDelete')
assert.equal(rowButton.props['aria-label'], '永久删除')
assert.equal(rowButton.children[0].type, IconTrashOutlineRegular)
assert.equal(rowButton.children[0].props.size, 14)
rowButton.props.onClick()
assert.equal(fetches.length, 0, 'trash button only raises the confirmation request')
const dialogFromRow = renderInstance('dialog', overlayRegistration.component, overlayProps)
assert.equal(typeof dialogFromRow.type, 'function')
assert.equal(dialogFromRow.props.request.sessionId, SESSION_ID)
const modalFromRow = renderInstance('form', dialogFromRow.type, dialogFromRow.props)
modalFromRow.props.footer.children[0].props.onClick()
assert.equal(renderInstance('dialog', overlayRegistration.component, overlayProps), null)
resetInstance('form')
console.log('PASS archived rows render red stock trash icon button; click opens the same official confirmation')

// Running the structured action raises the same frame-wide confirmation
// request; it must NOT send any request yet.
archivedActions[0].run()
assert.equal(fetches.length, 0)
const dialogElement = renderInstance('dialog', overlayRegistration.component, overlayProps)
assert.equal(typeof dialogElement.type, 'function')
assert.equal(dialogElement.type.name, 'DeleteConfirmForm')
assert.equal(dialogElement.props.request.sessionId, SESSION_ID)
assert.equal(dialogElement.props.request.displayTitle, '一个测试会话')

// The form is the official Modal with title, description, warning list, and
// outline buttons; the destructive action uses the red error color class.
let modal = renderInstance('form', dialogElement.type, dialogElement.props)
assert.equal(modal.type, Modal)
assert.equal(modal.props.open, true)
assert.equal(modal.props.title, '永久删除此会话？')
assert.equal(modal.props.closeLabel, '关闭')
assert.equal(modal.props.description, '“一个测试会话”将被永久删除，且无法恢复。')
assert.equal(typeof modal.props.onClose, 'function')
const footer = modal.props.footer
assert.equal(footer.type, fakeReact.Fragment)
const [cancelButton, confirmButton] = footer.children
assert.equal(cancelButton.type, Button)
assert.equal(cancelButton.props.variant, 'outline')
assert.equal(cancelButton.props.disabled, false)
assert.equal(cancelButton.props['data-modal-autofocus'], '')
assert.deepEqual(cancelButton.children, ['取消'])
assert.equal(confirmButton.type, Button)
assert.equal(confirmButton.props.variant, 'outline')
assert.equal(confirmButton.props.className, 'dshSd_deleteAction')
assert.equal(confirmButton.props.disabled, false)
assert.deepEqual(confirmButton.children, ['永久删除'])
const scope = modal.children[0]
assert.equal(scope.type, 'ul')
assert.equal(scope.props.className, 'dshSd_scope')
assert.equal(scope.children.length, 3)
assert.deepEqual(scope.children.map(li => li.children[0]), [
  '会话的全部消息记录与本地日志', '工作区归属与归档记录', '会话标题等界面缓存',
])
assert.equal(modal.children[1], null, 'no pending status at rest')
assert.equal(modal.children[2], null, 'no error at rest')
console.log('PASS menu raises official Modal confirmation (title, description, scope list, outline buttons, red destructive action)')

// Cancel closes the dialog without sending a request.
cancelButton.props.onClick()
assert.equal(renderInstance('dialog', overlayRegistration.component, overlayProps), null)
assert.equal(fetches.length, 0)
resetInstance('form')

// Reopen, confirm: while the POST is in flight the dialog stays open, both
// buttons are disabled, and the pending status is visible.
archivedActions[0].run()
let dialog2 = renderInstance('dialog', overlayRegistration.component, overlayProps)
modal = renderInstance('form', dialog2.type, dialog2.props)
confirmButton.props.onClick
modal.props.footer.children[1].props.onClick()
modal = renderInstance('form', dialog2.type, dialog2.props)
assert.equal(modal.props.footer.children[0].props.disabled, true)
assert.equal(modal.props.footer.children[1].props.disabled, true)
assert.equal(modal.children[1].type, 'div')
assert.equal(modal.children[1].props.role, 'status')
assert.deepEqual(modal.children[1].children, ['正在删除…'])
assert.equal(modal.children[2], null)
await new Promise(resolve => setTimeout(resolve, 20))
assert.equal(fetches.length, 1)
assert.equal(fetches[0].url, 'http://127.0.0.1:64629/dsh-archived-session-delete/delete')
assert.equal(fetches[0].init.method, 'POST')
assert.equal(fetches[0].init.headers['content-type'], 'application/json')
assert.equal(fetches[0].init.credentials, 'same-origin')
assert.deepEqual(JSON.parse(fetches[0].init.body), { sessionId: SESSION_ID })
assert.equal(reloads.length, 0, 'success must not reload the page')
assert.equal(renderInstance('dialog', overlayRegistration.component, overlayProps), null, 'dialog closes on success')
console.log('PASS confirm disables buttons, shows “正在删除…”, POSTs the session id, then closes without reloading')

// Failure keeps the dialog open, restores buttons, and shows the Host error
// inline as an alert instead of a native alert box.
resetInstance('form')
archivedActions[0].run()
let dialog3 = renderInstance('dialog', overlayRegistration.component, overlayProps)
const originalFetch = sandbox.fetch
sandbox.fetch = async () => ({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, error: '删除后端尚未加载：请重启 DSH。' }) } })
modal = renderInstance('form', dialog3.type, dialog3.props)
modal.props.footer.children[1].props.onClick()
await new Promise(resolve => setTimeout(resolve, 20))
modal = renderInstance('form', dialog3.type, dialog3.props)
assert.equal(modal.props.footer.children[0].props.disabled, false)
assert.equal(modal.props.footer.children[1].props.disabled, false)
assert.equal(modal.children[1], null)
assert.equal(modal.children[2].type, 'div')
assert.equal(modal.children[2].props.role, 'alert')
assert.deepEqual(modal.children[2].children, ['删除失败：删除后端尚未加载：请重启 DSH。'])
assert.equal(reloads.length, 0)
sandbox.fetch = originalFetch
// Closing via Modal onClose dismisses the failed dialog.
modal.props.onClose()
assert.equal(renderInstance('dialog', overlayRegistration.component, overlayProps), null)
console.log('PASS Host failure shown inline in official dialog; close/cancel dismisses it')
console.log('ALL CLIENT VERIFICATIONS PASSED')
