# Repository Guidelines

这个 fork 仓库只部署到 Cloudflare Worker，只保留 Vite 前端（`src/`）、Worker（`cloudflare-worker/`）、D1 migrations、必要测试和工程配置。生产环境不运行独立服务器，不构建桌面客户端，也不使用容器或反向代理。

## Project Structure & Module Organization

- `src/` contains the Vite React/TypeScript frontend: components, feature logic, Zustand state, services, utilities, and types are grouped by directory.
- `cloudflare-worker/` contains the Worker, `/api/*` routes, Wrangler configuration, and D1 migrations.
- Put static assets in `public/` or `assets/`, documentation in `docs/`, and treat `dist/` as generated output.
- 静态资源长缓存只在 `public/_headers` 里声明 `/assets/*` → `immutable`；不要新增 `/*` 规则，Cloudflare 会把同名头拼成逗号分隔值，`max-age` 反而失效。
- Do not add server, desktop, container, or reverse-proxy code back to this fork. Keep frontend local-cache/direct-fallback behavior because it is part of the browser client.

## Build, Test, and Development Commands

Run `npm ci` at the repository root first; run `npm ci` in `cloudflare-worker/` when Worker dependencies are needed.

- `npm run dev` starts Vite.
- `npm run build` creates the frontend bundle and checks size limits.
- `npm run lint`, `npm run typecheck`, and `npm run check:boundaries` run ESLint, TypeScript, and layering checks.
- `npm run test:run` runs frontend Vitest tests; `npm run test` starts watch mode and `npm run test:coverage` writes reports.
- `npm run test:wrangler` runs Worker integration tests.
- `npm run test:smoke` 冒烟已部署的 Worker：全部 SPA 路由、静态资源、各 `/api` 读接口、FTS 搜索、头像与可选写回环（`-- --write`）。目标用 `SMOKE_BASE_URL` 覆盖，配了 `API_SECRET` 时传 `SMOKE_API_SECRET`。
- `cd cloudflare-worker && npm run dev` runs the Worker locally.
- `cd cloudflare-worker && npx tsc -p tsconfig.json --noEmit` type-checks Worker code.
- `npm run deploy` builds `dist/` and deploys the Worker with its Assets and D1 binding.

### Wrangler 部署

部署 Cloudflare Worker 时必须使用 `--keep-vars`，保留 Cloudflare 中已有的环境变量，避免部署配置覆盖或删除它们。部署前按需执行 `cd cloudflare-worker && npx wrangler d1 migrations apply github-stars-manager --remote`，再使用根目录的 `npm run deploy`，或执行 `cd cloudflare-worker && npx wrangler deploy --config=wrangler.toml --keep-vars`。

`GITHUB_TOKEN` 必须使用 `npx wrangler secret put GITHUB_TOKEN` 配置为 Worker Secret。不要把线上 Secret 写入仓库。

`API_SECRET` 是访问密钥，同样走 `wrangler secret put`；`/api/*` 除 `/api/health`、`/api/avatar` 外都校验它（未配置时回落到 `cloudflare-worker/src/index.ts` 的 `DEFAULT_API_SECRET`），且必须与登录页 / 「设置 → 后端」填写的密钥一致。新增 `/api` 路由要接入同一校验。`github_token` 一律不回传；AI apiKey / WebDAV password 必须原样回传，前端同步与直连路径依赖它们（缺字段会被当成 decrypt_failed）。

### 上游同步

上游是 `AmintaCCCP/GithubStarsManager`（remote `upstream`）。本 fork 历史与上游不相关（前端是重写移植的），**不要**用 `merge`/`cherry-pick` 合上游标签，按语义移植：

1. `git fetch upstream --tags`。
2. 看净变化用 `git diff v0.9.x v0.9.y -- <path>`，看本 fork 自己的改动用 `git diff v0.9.x HEAD -- <path>`，取上游单文件最终版用 `git show v0.9.y:<path>`。
3. 只移植 `src/`、`cloudflare-worker/`、`examples/`、`versions/` 中本 fork 仍存在的部分；`server/`、`electron/`、Docker、CI 工作流跳过，也不要把已删除的目录加回来。桌面端专属改动（托盘、窗口、自动更新安装）整条跳过。
4. 上游 `versions/version-info.xml` 的变更条目常晚于 tag 单独提交，发布前要自己核对补条目，并把 `package.json` 的 version 一并更新。
5. 语言包按 `src/locales/<lang>/{app,repositories,login}.json` 整体对齐，移植后重跑 `src/i18n/parity.test.ts`，并重新去掉本 fork 已移除的主题配色键。

## Coding Style & Naming Conventions

Use TypeScript with two-space indentation, single quotes, semicolons, and the existing ESLint configuration. Use `PascalCase` for React components, `camelCase` for functions/variables, and descriptive `*.test.ts` or `*.test.tsx` names. Keep application commands pure; put service calls in feature hooks or services. Frontend API calls must use the existing Worker adapter and preserve browser-direct fallback where supported.

第三方图片（GitHub 头像等）必须经 `src/services/avatarUrl.ts` 的 `avatarSrc()` 走同域 `/api/avatar` 代理，组件里不要直接用上游图片 URL；Worker 侧白名单只放 GitHub 图片域名。列表图片加 `loading="lazy"`，首屏用图保持 eager。

浏览器状态按分片引用判脏持久化。更新 `repositories`、`gists`、`starredGists`、`releases`、`forks` 时必须创建新数组，禁止对 store 中的数组或元素原地修改；清空缓存必须 await 持久化层的串行删除。

界面文案统一走 `src/i18n` 的 `useT`/`useTPair` 与 `src/locales` 下的命名空间文案，不要在组件里硬编码中英文对照字符串；新增文案需同时补齐 10 种语言，缺失时回退到 `en`。

主题状态只有 `themeMode` 与 `systemTheme` 两个字段（`light`/`dark`/`system`），不提供主题配色预设，也不存在 `theme`/`themePreset`/`themePresetLight`/`themePresetDark` 字段。

首帧前只装载 `src/i18n` 的 `BOOT_NAMESPACES`，其余命名空间由 `useT`/`makeT` 在使用它的视图首次渲染时装载，`React.lazy` 的视图用 `preloadNamespaces()` 与视图 chunk 并行取语言包。首屏模块直接用到的命名空间必须列进 `BOOT_NAMESPACES`，否则会闪现 raw key。

`/api/repositories` 的 GET 投影白名单（`cloudflare-worker/src/index.ts` 的 `REPOSITORY_FIELDS`）必须覆盖 `src/types` 里 `Repository` 的全部字段；PUT 侧的 `restoreProjectedFields()` 与投影成对存在，客户端会把收到的对象原样写回，只改一侧会让 D1 永久丢字段。

不要给与首屏代码共享依赖的第三方库做 per-package `manualChunks`：拆出 `radix-<name>` 会把 dialog/menu 也在用的内部模块拖进首屏，实测首屏从 9 个请求涨到 13 个。

`src/index.css` 按「短规则一行、长规则展开」书写：声明数 ≤10 的规则压成单行，其余保持多行，缩进按嵌套层级固定 2 空格。修改样式时直接改原有块，不要在同一上下文再追加同名选择器块（历史遗留的重复块会放大文件体积并掩盖真正生效的声明）；删除规则前先在 `src/` 里确认类名没有任何引用。

## Testing Guidelines

Frontend tests use Vitest; frontend UI tests use Testing Library with `jsdom`. Add focused tests for behavior changes, colocated with the implementation or under a feature’s `__tests__/` directory. No coverage threshold is enforced, but run coverage for substantial changes.

## Commit & Pull Request Guidelines

Follow the repository’s Conventional Commit style, such as `fix: repair sync failure`, `feat: add repository filters`, or `chore: update version`. Keep commits focused. PRs should explain the behavior change, link issues when applicable, list validation commands, and include screenshots/recordings for UI changes. Call out configuration, migration, or deployment impact.

## Security & Configuration Tips

Never commit API keys, tokens, encryption keys, database files, or local `.env` files. Use Worker Secrets and D1 migrations as documented. Review `README.md` and `cloudflare-worker/README.md` before changing deployment configuration; do not modify or delete existing production D1 data.
