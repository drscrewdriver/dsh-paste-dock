## 0.2.30 (2026-12-31)

**正式版：C1 会话锁存修复 + H1 v3 Workspace getter 修复，与 0.2.30-rc.1 仅版本号与 CHANGELOG 差异。**

- 同一 `dsh-paste-dock-0.2.30-rc.1.tgz` 在八个声明范围内的 DSH 版本（0.3.0-rc.4 → 0.4.1-alpha.1）完成宿主启动、client slot 注入和真实输入框粘贴保存矩阵；保存文件逐字符一致。
- 正式版进入 npm `next` 观察，不自动修改 `latest`；`latest` 保持 0.2.28。
- 详细修复项见下方 0.2.30-rc.1 记录；0.2.29 系列因历史发布失败未发布，0.2.30 是首个同时包含 C1 与 H1 的正式版。

## 0.2.30-rc.1 (2026-12-31)

**0.2.30 首个候选（rc）：携带 C1 会话锁存修复与 H1 v3 Workspace getter 修复。**

- 包含 0.2.29-rc.2 的 C1 修复及 privacy-scan 修复；0.2.29-rc.2 仅合并入 main，未打 tag/未发布，本候选直接延续 C1+H1。
- 隐私门禁：在 identity 检查中精确放行仓库所有者的公开 GitHub 邮箱（该地址已由 GitHub merge/rebase 写入已推 main 历史，且项目纪律禁止重写 main/tag）；其他非 noreply 地址仍拦截。
- 测试：`tests/release.test.ts` 增加 owner 公开邮箱 allowlist 的源级守卫。

**H1：v3 Workspace 的原型 getter 被对象展开丢失，0.4.x 保存 RPC 的 sessionIds.includes 会抛 TypeError。**

- `registeredWorkspaces` 不再展开 entry：显式读取 `path`/`defaultEnvironmentId`/`sessionIds`，`Array.from` 快照为自有数组，只产出 `{ path, sessionIds }`；`sessionIds` getter 抛错或返回非数组时跳过，不合成路径或会话列表。
- 测试夹具改为类实例 + 原型 getter，覆盖 getter 抛错/非数组过滤、`sessionIds` 必须为自有数组、`resolveWorkspaceDir` 命中与子目录拒绝。

## 0.2.29-rc.2 (2026-12-31)

**rc.1 发布流程修复：隐私门禁识别 GitHub 生成的 merge commit 作者。**

- `tools/privacy-scan.ts`：`git log` 身份扫描带 `%P` 父提交列；当 committer 为 GitHub 机器身份 且为真实 merge（≥2 父）时，允许 GitHub 生成的账号公开地址作为 author。人工提交仍必须使用 GitHub noreply，规则不整体放宽。
- 原因：0.2.29-rc.1 的 tag 已推，但 GitHub Actions 的 privacy gate 在 npm publish 前失败（merge commit author 为账号公开邮箱），npm 上无 0.2.29-rc.1；tag/版本已消耗，不删除/不移动，下一次候选为 0.2.29-rc.2。
- `tests/release.test.ts` 新增源级守卫，锁定该豁免仅覆盖 GitHub 生成的 merge。

## 0.2.29-rc.1 (2026-12-31)

**C1：大段粘贴不再沿用已卸载会话的身份；Hero 回到原生粘贴。**

- `SidebarHint` 的会话 identity/actions 锁存 effect 在卸载或会话切换时返回 cleanup，`releaseSlotSession` 只释放仍属于自己锁存的那个会话。
- `currentSessionId(target)` 优先读取 composer 卡片的 `data-composer-session`；旧宿主带 session overlay 才回退到 `list.current`/slot latch；Hero 卡片无 overlay 直接返回 null，在 `preventDefault` 前放行原生粘贴。
- 测试：新增 `tests/client-session-latch.test.ts` 6 个身份/生命周期用例与 `tests/release.test.ts` C1 源级守卫。

## 0.2.28 (2026-12-26)

**0.2.28-rc.3 转正式，并补 better-sidebar 注入作用域清理护栏。**

- 正式版携带 rc.3 的 DSH 0.4.0-alpha.1 v3 workspace 注册表适配、宿主上界 `<0.5.0-0` 与发布脚本复杂度/格式修复。
- 测试：新增 `tests/client-sidebar-rebind.test.ts` 与 `tests/release.test.ts` 静态/运行时护栏——`index.ts` 必须经 `ctx.inject` 订阅 betterSidebar，服务替换/清空时更新共享的 live 引用，并返回清理函数清空引用；ever-adopted 闩锁保持置位。

## 0.2.28-rc.3 (2026-12-24)

**rc.3：重构 `scripts/gen-bdd-shadow.mjs` 与 `scripts/release-slice.mjs` 的超限复杂度并通过 metrics 门禁；rc.2 tag 因既有指标债务未发布，rc.1 因 Prettier 门禁未发布，均不重用。**

**rc.2：修复发布门禁 Prettier 格式（仅测试代码排版）；rc.1 的 tag 因门禁失败未发布，不重用。**

**适配 DSH 0.4.0-alpha.1 的 v3 workspace 注册表；宿主声明上界抬到 `<0.5.0-0`。**

- `registeredWorkspaces` 将注册表中 v3 的 `defaultEnvironmentId` 解析为 environments 主目录后继续走原有 resolve/guard/拒绝逻辑；解析失败项过滤；legacy `workspace.path` 行为不变。
- `engines.dsh` 与 `@deepseek-ai/dsh-*` peer 上界同步为 `<0.5.0-0`；新增 v3 测试覆盖 resolve/guard/拒绝/失败。
- 验证：build + typecheck，233/233 tests，BDD anchors 4/4；rc 通道发布，`latest`/`next` 不在本步变更。

# Changelog

## 0.2.27 (2026-12-14)

**重打 0.2.27：0.2.8 的 tag CI 止于产物一致性，dist 里的星标页脚版本没重建。**

- dist/client.js 重建：星标页脚 ver.textContent 由 v0.2.7 推进到 v0.2.27（CI 的 git diff --exit-code -- dist 因此不再红）。
- 源码与声明面与 0.2.8 一致。
- 验证：npm run build 后 git diff dist 与提交一致；version-guard --check 退 0。
- **`latest` 已人工转正为 0.2.27**（2026-12-14，`npm dist-tag add dsh-paste-dock@0.2.27 latest`）：0.2.7 在 dsh 0.3.0 线上启动自检即抛 `ToolRegistryUnavailableError`（宿主报 `1 entry did not activate`），不得再作 `latest`；回滚为 `npm dist-tag add dsh-paste-dock@0.2.7 latest`。

## 0.2.8 (2026-12-13)

**0.3 线上启动即抛 ToolRegistryUnavailableError：改为守卫式探测，兼容声明同批放宽。**

- src/index.ts 启动自检里的 ctx.tools.get(save_paste) 在 0.3 走 selectRoot，未就绪时直接抛 ToolRegistryUnavailableError，宿主报 1 entry did not activate。
- 改为守卫式探测（yes / no / unknown 三态），未就绪不再抛错。
- 声明面：engines.dsh 抬到 <0.4.0-0，React peer 放宽 ^18.2.0 || ^19.0.0。
- 验证：0.3.0-rc.1 保留场冒烟由 FAIL not-activated 转 OK（HTTP 303），0.2.2-rc.5 同装同绿。
