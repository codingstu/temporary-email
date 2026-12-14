
## 一键部署指南

#### 1. Fork 本仓库到你的 GitHub 账号

#### 2. 在 Cloudflare Workers 中通过 Git 集成部署
推荐选择亚洲地区（当然不选择亚洲也没关系）

`不要修改数据库名称和R2名称 可能导致无法查询`

#### 3. 点击创建部署，然后耐心等待克隆部署

#### 4. 点击继续处理项目，绑定必须的环境变量

#### 5. 添加完成后点击部署即可

请绑定 D1 `TEMP_MAIL_DB` 和 R2 `MAIL_EML`，并设置 `MAIL_DOMAIN`、`ADMIN_PASSWORD` 和 `JWT_TOKEN` 三个必需的 Secret。

#### 5.1 防止“部署后变量丢失”（强烈建议）

0. **务必把 `MAIL_DOMAIN`、`ADMIN_PASSWORD`、`JWT_TOKEN` 设为 Secret（加密）类型，不要用 Plaintext（明文）类型。**
   这是最常见的丢失原因：明文变量会被 `wrangler deploy` 当作部署包的一部分，按 `wrangler.toml` 对账；由于本项目 toml 没有 `[vars]`，每次部署都会把手填的明文变量清空。而 **加密 Secret 不受 deploy 影响、跨部署永久保留**，在 Dashboard 设一次即可。
   若你已填成 Plaintext，删掉该行，重新以 Secret 类型添加同名变量即可。
1. `wrangler.toml` 不要添加 `[vars]`（会覆盖 Dashboard Variables/Secrets）
2. 不要频繁改 Worker 名称 `name`，否则会发布到新脚本，表现为“原变量消失”
3. 每次发布后，立刻在 Worker → Settings → Variables and Secrets 检查以下绑定是否存在：
   - `TEMP_MAIL_DB`（D1）
   - `MAIL_EML`（R2）
   - `MAIL_DOMAIN`（域名）
   - `JWT_TOKEN`（密钥）
   - `ADMIN_PASSWORD`（管理员密码）

4. 部署完成后访问 `/api/runtime-config-health`：
   - 返回 `200` 且 `success=true`：配置完整
   - 返回 `503`：按 `missing` 字段逐项补齐（不是代码问题，是当前 Worker 运行时缺少绑定/变量）

#### 5.2 验证 V5.1 登录保护

1. 使用 Wrangler 4.36.0 或更高版本。保留 `wrangler.toml` 的 `[[ratelimits]]` 配置，同一 Cloudflare 账号下的独立服务应使用不同的 `namespace_id`。
2. 发布前执行 `npm test` 与 `wrangler deploy --dry-run`。确认输出包含 `LOGIN_RATE_LIMITER`，默认每个节点每个 IP 约 10 秒 10 次。V5.0 升级无需迁移 D1 或新增 Secret。
3. 发布后检查 Worker 的实际绑定。`/api/runtime-config-health` 只验证必需配置，无法确认可选的限速绑定。如果没有绑定，登录仍由 D1 限速。
4. 检查 `/login.html` 返回 `200` 和 `Cache-Control: no-store`，未登录的 `/api/session` 返回 `401`。查看 [限速与错误响应说明](api.md#post-apilogin)。

可选的 `REPO_URL` 只接受不含用户凭据的 HTTPS 地址，留空或无效会隐藏仓库按钮。

<a id="v52-home"></a>
#### 5.3 从 V5.1 升级到 V5.2

本次更新只涉及首页前端。沿用现有 Worker、D1、R2 和环境变量，无需执行数据库初始化脚本。

1. 将 `public/` 下的 HTML、CSS 和 JavaScript 随同一版本发布。首页加载 `css/workspace.css`，在宽度不超过 900 像素时额外加载 `css/app-mobile.css`。管理页和独立邮箱页仍使用 `css/app.css`。
2. 发布后确认 `/css/workspace.css` 和 `/js/app-mobile.js` 均返回 HTTP 200。若页面仍显示旧样式，先强制刷新，再检查是否有缓存规则让旧模板或脚本继续生效。
3. 登录后对照[界面预览](zhanshi.md)，检查深浅主题、历史邮箱切换、手机端「进入邮箱」和「返回」。完整检查项见[回归清单](regression-checklist.md)。

#### 6. 默认管理员账号为 admin

#### 7. 记得将域名邮箱的 catch-all 绑定到 Worker 上（不绑定无法接收到邮件）

进入 Cloudflare 控制台 → 域名 → 电子邮件 → 电子邮件路由 → Catch-all → 绑定到对应 Worker。

#### 8. 推荐启用 GitHub Actions 自动部署

仓库内置工作流：`.github/workflows/deploy-worker.yml`

> 原则：**运行时变量在 Dashboard 设一次为 Secret（见 5.1），CI 只负责 `wrangler deploy`**。这样不会与 Cloudflare 的版本化部署（Worker Versions）冲突，加密 Secret 也不会被部署清空。

1. 先按 5.1 在 Cloudflare Dashboard → Worker → Settings → Variables and Secrets 中，把 `MAIL_DOMAIN`、`ADMIN_PASSWORD`、`JWT_TOKEN`（及可选的 `RESEND_API_KEY` 等）设为 **Secret（加密）类型**。
2. 在 GitHub 仓库 Secrets 中只需添加部署凭证：
   - 必填：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`
   - 可选：`WORKER_HEALTH_URL`（用于自动调用 `/api/runtime-config-health`）
3. 推送到 `main` 自动执行 `wrangler deploy`；运行时变量已是加密 Secret，部署不会触碰它们。
4. 工作流结束后查看健康检查输出。若未设置 `WORKER_HEALTH_URL`，工作流会跳过这一步，请直接访问部署域名的 `/api/runtime-config-health`，确认 HTTP 200 且 `success=true`。

#### 9. 上线后必做一次真实收件验证（E2E）

1. 发一封测试邮件到你的临时邮箱（例如 `netflix@readygo.cc.cd`）
2. 在 Worker 日志里执行 `wrangler tail <worker_name> --format pretty` 确认有触发日志
3. 用 D1 查询确认入库（`messages.received_at` 有最新记录）
