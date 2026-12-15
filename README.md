# dsh-archived-session-delete

给 DeepSeek Harness（DSH）补上真正的永久删除：每个未运行会话的 `…` 菜单里多出带**官方垃圾桶图标的红色危险项「永久删除」**；已归档会话行悬停时还会直接出现一个**红色垃圾桶图标按钮**。点击后弹出与 DSH 官方归档确认同款的 Modal，确认后永久删除日志、工作区/归档记录和缓存，**不刷新页面、不转圈，会话行即时消失**。

> 当前针对 **DSH Desktop `0.3.0-rc.2`（Windows）** 编写并实测。它包含对 DSH 宿主库的补丁，不是纯前端插件；DSH 升级后可能需要按新版代码重新适配。

## 功能

- **原装红色垃圾桶**：归档会话行悬停操作区新增红色垃圾桶按钮，复用 DSH 官方 `IconTrashOutlineRegular`（14px）、`Tooltip`（底部延迟提示）与行内图标按钮的 24×24 / `--dsw-radius-xs` 尺寸规范；图标使用主题错误色 `--dsw-alias-state-error-primary`，悬停为 `--dsw-alias-state-error-secondary` 加官方交互背景，按下用 `--dsw-alias-interactive-bg-active`。
- **菜单里的原装「永久删除」**：通过官方 `ctx.contextMenus.register` 注册为结构化 `session` 动作，`order: 650`、`afterContent: true`、`danger: true`，图标通过 `contextMenu.icon` 槽注册官方 `IconTrashOutlineRegular`。它排在官方「归档」（`order: 600`、`afterContent: true`）之后且不另加分隔线，所以菜单里是**归档在上、永久删除在下**。已归档和未归档的空闲会话都能用，不必先归档。
- **只对未运行会话出现**：客户端订阅会话列表，`running` 为 true 的会话不显示菜单项，已归档行也不显示悬停垃圾桶；后端仍会独立校验「会话存在、已空闲、请求者为 DSH 所有者」——未知会话返回 404，仍有 activity 或 live Agent 处于 running 返回 409。
- **官方风格确认框**：复用 DSH 自己的 `Modal`、`Button` 原语与主题 token（`--dsw-alias-state-error-primary` 等），挂在 `shell.overlay` 上，不随菜单卸载；支持取消、右上角关闭、Esc、点遮罩，删除进行中不会误关。
- **说明清楚**：标题、会话名、不可恢复提示，以及将被删除的三类内容（消息日志、归档/工作区记录、界面缓存）。
- **安全销毁活跃 Agent**：仍驻留内存的空闲 Agent（无论是否归档）会先走 `AgentHandle.dispose()`，刷盘并关闭写句柄后再删文件；运行中的会话拒绝删除。
- **彻底清理三类数据**：会话日志目录、Workspace 注册表里的归属/归档/置顶记录、投影缓存行。
- **无刷新更新**：宿主删除完成后发出 `api-session/removed`，Workspace feed 同步推送归档名单；前端只关闭弹窗，侧栏由现有响应式状态更新。
- **兼容多种会话 ID**：`session-<uuid>` 和 Orca bot 等宿主创建的裸 UUID 都支持，ID 只按不透明字符串做安全校验。
- **失败可见**：错误直接显示在弹窗内，可重试或取消，不弹系统 `alert`。

## 和 GitHub 上现有项目的关系

截至 2026-12-15，GitHub 上已经有几个同类 DSH 会话删除插件，功能各有侧重：

| 项目 | 许可 | 特点 |
|---|---|---|
| [hualiong/dsh-session-delete](https://github.com/hualiong/dsh-session-delete) | MIT | 侧栏会话菜单删除，清日志、投影缓存与工作区记账；可选向 Agent 暴露删除工具，拒绝删除调用者自身和运行中的会话。 |
| [xohmai/dsh-session-delete](https://github.com/xohmai/dsh-session-delete) | Apache-2.0 | 设置页集中管理归档/全部会话，删除先进回收站可还原，支持批量删除、孤儿会话过滤和子会话级联删除，功能最完整。 |
| [yhPrime/dsh-session-delete](https://github.com/yhPrime/dsh-session-delete) | MIT | 会话行「⋯」菜单删除，日志与缓存移到操作系统回收站；另有工作空间归档功能。 |
| [xwhking/dsh-session-trash](https://github.com/xwhking/dsh-session-trash) | MIT | 删除进插件自带回收站，默认保留 3 天，可恢复、彻底删除或清空，带回收站面板。 |

本项目的定位不同：**最小化的会话永久删除 + 原装红色垃圾桶菜单项/快捷按钮 + 官方风格确认框 + 正确的宿主生命周期清理 + 无刷新更新**。它没有回收站、批量删除、级联删除或 Agent 工具；如果你需要这些能力，上面几个成熟项目可能更合适。

本仓库代码为独立实现，未复制上述项目的代码。

## 安装

需要 Node.js 20+ 与已解包的 DSH Desktop `0.3.0-rc.2`。以下步骤以 Windows 为例。

### 1. 给宿主库打补丁

找到 DSH 的 `@deepseek-ai` 包目录，例如：

```text
<DSH 安装目录>\resources\app\dsh\node_modules\@deepseek-ai
```

在仓库根目录运行：

```powershell
node tools/patch-host-libs.mjs --root "<DSH 安装目录>\resources\app\dsh\node_modules\@deepseek-ai"
```

脚本会先备份原始文件到 `.host-backup/`，再给三个包的 `lib/index.js` 打补丁（只改实际运行的构建产物，不改 `src/`）。每个文件先校验全部锚点再写入；若你的 DSH 版本锚点不一致，会报 `anchor not found`，不会写出半截文件。已经打过补丁会明确提示。

### 2. 放入插件并注册

把仓库里的 `package.json`、`cordis.patch.yml`、`lib/` 复制到 desktop profile 的 `node_modules` 下，目录名用 `dsh-archived-session-delete`：

```powershell
$profile = Join-Path $env:USERPROFILE '.dsh\profiles\desktop'
$target = Join-Path $profile 'node_modules\dsh-archived-session-delete'
New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item package.json, cordis.patch.yml -Destination $target -Force
Copy-Item lib -Destination $target -Recurse -Force
```

然后编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`，在 `dsh.profile.bundles` 数组末尾加入：

```json
"dsh-archived-session-delete"
```

### 3. 重启一次 DSH

完全退出 DSH（包括托盘图标）再打开。宿主库补丁需要重启后才会被 Node 加载；之后正常删除任何空闲会话都不需要再重启。客户端 UI 改动由 DSH 的 client HMR 自动热更新。

## 使用

1. 在任意未运行会话行上点 `…`，菜单底部会出现带红色垃圾桶图标的 **永久删除**；已归档会话还可以直接点行上悬停出现的红色垃圾桶快捷按钮。两者打开同一个确认弹窗。
2. 在官方风格弹窗里核对会话名、说明与删除范围，点 **永久删除**。
3. 按钮短暂禁用并显示「正在删除…」；成功后弹窗关闭，会话行即时从侧栏消失，页面不刷新。失败时错误内联显示，可重试或取消。

运行中的会话不显示删除入口；如果恰好在请求期间开始运行，后端会返回 409 并在弹窗内提示先停止。

## 删除范围

| 数据 | 处理 |
|---|---|
| 会话日志目录 `<DSH_HOME>\sessions\<工作区键>\<会话ID>\`（含 `session.v4.jsonl.zstd`） | 递归删除 |
| `storages\workspace.json` 中的 `archivedSessionIds`、`pinnedSessionIds` 与工作区 `sessionIds` | 通过 WorkspaceRegistry 写链移除并落盘 |
| `storages\session_projcache\sessions\<会话ID>.json` | 通过 SessionProjectionCache 删除并落盘 |
| 内存中仍驻留的该会话空闲 Agent（如有） | 先 `handle.dispose()`，再删文件 |
| 其他会话、工作区目录、共享附件对象存储 | 不动 |
| 该会话派生的子智能体会话（独立会话 ID，如有） | 不连带删除 |

删除不可恢复，没有回收站或撤销。

## 工作原理

宿主插件注册两个仅 owner Peer 可访问的精确路由：

- `POST /dsh-archived-session-delete/delete`，body `{ "sessionId": "..." }`
- `GET /dsh-archived-session-delete/status`，返回宿主补丁能力探测

删除顺序：

1. 校验 `sessionId` 为非空安全不透明字符串，且存在于 `archivedSessionIds`。
2. 询问 `workspace/session-activity`；仍有进行中的工作则返回 409。
3. `sessionPersistence.stat(id)` 取得日志路径；调用 `sessionController.disposeAgentForDeletion(id)` 销毁控制器持有的空闲 Agent 句柄（运行中或非本控制器创建的 live Agent 会拒绝）。
4. `rm` 该会话独占的日志目录。
5. `workspaceRegistry.forgetSession(id)`：对各 `WorkspaceEntity` 调 `detachSession`，清理索引，更新 `archivedSessionIds`/`pinnedSessionIds` 并落盘。
6. `sessionProjectionCache.forget(id)`：取消脏写定时器并删除缓存行。
7. `ctx.emit('api-session/removed', id)`；冷会话由这里补发，活跃会话在 `session/disposed` 时已发过一次，客户端重复移除是幂等的。
8. 返回 `{ ok: true, disposedLiveAgent, removedArtifacts, cacheCleared }`；前端关闭弹窗，不调用 `location.reload()`。

配套的宿主库补丁（见 `tools/patch-host-libs.mjs`）：

- `@deepseek-ai/dsh-workspace`：`WorkspaceRegistry.forgetSession(sessionId)`。
- `@deepseek-ai/dsh-api-session-controller`：`ApiSessionAgentController` 保存 `resume/create` 返回的 `AgentHandle`，在 `agent/disposed` 时清理；新增 `disposeForDeletion(sessionId)`；`SessionController.disposeAgentForDeletion(sessionId)` 转发给它。
- `@deepseek-ai/dsh-session-projection-cache`：`SessionProjectionCache.forget(id)`。storage-domain 的 put/delete 在同一串行队列，`session/disposed` 触发的最终 checkpoint 写入排在删除之前，删除为最后状态。

## 验证

```powershell
$env:DSH_PACKAGES_DIR = "<DSH 安装目录>\resources\app\dsh\node_modules\@deepseek-ai"
node tools/verify.mjs
node tools/verify-client.mjs
```

- `tools/verify.mjs`：导入真实已打补丁的宿主库和插件 Host 半侧，用内存假服务与临时目录验证：归档/置顶/工作区归属清理；缓存 `forget` 清定时器并删行；路由仅 owner；未知会话 404；仍有 activity 409；live Agent running 409；已归档空闲会话与非归档空闲会话都能成功删除，临时会话目录消失而父目录保留、三项服务均被调用、发出 `api-session/removed`；重复删除 404 且无重复副作用；错误方法与 Content-Type 被拒。
- `tools/verify-client.mjs`：在 `node:vm` 中加载真实客户端 bundle，用最小 hook 版假 React、假 `Modal`/`Button`/`Tooltip`/`IconTrashOutlineRegular` 与假 `contextMenus` 服务验证：结构化贡献 `target: 'session'`、`order: 650`（大于归档的 600）、`afterContent: true`、无独立 `separatorBefore`；`contextMenu.icon` 槽注册官方垃圾桶图标；运行中的会话 resolve 为空；未归档与已归档的空闲会话都返回 `danger` 动作（文字「永久删除」）；已归档行在行操作槽渲染 `Tooltip` + 24×24 红色垃圾桶按钮（`aria-label`「永久删除」、底部提示），点击垃圾桶只抬起同一个确认请求；弹窗标题/说明、三行删除范围、禁用态与「正在删除…」、内联 `role=alert` 错误；取消不发请求；确认后 POST 正确 URL/body、成功后关闭弹窗且 `location.reload()` 调用次数为 0。

两套验证都不会触碰真实 DSH 用户数据。

## 兼容性与限制

- 仅针对 DSH Desktop `0.3.0-rc.2` 的构建产物实测；其他版本若编译结果不同，补丁脚本会拒绝写入。
- DSH 更新、重装或 `dsh-purge-community` 等宿主补丁工具重新应用时，可能覆盖这三个包的 `lib/`。届时菜单/删除报 503 或 404 时，需要重新运行补丁脚本并重启 DSH。
- 插件依赖本仓库对宿主类新增的方法；它不是 DSH 官方公开扩展 API，不保证跨版本稳定。
- 仅删除目标会话自身；共享附件对象与独立子智能体会话不清理。
- 没有回收站、批量删除、级联删除、Agent 工具或设置页。

## License

[MIT](LICENSE)
