// Applies the dsh-archived-session-delete host-side changes to the built
// libraries that the running DSH process actually imports. Originals are
// backed up before the first write; anchors are checked before any write so a
// different DSH version fails loudly instead of producing a half-patched file.
//
// Usage:
//   node tools/patch-host-libs.mjs --root "<dsh-app>/dsh/node_modules/@deepseek-ai" [--backup <dir>]
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
let root = process.env.DSH_PACKAGES_DIR
let backupRoot = resolve(here, '..', '.host-backup')
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--root') root = args[++i]
  else if (args[i] === '--backup') backupRoot = resolve(args[++i])
  else if (!args[i].startsWith('-') && root === undefined) root = args[i]
}
if (!root) {
  console.error('Usage: node tools/patch-host-libs.mjs --root "<dsh-app>/dsh/node_modules/@deepseek-ai" [--backup <dir>]')
  process.exit(2)
}
if (!existsSync(root)) {
  console.error(`Host packages directory not found: ${root}`)
  process.exit(2)
}
const MARK = 'dsh-archived-session-delete'

function edit(relative, replacements) {
  const file = join(root, relative)
  let text = readFileSync(file, 'utf8')
  if (text.includes(MARK)) throw new Error(`${relative} already carries the ${MARK} patch`)
  for (const [label, find, replace] of replacements) {
    const first = text.indexOf(find)
    if (first < 0) throw new Error(`${relative}: anchor not found for ${label}`)
    if (text.indexOf(find, first + find.length) >= 0) throw new Error(`${relative}: anchor not unique for ${label}`)
    text = text.slice(0, first) + replace + text.slice(first + find.length)
    console.log(`patched ${relative}: ${label}`)
  }
  const backupFile = join(backupRoot, relative)
  if (!existsSync(backupFile)) {
    mkdirSync(dirname(backupFile), { recursive: true })
    copyFileSync(file, backupFile)
    console.log(`backed up ${relative}`)
  }
  writeFileSync(file, text, 'utf8')
}

// ---------------------------------------------------------------------------
// @deepseek-ai/dsh-workspace: WorkspaceRegistry.forgetSession(sessionId)
// ---------------------------------------------------------------------------
edit('dsh-workspace/lib/index.js', [[
  'WorkspaceRegistry.forgetSession',
  [
    '\tunarchiveSession(sessionId) {',
    '\t\treturn this.enqueueOperation(async () => {',
    '\t\t\tconst state = this.requireState();',
    '\t\t\tif (!state.archivedSessionIds.includes(sessionId)) return;',
    '\t\t\tawait this.ctx.parallel("workspace/session-unarchiving", { sessionId });',
    '\t\t\tawait this.setState({',
    '\t\t\t\t...state,',
    '\t\t\t\tarchivedSessionIds: state.archivedSessionIds.filter((id) => id !== sessionId)',
    '\t\t\t});',
    '\t\t});',
    '\t}',
  ].join('\n'),
  [
    '\tunarchiveSession(sessionId) {',
    '\t\treturn this.enqueueOperation(async () => {',
    '\t\t\tconst state = this.requireState();',
    '\t\t\tif (!state.archivedSessionIds.includes(sessionId)) return;',
    '\t\t\tawait this.ctx.parallel("workspace/session-unarchiving", { sessionId });',
    '\t\t\tawait this.setState({',
    '\t\t\t\t...state,',
    '\t\t\t\tarchivedSessionIds: state.archivedSessionIds.filter((id) => id !== sessionId)',
    '\t\t\t});',
    '\t\t});',
    '\t}',
    '\t/* dsh-archived-session-delete: forget every registry trace of a deleted Session. */',
    '\tforgetSession(sessionId) {',
    '\t\treturn this.enqueueOperation(async () => {',
    '\t\t\tfor (const entity of this.entities.values()) await entity.detachSession(sessionId);',
    '\t\t\tthis.headers.delete(sessionId);',
    '\t\t\tthis.sessionPaths.delete(sessionId);',
    '\t\t\tthis.missingSessionPaths.delete(sessionId);',
    '\t\t\tthis.invalidSessionPaths.delete(sessionId);',
    '\t\t\tconst state = this.requireState();',
    '\t\t\tconst archivedSessionIds = state.archivedSessionIds.filter((id) => id !== sessionId);',
    '\t\t\tconst pinnedSessionIds = state.pinnedSessionIds.filter((id) => id !== sessionId);',
    '\t\t\tif (archivedSessionIds.length === state.archivedSessionIds.length && pinnedSessionIds.length === state.pinnedSessionIds.length) return;',
    '\t\t\tawait this.setState({',
    '\t\t\t\t...state,',
    '\t\t\t\tarchivedSessionIds,',
    '\t\t\t\tpinnedSessionIds',
    '\t\t\t});',
    '\t\t});',
    '\t}',
  ].join('\n'),
]])

// ---------------------------------------------------------------------------
// @deepseek-ai/dsh-api-session-controller: retain AgentHandles, add disposal
// ---------------------------------------------------------------------------
edit('dsh-api-session-controller/lib/index.js', [
  [
    'ApiSessionAgentController.handles field',
    '\timageAdmissionChains = /* @__PURE__ */ new WeakMap();\n',
    '\timageAdmissionChains = /* @__PURE__ */ new WeakMap();\n\t/* dsh-archived-session-delete: handles created here, for safe teardown before deletion. */\n\thandles = /* @__PURE__ */ new Map();\n',
  ],
  [
    'ApiSessionAgentController.initialize listener',
    [
      '\t\t\treturn found.agent.ctx;',
      '\t\t});',
      '\t}',
      '\t/**',
      '\t* Resolve or resume one ordinary Session, deduplicating concurrent resumes.',
    ].join('\n'),
    [
      '\t\t\treturn found.agent.ctx;',
      '\t\t});',
      '\t\t/* dsh-archived-session-delete: forget handles torn down by any other path. */',
      '\t\tctx.on("agent/disposed", ({ agent }) => {',
      '\t\t\tconst handle = this.handles.get(agent.id);',
      '\t\t\tif (handle?.agent === agent) this.handles.delete(agent.id);',
      '\t\t});',
      '\t}',
      '\t/**',
      '\t* Resolve or resume one ordinary Session, deduplicating concurrent resumes.',
    ].join('\n'),
  ],
  [
    'ApiSessionAgentController.resumeObserved handle capture',
    [
      '\t\treturn (await this.ctx.agents.resume({',
      '\t\t\tresumeSessionId: sessionId,',
      '\t\t\tagentOptions: this.agentOptions(),',
      '\t\t\tsetup: composition.setup',
      '\t\t})).agent;',
      '\t}',
    ].join('\n'),
    [
      '\t\tconst handle = await this.ctx.agents.resume({',
      '\t\t\tresumeSessionId: sessionId,',
      '\t\t\tagentOptions: this.agentOptions(),',
      '\t\t\tsetup: composition.setup',
      '\t\t});',
      '\t\tthis.handles.set(sessionId, handle);',
      '\t\treturn handle.agent;',
      '\t}',
      '\t/* dsh-archived-session-delete: dispose an idle, controller-owned Agent before deleting its Session. */',
      '\tasync disposeForDeletion(sessionId) {',
      '\t\tconst handle = this.handles.get(sessionId);',
      '\t\tconst live = this.ctx.agents.get(sessionId);',
      '\t\tif (live === void 0) {',
      '\t\t\tthis.handles.delete(sessionId);',
      '\t\t\treturn false;',
      '\t\t}',
      '\t\tif (handle === void 0 || handle.agent !== live) throw new Error("session \\"" + sessionId + "\\" has a live Agent that this controller did not create; refusing to delete it");',
      '\t\tif (live.status === "running") throw new Error("session \\"" + sessionId + "\\" is still running; stop it before deleting");',
      '\t\tthis.handles.delete(sessionId);',
      '\t\tawait handle.dispose();',
      '\t\treturn true;',
      '\t}',
    ].join('\n'),
  ],
  [
    'ApiSessionAgentController.createAgent handle capture',
    [
      '\t\treturn (await this.ctx.agents.create({',
      '\t\t\tsessionId,',
      '\t\t\tagentOptions: this.agentOptions(),',
      '\t\t\tmeta: {',
      '\t\t\t\tcwd: await this.canonical(cwd),',
      '\t\t\t\t...composition.agentPreset === void 0 ? {} : { agentPreset: composition.agentPreset }',
      '\t\t\t},',
      '\t\t\tsetup: composition.setup',
      '\t\t})).agent;',
      '\t}',
    ].join('\n'),
    [
      '\t\tconst handle = await this.ctx.agents.create({',
      '\t\t\tsessionId,',
      '\t\t\tagentOptions: this.agentOptions(),',
      '\t\t\tmeta: {',
      '\t\t\t\tcwd: await this.canonical(cwd),',
      '\t\t\t\t...composition.agentPreset === void 0 ? {} : { agentPreset: composition.agentPreset }',
      '\t\t\t},',
      '\t\t\tsetup: composition.setup',
      '\t\t});',
      '\t\tthis.handles.set(sessionId, handle);',
      '\t\treturn handle.agent;',
      '\t}',
    ].join('\n'),
  ],
  [
    'SessionController.disposeAgentForDeletion',
    '\t\tresolveAgent(sessionId) {\n\t\t\treturn this.agents.resolveAgent(sessionId);\n\t\t}\n',
    '\t\tresolveAgent(sessionId) {\n\t\t\treturn this.agents.resolveAgent(sessionId);\n\t\t}\n\t\t/* dsh-archived-session-delete: tear down the retained idle Agent of a Session about to be deleted. */\n\t\tdisposeAgentForDeletion(sessionId) {\n\t\t\treturn this.agents.disposeForDeletion(sessionId);\n\t\t}\n',
  ],
])

// ---------------------------------------------------------------------------
// @deepseek-ai/dsh-session-projection-cache: forget(id)
// ---------------------------------------------------------------------------
edit('dsh-session-projection-cache/lib/index.js', [[
  'SessionProjectionCache.forget',
  [
    '\tasync put(id, identity, rows) {',
    '\t\tconst detached = snapshotJsonValue(rows);',
    '\t\tif (detached === void 0) throw new TypeError("projection checkpoint is not losslessly JSON-serializable (a unit state violates the plain-JSON contract)");',
    '\t\tawait this.requireTable().put(id, {',
    '\t\t\tidentity,',
    '\t\t\trows: detached',
    '\t\t});',
    '\t}',
    '\trequireTable() {',
  ].join('\n'),
  [
    '\tasync put(id, identity, rows) {',
    '\t\tconst detached = snapshotJsonValue(rows);',
    '\t\tif (detached === void 0) throw new TypeError("projection checkpoint is not losslessly JSON-serializable (a unit state violates the plain-JSON contract)");',
    '\t\tawait this.requireTable().put(id, {',
    '\t\t\tidentity,',
    '\t\t\trows: detached',
    '\t\t});',
    '\t}',
    '\t/* dsh-archived-session-delete: drop every cached checkpoint derived from one deleted Session. */',
    '\tasync forget(id) {',
    '\t\tfor (const [session, state] of this.dirty) {',
    '\t\t\tif (session.id !== id) continue;',
    '\t\t\tthis.markClean(session);',
    '\t\t\tthis.dirty.delete(session);',
    '\t\t}',
    '\t\treturn await this.requireTable().delete(id);',
    '\t}',
    '\trequireTable() {',
  ].join('\n'),
]])

console.log(`All host libraries patched. Originals are in ${backupRoot}`)
