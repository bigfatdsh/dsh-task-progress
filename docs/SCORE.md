# 测评记录

`node tools/evaluate.mjs` 的九维 100 分制评分历史。只有分数不低于上一次的改动才会保留；
掉分的改动一律回滚（下面第六条是一次真实的回滚演示）。

| 轮次 | 分数 | 失败项 | 处理 |
| --- | --- | --- | --- |
| 基线（0.2.0 首版） | **77/100** | packaging ×3、behavior ×1、robustness ×2、i18n ×1、style ×1、docs ×1 | 见下 |
| 修复后 | **97/100** | packaging ×1（版本探测） | 测评脚本自身取不到已装版本号，改为读 `~/.dsh/dsh-runtimes/*/runtime.json` |
| 修复后 | **100/100** | — | 通过 |
| 变异测试 | **98/100** | performance ×1（把 `TICK_MS` 改成 250ms、删掉入场动画） | 分数下降即回滚，恢复后回到 **100/100** |

## 基线跑出来的真实问题

1. **`package.json` 的 `files[]` 少了 `README.md` / `LICENSE` / `docs`** — 发布包会缺文档。
2. **`scripts.test` 写成 `node --test test/`** — Node 22+ 不认目录参数，`npm test` 直接失败。
3. **`clock(NaN)` / `clock(Infinity)` 输出 `"NaN:NaN"`** — 异常耗时会把 tooltip 写坏。
4. **`etas` 只有持久化上限、没有内存上限** — 长期开着的页面会随会话数无限增长。
5. **`progress.aria` 定义了却没用** — `aria-label` 直接复用了带百分比的 `valuetext`。
6. **CSS 里留了 `#4d6bfe` / `#2ea36b` 字面色** — 主题令牌缺失时会硬编码成另一种品牌色。
7. **`docs/preview.svg` 仍写「4 秒后自动收起」** — 代码早已是 3 秒。
8. **有任务清单时 tooltip 仍显示 ETA** — 数字来自清单，ETA 描述的是另一套估计，属于误导。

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
