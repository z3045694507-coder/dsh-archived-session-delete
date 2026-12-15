/**
 * dsh-archived-session-delete — Host half.
 *
 * Exposes two owner-only HTTP routes on the DSH web server:
 *   POST /dsh-archived-session-delete/delete  { sessionId }  -> permanently deletes one archived Session
 *   GET  /dsh-archived-session-delete/status                 -> capability probe used during installation checks
 *
 * Deletion is deliberately restricted to Sessions in the registry's archive
 * set. The sequence is:
 *   1. validate the request and confirm the Session is archived and idle;
 *   2. remember the persisted artifact directory, then dispose the live Agent
 *      retained by the Session controller (flushes and closes its write handle);
 *   3. remove the Session-owned log directory from disk;
 *   4. forget the Session in the Workspace registry (membership, archive, pin);
 *   5. drop its projection-cache row.
 * Steps 2-5 require the host-side companion patch (see tools/patch-host-libs.mjs).
 */
import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'

export const name = 'dsh-archived-session-delete'
export const inject = ['webServer', 'workspaceRegistry', 'sessionPersistence', 'sessionController']

const DELETE_PATH = '/dsh-archived-session-delete/delete'
const STATUS_PATH = '/dsh-archived-session-delete/status'
// Session ids are opaque branded strings: current desktop sessions use
// `session-<uuid>`, while sessions created by other hosts (for example Orca
// bot sessions) are bare UUIDs. Membership in archivedSessionIds is the
// authoritative check; this pattern only rejects unsafe/empty input.
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/
const MAX_BODY_BYTES = 16 * 1024

function httpError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function sendJson(response, status, payload) {
  if (response.writableEnded) return
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  response.end(body)
}

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw httpError(413, '请求体过大。')
    chunks.push(buffer)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw === '') return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw httpError(400, '请求体不是合法的 JSON。')
  }
}

function isOwner(peer) {
  return peer?.principal?.kind === 'owner'
}

/**
 * Register the owner-only routes on the Host web server.
 * @param ctx - Cordis context with webServer, workspaceRegistry, sessionPersistence, and sessionController.
 */
export function apply(ctx) {
  const inFlight = new Map()

  function capabilities() {
    const cache = ctx.get('sessionProjectionCache')
    return {
      registryForget: typeof ctx.workspaceRegistry?.forgetSession === 'function',
      controllerDispose: typeof ctx.sessionController?.disposeAgentForDeletion === 'function',
      cacheForget: typeof cache?.forget === 'function',
    }
  }

  function assertReady() {
    const caps = capabilities()
    if (!caps.registryForget || !caps.controllerDispose) {
      throw httpError(503, '删除后端尚未加载：请完全退出并重新启动 DSH 后再试。')
    }
  }

  async function assertIdle(sessionId) {
    let activity
    try {
      activity = await ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
    } catch (error) {
      throw httpError(409, `无法确认会话是否已停止：${String(error?.message ?? error)}`)
    }
    if (Array.isArray(activity) && activity.length > 0) {
      throw httpError(409, '该会话仍有进行中的工作，请等待其停止后再删除。')
    }
  }

  async function deleteSession(sessionId) {
    const registry = ctx.workspaceRegistry
    if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
      throw httpError(400, '会话 ID 无效。')
    }
    assertReady()
    const snapshot = await ctx.sessionPersistence.stat(sessionId)
    const liveAgent = ctx.get('agents')?.get?.(sessionId)
    const archived = registry.archivedSessionIds.includes(sessionId)
    // Permanent deletion is available for any ordinary Session, archived or
    // not. An id that is neither persisted, live, nor accounted for in the
    // archive set is unknown (or already deleted) and must not report success.
    if (snapshot === undefined && liveAgent === undefined && !archived) {
      throw httpError(404, '会话不存在或已被删除。')
    }
    await assertIdle(sessionId)
    if (liveAgent?.status === 'running') {
      throw httpError(409, '该会话仍在运行，请先停止后再删除。')
    }
    const artifactPath = snapshot?.location?.path
    const artifactDir = typeof artifactPath === 'string' && artifactPath.length > 0
      ? dirname(artifactPath)
      : undefined

    // Flush and release any live Agent first: after this resolves the Session
    // has no write handle, so removing its files cannot race a final append.
    const disposedLiveAgent = await ctx.sessionController.disposeAgentForDeletion(sessionId)

    let removedArtifacts = false
    if (artifactDir !== undefined) {
      await rm(artifactDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
      removedArtifacts = true
    }

    // Registry bookkeeping is removed only after the durable logs are gone.
    await registry.forgetSession(sessionId)

    let cacheCleared = false
    const cache = ctx.get('sessionProjectionCache')
    if (typeof cache?.forget === 'function') {
      try {
        cacheCleared = await cache.forget(sessionId)
      } catch (error) {
        ctx.logger?.warn?.(`session-delete: projection cache cleanup for "${sessionId}" failed: ${String(error)}`)
      }
    }

    // Live Agents already emit api-session/removed through session/disposed.
    // Cold Sessions have no live Agent, so emit once here to let every open
    // client drop the row immediately without reloading the page. Duplicate
    // removals are idempotent in the client SessionManager.
    try {
      ctx.emit('api-session/removed', sessionId)
    } catch (error) {
      ctx.logger?.warn?.(`session-delete: removal notification for "${sessionId}" failed: ${String(error)}`)
    }

    ctx.logger?.info?.(
      `session-delete: deleted archived session "${sessionId}" (liveAgentDisposed=${String(disposedLiveAgent)}, artifactsRemoved=${String(removedArtifacts)}, cacheCleared=${String(cacheCleared)})`,
    )
    return {
      sessionId,
      disposedLiveAgent,
      removedArtifacts,
      artifactDir: removedArtifacts ? artifactDir : null,
      cacheCleared,
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATUS_PATH,
    handler: (request, response, peer) => {
      if (!isOwner(peer)) return sendJson(response, 403, { ok: false, error: '仅 DSH 所有者可查看删除功能状态。' })
      if (request.method !== 'GET') return sendJson(response, 405, { ok: false, error: 'GET only' })
      const caps = capabilities()
      return sendJson(response, 200, { ok: true, ready: caps.registryForget && caps.controllerDispose, capabilities: caps })
    },
  }), 'session-delete: status route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: DELETE_PATH,
    handler: async (request, response, peer) => {
      try {
        if (!isOwner(peer)) return sendJson(response, 403, { ok: false, error: '仅 DSH 所有者可删除会话。' })
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'POST only' })
        const contentType = String(request.headers['content-type'] ?? '').toLowerCase()
        if (!contentType.startsWith('application/json')) {
          return sendJson(response, 415, { ok: false, error: 'Content-Type 必须为 application/json。' })
        }
        const body = await readJson(request)
        const sessionId = body?.sessionId
        if (typeof sessionId !== 'string') throw httpError(400, '缺少 sessionId。')
        let task = inFlight.get(sessionId)
        if (task === undefined) {
          task = deleteSession(sessionId)
          inFlight.set(sessionId, task)
          const cleanup = () => { if (inFlight.get(sessionId) === task) inFlight.delete(sessionId) }
          task.then(cleanup, cleanup)
        }
        const result = await task
        return sendJson(response, 200, { ok: true, ...result })
      } catch (error) {
        const status = Number.isInteger(error?.status) ? error.status : 500
        if (status >= 500) ctx.logger?.warn?.(`session-delete: ${String(error?.stack ?? error)}`)
        return sendJson(response, status, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'session-delete: delete route')
}
