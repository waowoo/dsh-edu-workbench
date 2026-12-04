# 更新日志

## v0.24.0（2026-12-04）

教学工作台首次以**独立 dsh 插件**形式发版。**发版版本号与代码对齐**，沿用内部 workspace 迭代到的 **v0.24.0**，不重置版本线；此后在本仓库按 SemVer 继续递增。

### 新增

- 独立插件包 `dsh-edu-workbench`：单个 npm 包同时提供宿主半（`index.js`）、面板半（`client.js`）与组合包补丁（`cordis.patch.yml`）。
- 内置 10 个教学技能（`skills/`），由新增的 `skills-provider.js` 随包注册到 `ctx.skills`；不再依赖外部技能包。`skills` / `systemPrompt` 服务缺失时自动降级，不阻断主插件。
- 4 类课堂素材脚本（`lib/` sympy kernel、`scripts/generate.py`、`template/`、`references/`）完整随包，支持立体几何 3D 演示页、圆锥曲线交互页、化学反应微观动画、互动习题册页。
- `format 1` 插件索引 `index.json`：用户可在 DSH「插件 → 发现」添加索引源，看到「有新版本」并自行升级，也可在版本列表里选装旧版本。
- `docs/RELEASE.md` 发布手册与 `verify.mjs` 发布前自检（版本四处一致、模块 id、技能清单、语法、发布集脱敏）。
- `prepack` 钩子：`npm pack` 自动重建 `client.js` 并跑自检，防止构建产物与源码不一致的包被发出。

### 变更

- 包名由内部带 scope 的名称改为公开无 scope 名 `dsh-edu-workbench`；`client.js` 的 `__ModuleLoader__` 模块 id、`cordis.patch.yml` 的 `name` 同步统一。
- `/edu-workbench/api/meta` 的版本号改为从 `package.json` 读取，不再硬编码。
- README 重写安装章节，提供插件索引 / GitHub tag / Release tgz 三种安装与升级方式；移除内部 `file:` 依赖、本机绝对路径与商业化外壳相关内容。
- 技能正文中的技能目录定位改为独立包安装后的路径；清除原作者的个人绝对路径。

### 功能快照（沿用已验证能力）

今日看板（按全局班级与「功能入口」联动）、任务、座位、提问器、离堂条、课程表、请假、备课（含课堂素材多选）、命题、学情、班级、设置共 12 个页签；班级库 SQLite、对话式请假/任务/离堂条、发起记录、材料数据只读参考。

### 已知限制

- 班级库依赖 `node:sqlite`（DSH 桌面端内置 Node 24）；低于 Node 22 的宿主下该能力降级。
- 课堂素材需要 `python3` + `sympy`；缺库时跳过素材、教案照常产出。
- 升级插件后需重启 DSH。
- 插件索引为第三方内容，DSH 只校验格式；用户应自行核对确认框里的仓库与 commit。
