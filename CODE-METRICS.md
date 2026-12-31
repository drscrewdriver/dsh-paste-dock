# CODE-METRICS.md — dsh-paste-dock 代码度量报告（防屎山 P2）

> 生成命令：`npm run metrics`（node tools/metrics.ts）；生成时间：2026-12-31T11:25:11.624Z
> 度量对象：`scripts/**/*.ts` + `smoke.ts`；`src/*.ts` 由 tsc 守门、`tests/` 自证、构建产物不度量。解析器 = typescript 编译器 API（espree 不吃类型注解）。
> 阈值：圈复杂度 ≤10、认知复杂度 ≤15（超限 = 红名单，metrics exit 1）。

## 1. 总览

- 度量文件数：10；函数总数：153；**超限函数数：0**
- 圈复杂度最高：10；认知复杂度最高：13

## 2. 超限红名单（重构/拆分优先级）

**无（当前基线健康）**

## 3. 全量函数清单

| 文件 | 函数 | 行 | 圈复杂度 | 认知复杂度 |
|---|---|---|---|---|
| scripts/test-host-compatibility.ts | stopProcess | 195 | 10 | 12 |
| scripts/test-host-compatibility.ts | findNpm | 127 | 8 | 13 |
| scripts/gen-bdd-shadow.mjs | walk | 56 | 8 | 11 |
| scripts/star-version.mjs | walk | 40 | 7 | 10 |
| scripts/release-slice.mjs | publish | 320 | 7 | 6 |
| scripts/gen-bdd-shadow.mjs | walk | 291 | 6 | 9 |
| scripts/test-shadow.mjs | collect | 39 | 6 | 9 |
| scripts/release-slice.mjs | gate | 271 | 6 | 6 |
| scripts/release.ts | sh | 87 | 6 | 6 |
| scripts/release-slice.mjs | setVersion | 219 | 6 | 5 |
| scripts/release-slice.mjs | changelogHeader | 238 | 6 | 5 |
| scripts/gen-bdd-shadow.mjs | extractAnchors | 132 | 5 | 8 |
| scripts/release-slice.mjs | rewriteVersionFiles | 180 | 5 | 8 |
| scripts/gen-bdd-shadow.mjs | selectTargets | 249 | 5 | 6 |
| scripts/release-slice.mjs | waitForVersion | 304 | 5 | 6 |
| scripts/hosts.ts | assertHostPeers | 50 | 5 | 5 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 107 | 5 | 4 |
| scripts/gen-bdd-shadow.mjs | initManifest | 194 | 5 | 4 |
| scripts/release-slice.mjs | commit | 78 | 5 | 4 |
| scripts/release-slice.mjs | changelogLine | 248 | 5 | 4 |
| scripts/check-bdd-anchors.mjs | walk | 48 | 4 | 4 |
| scripts/gen-bdd-shadow.mjs | consumePatterns | 122 | 4 | 4 |
| scripts/release-slice.mjs | acquireLock | 146 | 4 | 4 |
| scripts/release-slice.mjs | rewriteVersionMentions | 203 | 4 | 4 |
| smoke.ts | refuses | 60 | 4 | 4 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 92 | 4 | 3 |
| scripts/gen-bdd-shadow.mjs | pushAnchor | 86 | 4 | 3 |
| scripts/gen-bdd-shadow.mjs | isCommentLine | 93 | 4 | 3 |
| scripts/release-slice.mjs | rewriteMentionFile | 192 | 4 | 3 |
| scripts/release-slice.mjs | ensureNotPublished | 294 | 4 | 3 |
| scripts/test-host-compatibility.ts | pinHostDependencies | 111 | 3 | 4 |
| scripts/check-bdd-anchors.mjs | readMirror | 64 | 3 | 3 |
| scripts/release-slice.mjs | run | 62 | 3 | 3 |
| scripts/check-bdd-anchors.mjs | check | 27 | 3 | 2 |
| scripts/gen-bdd-shadow.mjs | consumeReexport | 97 | 3 | 2 |
| scripts/gen-bdd-shadow.mjs | consumeCjs | 104 | 3 | 2 |
| scripts/gen-bdd-shadow.mjs | bumpPatch | 188 | 3 | 2 |
| scripts/release-slice.mjs | capture | 73 | 3 | 2 |
| scripts/release-slice.mjs | release | 160 | 3 | 2 |
| scripts/release.ts | errText | 79 | 3 | 2 |
| scripts/release.ts | incVersion | 241 | 3 | 2 |
| scripts/test-host-compatibility.ts | firstLine | 32 | 3 | 2 |
| scripts/test-host-compatibility.ts | (anonymous) | 50 | 3 | 2 |
| scripts/test-host-compatibility.ts | (anonymous) | 117 | 3 | 2 |
| scripts/check-bdd-anchors.mjs | assert | 37 | 2 | 1 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 60 | 2 | 1 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 120 | 2 | 1 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 135 | 2 | 1 |
| scripts/gen-bdd-shadow.mjs | flag | 36 | 2 | 1 |
| scripts/gen-bdd-shadow.mjs | consumeEsm | 111 | 2 | 1 |
| scripts/gen-bdd-shadow.mjs | render | 153 | 2 | 1 |
| scripts/release-slice.mjs | value | 37 | 2 | 1 |
| scripts/release-slice.mjs | q | 60 | 2 | 1 |
| scripts/release-slice.mjs | runPostVersion | 212 | 2 | 1 |
| scripts/release-slice.mjs | buildArtifacts | 287 | 2 | 1 |
| scripts/release-slice.mjs | repairBuildArtifacts | 346 | 2 | 1 |
| scripts/release.ts | gitOk | 103 | 2 | 1 |
| scripts/star-version.mjs | (anonymous) | 58 | 2 | 1 |
| scripts/test-host-compatibility.ts | cordisPin | 81 | 2 | 1 |
| scripts/test-host-compatibility.ts | (anonymous) | 185 | 2 | 1 |
| scripts/test-host-compatibility.ts | observe | 411 | 2 | 1 |
| scripts/test-host-compatibility.ts | (anonymous) | 497 | 2 | 1 |
| scripts/test-shadow.mjs | (anonymous) | 59 | 2 | 1 |
| smoke.ts | get | 48 | 2 | 1 |
| scripts/check-bdd-anchors.mjs | sourceFiles | 57 | 1 | 0 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 60 | 1 | 0 |
| scripts/check-bdd-anchors.mjs | rel | 72 | 1 | 0 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 74 | 1 | 0 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 78 | 1 | 0 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 131 | 1 | 0 |
| scripts/check-bdd-anchors.mjs | (anonymous) | 134 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | has | 35 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | die | 47 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | listSources | 54 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 65 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 65 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | normalize | 73 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 74 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | consumeExportLine | 118 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 119 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | push | 135 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | mirrorOf | 145 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | featureName | 149 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 160 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 163 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 190 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 200 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 251 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 257 | 1 | 0 |
| scripts/gen-bdd-shadow.mjs | (anonymous) | 289 | 1 | 0 |
| scripts/hosts.ts | (anonymous) | 51 | 1 | 0 |
| scripts/release-slice.mjs | has | 36 | 1 | 0 |
| scripts/release-slice.mjs | die | 51 | 1 | 0 |
| scripts/release-slice.mjs | step | 56 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 102 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 105 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 168 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 172 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 188 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 224 | 1 | 0 |
| scripts/release-slice.mjs | escapeRe | 253 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 255 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 264 | 1 | 0 |
| scripts/release-slice.mjs | sleepSync | 300 | 1 | 0 |
| scripts/release-slice.mjs | currentVersion | 340 | 1 | 0 |
| scripts/release-slice.mjs | commitAndTag | 354 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 388 | 1 | 0 |
| scripts/release-slice.mjs | (anonymous) | 417 | 1 | 0 |
| scripts/release.ts | (anonymous) | 54 | 1 | 0 |
| scripts/release.ts | log | 67 | 1 | 0 |
| scripts/release.ts | ok | 68 | 1 | 0 |
| scripts/release.ts | fail | 69 | 1 | 0 |
| scripts/release.ts | (anonymous) | 306 | 1 | 0 |
| scripts/release.ts | (anonymous) | 321 | 1 | 0 |
| scripts/star-version.mjs | rel | 52 | 1 | 0 |
| scripts/sync-hosts.ts | (anonymous) | 27 | 1 | 0 |
| scripts/sync-hosts.ts | (anonymous) | 63 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 38 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 77 | 1 | 0 |
| scripts/test-host-compatibility.ts | hostCordisOverrides | 102 | 1 | 0 |
| scripts/test-host-compatibility.ts | run | 161 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 167 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 175 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 176 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 179 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 180 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 181 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 199 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 204 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 208 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 212 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 226 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 228 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 288 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 299 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 406 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 408 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 421 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 425 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 443 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 541 | 1 | 0 |
| scripts/test-host-compatibility.ts | (anonymous) | 550 | 1 | 0 |
| scripts/test-shadow.mjs | die | 26 | 1 | 0 |
| scripts/test-shadow.mjs | (anonymous) | 33 | 1 | 0 |
| scripts/test-shadow.mjs | (anonymous) | 75 | 1 | 0 |
| smoke.ts | fail | 12 | 1 | 0 |
| smoke.ts | list | 51 | 1 | 0 |
| smoke.ts | (anonymous) | 71 | 1 | 0 |
| smoke.ts | (anonymous) | 72 | 1 | 0 |
| smoke.ts | get | 73 | 1 | 0 |
| smoke.ts | list | 73 | 1 | 0 |
| smoke.ts | get | 76 | 1 | 0 |
| smoke.ts | (anonymous) | 120 | 1 | 0 |

## 4. 口径与说明

- 圈复杂度：1 + if/for/while/do/switch-case/catch/三元 + 逻辑运算符（&& \|\| ??）；阈值 ≤10。
- 认知复杂度：**近似** Sonar 口径（控制流 1+嵌套深度、break/continue +1、逻辑运算符 +1）；阈值 ≤15——数值与官方可能差 1-2 分。
- 门禁：超限函数数 > 0 或存在解析失败文件 → `npm run metrics` exit 1（CI 硬门禁）。
- 与 eslint 的分工：eslint 报静态错误、复杂度只 warn；本脚本承担硬门禁。
