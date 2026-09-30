# Newdee · QwenPaw 团队开发指南

> 一句话模型：**main = 官方最新版 + Newdee 全部改动。**
> 平时往 main 里开发新东西；官方出新版时，把新版 merge 进 main。
> 官方 GitHub 仓库只在升级日由发布负责人访问一次，其余任何人任何时候都不需要它。

## 1. 仓库地图

| 名字 | 是什么 | 谁能动 |
|---|---|---|
| origin `git@192.168.0.5:ai/qwenpaw.git` | 公司仓库（唯一开发仓库） | 全员 |
| `main` | 交付主线，受保护，只接受 MR | 全员（经 MR） |
| `feat/*` `fix/*` `chore/*` `docs/*` | 日常开发分支，合并后即删 | 个人 |
| `upgrade/vX.Y` | 升级专用分支（每季度一条） | 发布负责人 |
| 官方 tag（`v2.2.0` 等） | 官方发布快照，**只增不改** | 无人 |
| `newdee-*` tag | Newdee 交付标记 | 发布负责人 |

本仓库当前基线：官方 v2.2.0。官方源码以只读 tag 锚定在仓库内，升级 = merge 官方新 tag 进 main。

## 2. 日常开发（所有人）

```bash
git checkout main && git pull origin main
git checkout -b feat/console-customer-admin      # 命名见 §4
# ……开发、自测……
git add -A && git commit -m "feat(console): add customer admin page"
git push -u origin feat/console-customer-admin
# GitLab 上发起 MR → 目标 main → 评审通过后合并（勾选“删除源分支”）
```

三条纪律：

1. **不直接 push main**，一切经 MR。小改动可“自建自合”；凡是修改了上游源码文件，必须找对应 owner 评审，并在 `DIVERGENCE.md` 登记；
2. **属地不越界**：前端只碰 `console/**`，后端只碰 `src/qwenpaw/**`，`deploy/`、`scripts/` 共管（MR 里说明即可）；
3. **一个 commit 只属于一个属地**，前后端改动分开提交。

依赖文件铁律：`console/package-lock.json` 只许前端改；`pyproject.toml` 只许后端改；锁文件冲突永不手工合 —— 保留一方后重新生成（前端 `npm install`）。

## 3. 版本升级（发布负责人，约每季度，半天）

```bash
git fetch upstream --tags                    # 1. 收下官方新书签（如 v2.3.0）
git checkout -b upgrade/v2.3.0 main
git merge v2.3.0                             # 2. 唯一让产品升级的动作
# 3. 解冲突：对照 DIVERGENCE.md；console/ 冲突前端解，src/qwenpaw/ 冲突后端解
# 4. 回归：前端 npm run test:run + npm run build；后端 pytest；手工冒烟核心链路
git checkout main && git merge --no-ff upgrade/v2.3.0
git tag newdee-v2.3.0-0                      # 5. 标记本次交付
git push origin main v2.3.0 newdee-v2.3.0-0
```

原则：只跟官方 **stable tag**（不追 beta、不追官方 main）；方向永远单向 —— 官方 → 我们，绝不反向。

## 4. 命名规范

**分支** `<类型>/<区域>-<内容>`（仓库级改动可省略区域）：

- 类型：`feat` / `fix` / `chore` / `docs` / `upgrade`
- 区域：`console`（前端）/ `server`（后端）/ `tauri` / `plugins` / `brand`
- 例：`feat/console-customer-admin`、`fix/server-login-crash`、`docs/newdee-guide`

**提交**（沿用上游 conventional commits）：`type(scope): 英文小写祈使句摘要`

- 例：`feat(console): add customer admin page`、`fix(server): guard empty config`
- scope：`console` / `tauri` / `server` / `skills` / `plugins` / `brand` / `deps`
- 必须修改上游源码时：改动处加标记注释 `// [NEWDEE]` 或 `# [NEWDEE]` + 一句原因，并登记 `DIVERGENCE.md`

**tag**：`newdee-<官方版本>-<序号>`，如 `newdee-v2.3.0-0` = 基于官方 v2.3.0 的第 1 个交付版。

## 5. 新人上手（三行）

```bash
git clone git@192.168.0.5:ai/qwenpaw.git      # 内网 HTTP 备选：http://192.168.0.5/ai/qwenpaw.git
git config rerere.enabled true                # 一次性配置：记住解过的冲突，升级时自动重放
git checkout -b feat/console-my-first-task    # 开始干活
```

## 6. 红线（违反 = 事故）

1. 不动任何官方 tag；不向官方 GitHub 仓库 push
2. 不 rebase、不 force-push main
3. 不绕过 MR 直接改 main
4. 不在 `upgrade/*` 之外 merge 官方代码；beta 版不进 main
5. 前端改动部署前必须重新 `npm run build`（构建产物不进 git）
