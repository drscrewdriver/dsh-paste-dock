# Changelog

## 0.2.9 (2026-12-14)

**重打 0.2.9：0.2.8 的 tag CI 止于产物一致性，dist 里的星标页脚版本没重建。**

- dist/client.js 重建：星标页脚 ver.textContent 由 v0.2.7 推进到 v0.2.9（CI 的 git diff --exit-code -- dist 因此不再红）。
- 源码与声明面与 0.2.8 一致。
- 验证：npm run build 后 git diff dist 与提交一致；version-guard --check 退 0。

## 0.2.8 (2026-12-13)

**0.3 线上启动即抛 ToolRegistryUnavailableError：改为守卫式探测，兼容声明同批放宽。**

- src/index.ts 启动自检里的 ctx.tools.get(save_paste) 在 0.3 走 selectRoot，未就绪时直接抛 ToolRegistryUnavailableError，宿主报 1 entry did not activate。
- 改为守卫式探测（yes / no / unknown 三态），未就绪不再抛错。
- 声明面：engines.dsh 抬到 <0.4.0-0，React peer 放宽 ^18.2.0 || ^19.0.0。
- 验证：0.3.0-rc.1 保留场冒烟由 FAIL not-activated 转 OK（HTTP 303），0.2.2-rc.5 同装同绿。
