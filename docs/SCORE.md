# 测评记录

`node tools/evaluate.mjs` 的九维 100 分制评分历史。只有分数不低于上一次的改动才会保留；
掉分的改动一律回滚（下面第六条是一次真实的回滚演示）。

> 2026-12-07：旧评测有 40 分来自 grep / 文件存在 / 本机 profile 状态，5 个真实缺陷变异
> 零扣分，100/100 不构成质量证据。评测已重写为 hermetic 行为评测（见「第三方复审」），
> 因此新旧分数不可直接比较，下表保留旧记录供追溯。

| 轮次 | 分数 | 失败项 | 处理 |
| --- | --- | --- | --- |
| 基线（0.2.0 首版） | **77/100** | packaging ×3、behavior ×1、robustness ×2、i18n ×1、style ×1、docs ×1 | 见下 |
| 修复后 | **97/100** | packaging ×1（版本探测） | 测评脚本自身取不到已装版本号，改为读 `~/.dsh/dsh-runtimes/*/runtime.json` |
| 修复后 | **100/100** | — | 通过 |
| 变异测试 | **98/100** | performance ×1（把 `TICK_MS` 改成 250ms、删掉入场动画） | 分数下降即回滚，恢复后回到 **100/100** |
| 会话切换缺陷 | **100/100** | 新增「切换会话不重置」检查：先故意禁用全局 tracker，「switched at 1%」→ 96/100，确认检查抓得住这个 bug，再修好回到 **100/100** |
| 第三方复审基线（0.2.2，新评测） | **82/100** | packaging ×3、robustness ×1、performance ×2、docs ×2 | 先按真实缺陷定价，再修，见下 |
| 修复后 | **99/100** | docs ×1（本节待补） | 见「第三方复审」 |
| 适配 rc.1（0.3.0） | **100/100** | — | 引擎门槛降到本机运行时；补齐窄屏、对比度与出错态，见下 |
| 等待确认（0.4.0） | **100/100** | — | 审批期间冻结百分比、不学入均值，见下 |

## 第四轮：0.4.0 把「等人」从「干活」里摘出来

用户在手机上审批 / 回答时，轮次其实没有在推进，但 0.3.0 的时钟仍在走，几分钟后就把 97%
和下一轮的 ETA 一起污染了。这一轮接入 Harness 的 `useSessionStatus`：

1. `pendingInteraction` 存在时显示「等待你确认」，琥珀色，百分比取最后值；
2. 等待区间从显示计时里扣除，确认后从原处继续；
3. 整轮标记为 blocked，`learnTurn` 拒绝采样（tracker 与行组件共用同一份标记）；
4. 行根节点写 `data-dsh-rp` 版本，评分脚本校验它与 `package.json` 一致。


## 第三轮：0.3.0 的 rc.1 与窄屏适配

上一版按 rc.5 打样，但这台设备跑的是 **0.2.2-rc.1**：`engines.dsh >= 0.2.2-rc.5` 会让插件
在安装/激活阶段直接被判不满足，等于没更新。逐项复核 rc.1 的客户端契约后，把门槛降回
rc.1，并把这一轮真正能感知的问题一起修掉：

1. **出错 ≠ 完成**：agent error 结束的轮次原来仍闪 100%「完成」。现在显示红色「出错」
   5 秒，百分比停在最后位置（≤97%），平均耗时依旧不学习。
2. **数字优先**：标签拆成 `pct`（不可省略）与 `meta`（可省略）两段；窄屏先丢 `3/7`，
   不再把 `约 62%` 截断成 `约 6…`。
3. **轨道自适应**：`clamp(72px, 16vw, 120px)`，`≤380px` 收为 56px。
4. **对比度**：`prefers-contrast: more` 加粗轨道、提升数字颜色；`forced-colors: active`
   改用系统配色。
5. **首猜更准**：新增跨会话平均耗时（0.7/0.3 慢 fold），新会话不再一律从 45 秒起步。
6. **测试与评分同步**：27 项测试；评分脚本改读嵌套文本、接受全局均值条目、门槛对齐 rc.1。

本轮 44 项检查全过，**100/100**（自评，仍以 `ci/verify.sh` 可复跑为准）。


## 基线跑出来的真实问题

1. **`package.json` 的 `files[]` 少了 `README.md` / `LICENSE` / `docs`** — 发布包会缺文档。
2. **`scripts.test` 写成 `node --test test/`** — Node 22+ 不认目录参数，`npm test` 直接失败。
3. **`clock(NaN)` / `clock(Infinity)` 输出 `"NaN:NaN"`** — 异常耗时会把 tooltip 写坏。
4. **`etas` 只有持久化上限、没有内存上限** — 长期开着的页面会随会话数无限增长。
5. **`progress.aria` 定义了却没用** — `aria-label` 直接复用了带百分比的 `valuetext`。
6. **CSS 里留了 `#4d6bfe` / `#2ea36b` 字面色** — 主题令牌缺失时会硬编码成另一种品牌色。
7. **`docs/preview.svg` 仍写「4 秒后自动收起」** — 代码早已是 3 秒。
8. **有任务清单时 tooltip 仍显示 ETA** — 数字来自清单，ETA 描述的是另一套估计，属于误导。

## 第二轮：用户报的「切换会话进度重置」

真实原因是**记账口径挂在「当前这一行」上**而不是「这个会话」上：

- 起点只存在行组件的 `startRef` 里，切走就随组件卸载丢了；
- `sessionStorage` 只有一条记录（单 key），切到别的会话会把它覆盖；
- 心跳只在当前行挂着时写，切走 30 秒后记录就过期。

修法是把记账抬到**会话维度**：

1. 用槽位本来就注入的 `useSessions` 看全部会话的 `running`，谁开始跑就记下起点
   ——哪怕你正在看别的会话，它也在账上；
2. 存储改成按会话 id 的 map（上限 16 条），切换时在行卸载前落盘；
3. 记录带 `pageId`：同一次页面加载里的记录直接可信（切会话不需要心跳），
   来自上一次页面加载的记录必须在 30 秒心跳内，避免崩溃后把死会话当成活着；
4. 学习平均耗时按 `会话+起点` 去重，全局 tracker 和行组件谁先看到都不会学两遍。

## 另外补的两处（测评没扣分，但属于真实缺陷）

9. **刷新页面后进度从 1% 重来** — 进行中的轮次现在把起点存进 `sessionStorage`
   （30 秒心跳 + `pagehide` 落盘），刷新后接着算；心跳过期就当作新一轮。
10. **点击/悬停语义** — `aria-label` 与 `aria-valuetext` 分开：前者是「请求进度」，
    后者是「约 62% · 3/7」，读屏不会把百分比念两遍。

## 当前分数构成

| 维度 | 权重 | 说明 |
| --- | --- | --- |
| packaging | 15 | 清单、exports、client 接线、发布文件集、DSH 版本下限、`node --test` 真跑 |
| behavior | 20 | 槽位契约、空闲/运行/等待/完成四态、清单折算、刷新续接、单调不回退 |
| robustness | 15 | 脏清单、NaN/Infinity、缺失宿主 props、重复 apply、内存上限 |
| performance | 15 | 空闲零定时器、1 秒节拍、无布局动画、无冗余渲染、隐藏页暂停、tick 成本 |
| a11y | 10 | 确定/不确定态语义、reduced motion |
| i18n | 10 | 键对齐、用到的键都存在、无硬编码文案、locale 元数据 |
| style | 5 | 只用主题令牌、几何与内置任务卡一致 |
| docs | 5 | README 结构、文档与代码常量一致 |
| integration | 5 | profile 依赖、bundle 启用、符号链接解析 |

## 第三方复审（2026-12-07，0.2.2）

复审不是读 README：逐行读了 `client.js` / 旧 `evaluate.mjs` / 测试，并把 DSH 0.2.2-rc.5
的宿主前端从 `app.asar` 里解出来核对契约（槽位 `conversation.input.dock`、标准的
`useSessions` / `useProjection` / `sessionId` / `t`、`ctx.locale.register` 的返回值和
`meta.detail` 约定）。

### 发现的真实问题

| # | 级别 | 问题 | 处理 |
| --- | --- | --- | --- |
| 1 | P1 | 一轮结束后的「完成」3 秒内切会话，hold 定时器被 cleanup 清掉、新 effect 直接 return，`view.phase` 停在 `done`，新会话一直显示「完成」 | 完成态绑定 `view.session`；切会话时复位；两道独立防线 |
| 2 | P1 | `saveTurn` 存了 `exact`，`readTurn` 只返回 `startedAt`，猜测起点被当精确值学习；`wasRunning` 还是上一个会话的值，切进已在跑的会话会把猜测升格为 exact | 持久化并读回 `exact`；只在「同一会话 + 看着 idle→running」时才算 transition |
| 3 | P1 | 心跳只由当前行写；后台会话跨刷新时记录过期，刷新后从 1% 重来 | 把观察抬到 `apply` 里的 `ctx.sessions` 订阅，并对所有 running 会话每 30 秒落心跳 |
| 4 | P2 | 旧清单靠数组引用判定「上一轮残留」，宿主重建投影数组就失效，开局直接 97% | 改内容指纹（status + content）判定 |
| 5 | P2 | 任何 `running→false` 都学习，报错轮次也会污染平均耗时 | 快照带 `lastAgentError` 时不学习；取消没有可靠的快照信号，仍只受 <500ms 噪声门槛约束（未完全解决） |
| 6 | P2 | 单调高水位只在组件 ref 里，切走再回来会回退 | 高水位存进 `runningSince` 的 turn 记录 |
| 7 | P2 | 隐藏页里挂载仍然先起 1s 定时器，下一帧才停 | 挂载时先看 `document.hidden` |
| 8 | P2 | 宿主没给 `t` 时直接渲染 `progress.approx` 原始键 | 用内置词典 + `{name}` 插值兜底 |
| 9 | P2 | 宽度公式比内置任务卡多减一个 dock inset、padding 也不同，README 的「同一左右边界」不成立 | 与宿主 `.dock` 对齐：2 个 dock inset + `padding: 0 dock-inset` |
| 10 | P2 | `engines.dsh` 写 rc.1 但只在 rc.5 验证；`files` 不含 `test` 而 `scripts.test` 指向它；无 `repository` / `author` / `CHANGELOG` / CI | 抬到 rc.5，补齐清单、元数据、CI |
| 11 | P0（证据） | 旧评测 40 分来自 grep / 文件存在 / 本机 profile 状态；5 个真实缺陷变异零扣分；`engines.dsh:"x"` 也算通过 | 重写评测为 hermetic 行为评测（44 项，44 分权重分别覆盖九维），删除本机 profile 依赖 |

### 变异测试（新评测，基线 100）

每个变异在 `/tmp` 的完整副本上只改一处，跑 `node tools/evaluate.mjs --json`：

| 变异 | 分数 | 抓住它的检查 |
| --- | --- | --- |
| 完成态：同时移除渲染护栏与复位 | 95 | behavior / done never leaks across Sessions |
| 隐藏页仍起 1s 定时器 | 94 | performance / hidden tab does not repaint |
| 旧清单改回数组引用判定 | 95 | behavior / a rebuilt all-done list stays stale |
| `blend` 去掉非有限保护 | 96 | robustness / non-finite inputs |
| 不再安放心跳定时器 | 97 | performance / tick cadence |
| 失败轮次也学习 | 98 | behavior / the learned average is not poisoned |
| 持久化 `exact` 被丢弃 | 99 | behavior / reload resume honours the heartbeat |

注意：完成态有两道独立防线（渲染时按会话门控、切会话时复位），只拆一道不会掉分，
这属于防御纵深，不是评测漏检；两道都拆才会掉到 95。

### 这一轮之后

- 44 项检查全过，**100/100**；测试 25 项全过。
- 旧分数与新分数不可比：新评测会真的执行 `client.js`，旧评测连 `startTick()` 都没有
  驱动过一次。
- 仍属**自评**，不是第三方认证。缓解手段是：检查项机械、行为项执行真实代码、
  记录变异测试、`ci/verify.sh` 在任意 runner 上重跑同一套命令。
