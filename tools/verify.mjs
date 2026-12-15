// Offline verification for dsh-archived-session-delete. Uses the real patched host
// libraries and the real plugin host half, with in-memory service fakes and a
// temporary directory as the Session's persisted artifacts. Never touches DSH
// user data.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = process.env.DSH_PACKAGES_DIR ?? process.argv[2]
if (!ROOT) {
  console.error('Usage: node tools/verify.mjs <path-to-@deepseek-ai>  (or set DSH_PACKAGES_DIR)')
  process.exit(2)
}
const PLUGIN = pathToFileURL(resolve(here, '..', 'lib', 'index.js')).href
// Bare-UUID ids are real: archived sessions created by Orca bot hosts use them.
const SESSION_ID = 'bcadf743-59b6-4d49-aec2-24dc267b23f5'
const OTHER_ID = 'session-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

const { WorkspaceRegistry } = await import(pathToFileURL(`${ROOT}/dsh-workspace/lib/index.js`).href)
const { SessionProjectionCache } = await import(pathToFileURL(`${ROOT}/dsh-session-projection-cache/lib/index.js`).href)
const { SessionController } = await import(pathToFileURL(`${ROOT}/dsh-api-session-controller/lib/index.js`).href)
const plugin = await import(PLUGIN)

// ---------------------------------------------------------------------------
// 1. WorkspaceRegistry.forgetSession
// ---------------------------------------------------------------------------
{
  const detached = []
  const setStateCalls = []
  const registry = {
    entities: new Map([['ws', { async detachSession(id) { detached.push(id) } }]]),
    headers: new Map([[SESSION_ID, {}], [OTHER_ID, {}]]),
    sessionPaths: new Map([[SESSION_ID, 'C:\\Work\\demo']]),
    missingSessionPaths: new Set(),
    invalidSessionPaths: new Map(),
    state: {
      initialized: true,
      workspaceIds: ['ws'],
      archivedSessionIds: [OTHER_ID, SESSION_ID],
      pinnedSessionIds: [SESSION_ID],
    },
    enqueueOperation(operation) { return operation() },
    requireState() { return this.state },
    async setState(state) { setStateCalls.push(state); this.state = state },
  }
  await WorkspaceRegistry.prototype.forgetSession.call(registry, SESSION_ID)
  assert.deepEqual(detached, [SESSION_ID])
  assert.deepEqual(registry.state.archivedSessionIds, [OTHER_ID])
  assert.deepEqual(registry.state.pinnedSessionIds, [])
  assert.equal(setStateCalls.length, 1)
  assert.equal(registry.headers.has(SESSION_ID), false)
  assert.equal(registry.headers.has(OTHER_ID), true)
  // A second call is a no-op: no entities changed and no durable write occurs.
  await WorkspaceRegistry.prototype.forgetSession.call(registry, SESSION_ID)
  assert.equal(setStateCalls.length, 1)
  console.log('PASS WorkspaceRegistry.forgetSession')
}

// ---------------------------------------------------------------------------
// 2. SessionProjectionCache.forget
// ---------------------------------------------------------------------------
{
  const timer = setTimeout(() => {}, 60_000)
  const session = { id: SESSION_ID }
  const dirty = new Map([[session, { pending: 3, timer }]])
  const deleted = []
  const cache = {
    dirty,
    markClean: SessionProjectionCache.prototype.markClean,
    requireTable() {
      return { async delete(id) { deleted.push(id); return true } }
    },
  }
  const removed = await SessionProjectionCache.prototype.forget.call(cache, SESSION_ID)
  assert.equal(removed, true)
  assert.deepEqual(deleted, [SESSION_ID])
  assert.equal(dirty.size, 0)
  console.log('PASS SessionProjectionCache.forget')
}

// ---------------------------------------------------------------------------
// 3. SessionController.disposeAgentForDeletion delegation
// ---------------------------------------------------------------------------
{
  assert.equal(typeof SessionController.prototype.disposeAgentForDeletion, 'function')
  const returned = await SessionController.prototype.disposeAgentForDeletion.call(
    { agents: { async disposeForDeletion(id) { return `disposed:${id}` } } },
    SESSION_ID,
  )
  assert.equal(returned, `disposed:${SESSION_ID}`)
  console.log('PASS SessionController.disposeAgentForDeletion delegates to the Agent controller')
}

// ---------------------------------------------------------------------------
// 4. Plugin host half over fake Cordis services
// ---------------------------------------------------------------------------
const temp = mkdtempSync(join(tmpdir(), 'dsh-archived-session-delete-test-'))
const sessionDir = join(temp, 'sessions', '--E-DSH--', SESSION_ID)
const otherDir = join(temp, 'sessions', '--E-DSH--', OTHER_ID)
mkdirSync(sessionDir, { recursive: true })
mkdirSync(otherDir, { recursive: true })
const logPath = join(sessionDir, 'session.v4.jsonl.zstd')
const otherLogPath = join(otherDir, 'session.v4.jsonl.zstd')
writeFileSync(logPath, 'test-artifact')
writeFileSync(otherLogPath, 'test-artifact')

const routes = new Map()
const calls = { disposed: [], forgot: [], cacheForgot: [] }
const emitted = []
const state = { archivedSessionIds: [SESSION_ID] }
let activity = []
const liveAgents = new Map()
const UNKNOWN_ID = 'session-ffffffff-ffff-ffff-ffff-ffffffffffff'
const ctx = {
  effect(fn) { fn() },
  webServer: { register(route) { routes.set(route.path, route); return () => {} } },
  workspaceRegistry: {
    get archivedSessionIds() { return state.archivedSessionIds },
    async forgetSession(id) {
      calls.forgot.push(id)
      state.archivedSessionIds = state.archivedSessionIds.filter(value => value !== id)
    },
  },
  sessionPersistence: {
    async stat(id) {
      if (id === SESSION_ID && existsSync(logPath)) return { location: { path: logPath } }
      if (id === OTHER_ID && existsSync(otherLogPath)) return { location: { path: otherLogPath } }
      return undefined
    },
  },
  sessionController: { async disposeAgentForDeletion(id) { calls.disposed.push(id); return true } },
  get(name) {
    if (name === 'sessionProjectionCache') {
      return { async forget(id) { calls.cacheForgot.push(id); return true } }
    }
    if (name === 'agents') return { get(id) { return liveAgents.get(id) } }
    return undefined
  },
  async waterfall() { return activity },
  emit(event, ...args) { emitted.push([event, ...args]) },
  logger: { info() {}, warn() {} },
}
plugin.apply(ctx)
assert.equal(typeof plugin.apply, 'function')
assert.deepEqual(plugin.inject, ['webServer', 'workspaceRegistry', 'sessionPersistence', 'sessionController'])
assert.deepEqual([...routes.keys()].sort(), ['/dsh-archived-session-delete/delete', '/dsh-archived-session-delete/status'])

function response() {
  let status = 0
  let body = ''
  return {
    writableEnded: false,
    writeHead(code) { status = code },
    end(chunk) { body += chunk ?? ''; this.writableEnded = true },
    get status() { return status },
    get json() { return JSON.parse(body) },
  }
}
function request(method, path, payload, contentType = 'application/json') {
  const req = Readable.from(payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))])
  req.method = method
  req.headers = { 'content-type': contentType }
  req.url = path
  return req
}
const owner = { principal: { kind: 'owner' } }
const guest = { principal: { kind: 'guest' } }
const deleteRoute = routes.get('/dsh-archived-session-delete/delete')
const statusRoute = routes.get('/dsh-archived-session-delete/status')

{
  const res = response()
  await statusRoute.handler(request('GET', '/dsh-archived-session-delete/status'), res, owner)
  assert.equal(res.status, 200)
  assert.equal(res.json.ready, true)
  assert.deepEqual(res.json.capabilities, { registryForget: true, controllerDispose: true, cacheForget: true })
  console.log('PASS status route reports ready')
}
{
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: SESSION_ID }), res, guest)
  assert.equal(res.status, 403)
  assert.equal(calls.disposed.length, 0)
  console.log('PASS non-owner rejected')
}
{
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: UNKNOWN_ID }), res, owner)
  assert.equal(res.status, 404)
  assert.equal(existsSync(logPath), true)
  assert.equal(calls.disposed.length, 0)
  assert.equal(emitted.length, 0)
  console.log('PASS unknown session rejected: ' + res.json.error)
}
{
  activity = [{ kind: 'turn' }]
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: SESSION_ID }), res, owner)
  assert.equal(res.status, 409)
  assert.equal(existsSync(logPath), true)
  assert.equal(calls.disposed.length, 0)
  assert.equal(emitted.length, 0)
  console.log('PASS busy session rejected: ' + res.json.error)
  activity = []
}
{
  liveAgents.set(OTHER_ID, { status: 'running' })
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: OTHER_ID }), res, owner)
  assert.equal(res.status, 409)
  assert.equal(existsSync(otherLogPath), true)
  assert.equal(calls.disposed.length, 0)
  assert.equal(emitted.length, 0)
  console.log('PASS live running session rejected: ' + res.json.error)
  liveAgents.delete(OTHER_ID)
}
{
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: SESSION_ID }), res, owner)
  assert.equal(res.status, 200, JSON.stringify(res.json))
  assert.equal(res.json.ok, true)
  assert.equal(res.json.disposedLiveAgent, true)
  assert.equal(res.json.removedArtifacts, true)
  assert.equal(res.json.cacheCleared, true)
  assert.deepEqual(calls.disposed, [SESSION_ID])
  assert.deepEqual(calls.forgot, [SESSION_ID])
  assert.deepEqual(calls.cacheForgot, [SESSION_ID])
  assert.deepEqual(emitted, [['api-session/removed', SESSION_ID]])
  assert.equal(existsSync(sessionDir), false)
  assert.equal(existsSync(join(temp, 'sessions', '--E-DSH--')), true)
  assert.deepEqual(state.archivedSessionIds, [])
  console.log('PASS archived idle session deleted: artifacts, registry record, cache cleaned, api-session/removed emitted')
}
{
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: OTHER_ID }), res, owner)
  assert.equal(res.status, 200, JSON.stringify(res.json))
  assert.equal(res.json.ok, true)
  assert.equal(res.json.removedArtifacts, true)
  assert.deepEqual(calls.disposed, [SESSION_ID, OTHER_ID])
  assert.deepEqual(calls.forgot, [SESSION_ID, OTHER_ID])
  assert.deepEqual(calls.cacheForgot, [SESSION_ID, OTHER_ID])
  assert.deepEqual(emitted, [['api-session/removed', SESSION_ID], ['api-session/removed', OTHER_ID]])
  assert.equal(existsSync(otherDir), false)
  assert.deepEqual(state.archivedSessionIds, [])
  console.log('PASS unarchived idle session deleted without requiring archive first')
}
{
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: SESSION_ID }), res, owner)
  assert.equal(res.status, 404)
  assert.equal(calls.disposed.length, 2)
  assert.equal(emitted.length, 2)
  console.log('PASS second delete is unknown/404 without repeating side effects')
}
{
  const res = response()
  await deleteRoute.handler(request('POST', '/dsh-archived-session-delete/delete', { sessionId: SESSION_ID }, 'text/plain'), res, owner)
  assert.equal(res.status, 415)
  const res2 = response()
  await deleteRoute.handler(request('GET', '/dsh-archived-session-delete/delete'), res2, owner)
  assert.equal(res2.status, 405)
  console.log('PASS method and content-type guards')
}

rmSync(temp, { recursive: true, force: true })
console.log('ALL VERIFICATIONS PASSED')
