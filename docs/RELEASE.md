# 发布手册（dsh-edu-workbench）

本文件是发版的唯一操作口径。**版本口径**：`package.json.version` = README 顶部 `vX.Y.Z` = `CHANGELOG.md` 本版标题 = git tag `vX.Y.Z`，四处一致。

发布产物有三处，缺一不可：

1. **GitHub 仓库 + tag**：插件源码与安装来源（`source.type: git`）。
2. **`index.json`（format 1）**：用户自行更新的入口，必须列出新版本及其 commit。
3. **GitHub Release**：正文用 CHANGELOG 对应段落，附件附 `npm pack` 生成的 `.tgz`。

> 本插件**不要求发布到 npm**。`index.json` 用 Git 源指向本仓库的 commit，用户通过 DSH「发现」页安装与升级。若后续要发 npm，见文末「可选：npm 发布」。

## 1. 发布前检查

```bash
node build.mjs      # src/ui/ui-panel.js → client.js（含语法校验）
node verify.mjs     # 版本一致 / 模块 id / 技能清单 / 语法 / 发布集脱敏
npm pack --dry-run  # 确认发布集文件清单（prepack 会自动跑上面两步）
```

`verify.mjs` 任一 FAIL 都不得发版。特别注意它会扫描发布集里的本机绝对路径、旧 `edu/packages/` 路径与旧包名残留。

## 2. 改版本号（只改一次）

需要同步修改的文件：

| 文件 | 改什么 |
| --- | --- |
| `package.json` | `version` |
| `README.md` | 顶部 `> **版本 vX.Y.Z**` 与 `## 能力（vX.Y.Z）` |
| `CHANGELOG.md` | 顶部新增 `## vX.Y.Z（日期）` 段落（新增 / 变更 / 修复 / 已知限制） |
| `index.json` | `plugins[0].versions` 最前面追加本版条目（见 §4） |

`index.js` 的 `/api/meta` 版本从 `package.json` 读取，**不要**手改。

## 3. 提交代码并打 tag

```bash
git add -A
git commit -m "release: v0.24.1"
git rev-parse HEAD          # 记下这个 40 位 SHA，下一步要用
git push origin main
```

**注意顺序**：`index.json` 里的 `commit` 必须指向「包含插件代码、但不包含 index.json 自身」的那个提交。所以按下面两步走：

1. 先提交并推送**插件代码**（得到 `SHA_CODE`）；
2. 再更新 `index.json`（`commit: SHA_CODE`）单独提交并推送；
3. tag 打在 `SHA_CODE` 上（`git tag -a vX.Y.Z SHA_CODE -m "..." && git push origin vX.Y.Z`）。

这样 DSH 从索引安装 `git+https://github.com/waowoo/dsh-edu-workbench.git#<SHA_CODE>` 拿到的是纯插件代码，`index.json` 只是仓库里的索引文件，不会混进安装包。

```bash
git tag -a v0.24.1 <SHA_CODE> -m "dsh-edu-workbench v0.24.1"
git push origin v0.24.1
```

## 4. 更新插件索引 `index.json`

格式见 DSH 官方 `docs/user/guide/plugin-market.zh.md`。字段要点：

```json
{
  "format": 1,
  "title": { "en": "Teaching plugins", "zh": "教学插件" },
  "plugins": [
    {
      "name": "dsh-edu-workbench",
      "title": { "en": "Teaching Workbench", "zh": "教学工作台" },
      "description": "教师侧栏工作台：班级库、今日看板、备课/命题/学情与课堂素材",
      "icon": "icons/dsh-edu-workbench.svg",
      "author": "waowoo",
      "homepage": "https://github.com/waowoo/dsh-edu-workbench#readme",
      "repository": { "url": "https://github.com/waowoo/dsh-edu-workbench" },
      "versions": [
        {
          "version": "0.24.1",
          "publishTimestamp": <Unix 秒，用 date +%s 取>,
          "source": {
            "type": "git",
            "url": "https://github.com/waowoo/dsh-edu-workbench",
            "commit": "<SHA_CODE，40 位>"
          },
          "engines": { "dsh": ">=0.2.0-rc.2 <0.3.0-0" }
        },
        { "version": "0.24.0", "publishTimestamp": ..., "source": { ... }, "engines": { ... } }
      ]
    }
  ]
}
```

规则：

- `version` 精确 SemVer，`publishTimestamp` 是 Unix 秒（**用 `date +%s` 取，不要手算**）。
- `source.url` 必须是 `https:` 仓库网页地址，不带 `.git`；`commit` 必须是 40 位十六进制 SHA。
- `engines.dsh` 与 `package.json` 的 `engines.dsh` 一致；DSH 安装时会再校验一次。
- 新版本追加在 `versions` 数组**最前面**；旧版本保留，用户才能回溯。
- 图标若用相对路径，需把 SVG 放到仓库里与索引一起托管（本仓库用 `icon.svg`，索引里可用 `https://raw.githubusercontent.com/.../icon.svg` 绝对 https URL，或启用 GitHub Pages 后用相对 `icons/...`）。
- 索引 URL 固定为：`https://raw.githubusercontent.com/waowoo/dsh-edu-workbench/main/index.json`。它必须 2xx、不重定向、UTF-8 JSON。

校验（可选，在 DSH 源码仓库里跑）：`packages/util/plugin-market-index` 的校验器，或把 URL 加到 DSH「发现」看是否报错。

## 5. 发 GitHub Release

```bash
npm pack                     # → dsh-edu-workbench-X.Y.Z.tgz
# 在 GitHub 上新建 Release：tag vX.Y.Z，正文粘贴 CHANGELOG 本版段落，
# 附件上传上面生成的 .tgz
```

Release 正文建议包含：本版变更摘要、兼容的 DSH 版本、升级方式（发现页 / 换 tag / tgz）、已知限制、上一可用版本号。

## 6. 发布后验证（必做）

用一个干净 profile 验证「陌生人能装」：

```bash
dsh plugin --profile releasecheck add git+https://github.com/waowoo/dsh-edu-workbench.git#<SHA_CODE>
dsh --profile releasecheck        # 重启后侧栏出现「教学工作台」，12 页签可开
dsh plugin --profile releasecheck remove dsh-edu-workbench
```

同时把索引 URL 加到「发现」，确认卡片显示「已安装 / 有新版本」、版本列表能列出 v0.24.0 与本版。

要点：`/edu-workbench/api/meta` 返回的 `version` 应等于新版本号；面板不白屏；技能列表里能看到 10 个教学技能。

## 7. 回滚

| 场景 | 处置 |
| --- | --- |
| 本地检查失败 | 修代码 → 重跑 `node build.mjs && node verify.mjs` |
| 索引写错 commit / 版本 | 修 `index.json` 单独提交并推送（索引在 main 分支，随时可改，不影响已打 tag） |
| 新版本不可用 | 用户在「发现」的版本列表里选装上一版；或 `dsh plugin add git+...#<上一版 SHA>` |
| tag 打错 commit | `git tag -d vX.Y.Z && git push origin :refs/tags/vX.Y.Z`，在正确 commit 重打；索引里对应 `commit` 同步改 |
| 用户装坏了 | `dsh plugin --profile <p> remove dsh-edu-workbench`，再装上一版；**数据不会丢**（仍在 `teaching/.workbench/`） |

## 8. 可选：npm 发布

若将来要上 npm（包名 `dsh-edu-workbench`，`publishConfig.access=public` 已配好）：

```bash
npm login && npm whoami
npm publish --dry-run
npm publish --access public
```

发布后把 `index.json` 里该版本的 `source` 改成 `{ "type": "npm" }`（可省略 `commit`），并保留 Git 版本条目供不依赖 registry 的用户使用。npm 上已发布的版本号**不可复用**，修问题请升 patch 版。
