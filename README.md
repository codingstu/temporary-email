# Freemail - 临时邮箱服务

一个基于 Cloudflare Workers + D1 + R2 构建的**开源临时邮箱服务**，支持邮件接收、发送、转发、用户管理等完整功能。

**当前版本 V5.2** · 邮箱首页支持深浅主题和手机端视图切换

`转发的地址需要在cloudflare Email Addresses中验证`

**[界面预览与使用说明](docs/zhanshi.md)** | 📖 **[一键部署指南](docs/yijianbushu.md)** | 📬 **[Resend 发件配置](docs/resend.md)** | 📚 **[API 文档](docs/api.md)**

## 功能特性

| 类别 | 特性 |
|------|------|
| 📧 **邮箱管理** | 随机生成临时邮箱 · 多域名支持 · 置顶/收藏 · 历史记录 · 邮箱搜索 |
| 💌 **邮件功能** | 实时接收 · 自动刷新 · 验证码智能提取 · HTML/纯文本 · 邮件转发 |
| ✉️ **发件支持** | Resend API 集成 · 多域名密钥 · 批量发送 · 定时发送 · 发件记录 |
| 👥 **用户管理** | 三层权限模型 · 用户/邮箱分配 · 邮箱单点登录 · 登录权限控制 |
| 🎨 **现代界面** | 首页跟随系统深浅主题 · 可收起的历史侧栏 · 手机端视图切换 · 邮箱总览列表/卡片视图 |
| ⚡ **技术架构** | Cloudflare Workers · D1 数据库 · R2 存储 · Email Routing |

> 💡 邮箱用户自行修改密码功能默认关闭，如需开启请将 `mailbox.html` 第 77-80 行取消注释。

## 版本历史

<details open>
<summary><strong>V5.2</strong>（2026-12-15）- 邮箱首页与移动端布局更新</summary>

- 顶栏、侧栏、表单和弹窗跟随系统切换深浅主题，修复深色模式下浅底白字的问题。
- 将生成设置和当前邮箱分开显示。选择或生成地址后，才显示复制、发信、清空等操作。
- 在「自定义地址」中填写用户名，按 Enter 创建，按 Esc 取消。手机端可在「生成邮箱」和「历史邮箱」间切换。
- 从 V5.1 升级无需迁移数据或新增环境变量。参见[界面预览](docs/zhanshi.md)与[发布检查](docs/yijianbushu.md#v52-home)。
</details>

<details>
<summary><strong>V5.1</strong>（2026-12-14）- 登录限速与站点配置加固</summary>

- 在访问 D1 前限制突发登录请求，登录成功后退回本次 D1 额度。
- 多个来源的累计失败仅延迟错误响应，保留其他来源正常登录的能力。
- 统一处理站点配置转义和 HTTPS 仓库链接校验。
- 22 项回归测试，部署步骤见 [一键部署指南](docs/yijianbushu.md)。
</details>

<details>
<summary><strong>V5.0</strong>（2026-12-11）- 邮箱访问控制与安全加固</summary>

- 修复跨邮箱读信、下载、批量查询、发件及已有邮箱认领越权
- 关闭“邮箱地址即密码”，新密码使用加盐 PBKDF2，修改密码或禁用账号后旧会话立即失效
- 增加 D1 登录限速、请求体／邮件大小限制、请求安全头及结构化安全日志
- 邮件 HTML 改为无脚本、无同源权限的隔离 iframe，阻止远程追踪资源
- 修复静态资源鉴权和邮箱列表页面权限判断，启用 Worker-first 路由
- 部署版本：`4831cdf2-c6be-45dd-86c0-1ce98baac050`（2026-12-11，Asia/Shanghai）
</details>

<details>
<summary><strong>V4.9</strong>- 部署稳定性与移动端体验</summary>

- 定位并修复"部署后配置丢失"根因：Dashboard 手填的明文(Plaintext)变量会被 `wrangler deploy` 按 `wrangler.toml` 对账清空；改为将 `MAIL_DOMAIN`、`ADMIN_PASSWORD`、`JWT_TOKEN` 在 Dashboard 设为 Secret(加密)类型，一次设置永久保留、部署不再清空
- 调整 CI 策略：运行时变量在 Dashboard 设一次，GitHub Actions 只负责 `wrangler deploy`，避免与 Cloudflare 版本化部署(Worker Versions)冲突
- CI Node 版本升级至 22 以满足最新 wrangler 要求，并保留 `/api/runtime-config-health` 部署后健康检查
- 长邮箱地址支持换行完整显示，不再被裁切
- 统一移动端媒体查询断点至 900px，消除 768/900 断点冲突
- 自动刷新在页面隐藏时暂停 1s 轮询计时，可见时自动恢复，减少后台无效计时
</details>

<details>
<summary><strong>V4.8</strong> - 邮件转发和收藏</summary>

- 邮箱管理页面支持按转发/收藏状态筛选
- 支持将指定邮箱转发到目标邮箱
- 批量前缀转发可通过 `FORWARD_RULES` 环境变量配置
</details>

<details>
<summary><strong>V4.5</strong> - 多域名发送配置</summary>

- 支持为不同域名配置不同的 Resend API 密钥
- 支持键值对、JSON、单密钥三种配置格式
- 系统根据发件人域名自动选择 API 密钥
</details>

<details>
<summary><strong>V4.0</strong> - 邮箱登录与全局管理</summary>

- 支持邮箱地址单点登录
- 全局邮箱管理功能，可限制单个邮箱登录
- 邮箱搜索、随机人名生成、列表/卡片视图切换
</details>

<details>
<summary><strong>V3.x</strong> - 用户管理与性能优化</summary>

- V3.5：数据库查询优化、R2 存储完整 EML、移动端适配
- V3.0：三层权限模型、用户管理后台、前端权限防护
</details>

<details>
<summary><strong>V1.x ~ V2.x</strong> - 基础功能</summary>

- V2.0：Resend 发件集成、邮箱置顶
- V1.0：邮箱生成、邮件接收、验证码提取
</details>

## 登录与站点配置加固（2026-12-14）

- `POST /api/login` 在读取请求体和初始化 D1 前调用 `LOGIN_RATE_LIMITER`。默认每个 Cloudflare 节点按 IP 近似限制为 10 秒 10 次，包含成功登录。部署前确认 `wrangler.toml` 中的 `namespace_id` 在当前 Cloudflare 账号内独立使用。使用 Wrangler 4.36.0 或更高版本。
- D1 使用现有 `login_attempts` 表，无需手动迁移。登录成功退回本次额度。单个账号在不同 IP 上的累计失败只会延迟错误响应。具体阈值及响应见 [登录接口说明](docs/api.md#post-apilogin)。
- 站点名称、页脚和邮件域名以转义后的文本写入 HTML。仓库按钮只接受不含用户名和密码的 HTTPS 地址。
- 本次未启用 ALTCHA。上线后可按 `login_limited`、`login_delayed` 观察触发情况。出现 `login_edge_unavailable` 表示边缘限速调用异常，D1 仍执行限制。出现 `login_refund_failed` 表示成功登录未能退回本次额度。

## 2026-12-11 安全加固记录（已部署）

本次更新封堵跨邮箱读写、批量邮件查询、下载、发件和已有邮箱认领越权；关闭“邮箱地址即密码”，隔离 HTML 邮件并禁用追踪资源；新增 D1 登录限速、密码加盐哈希和会话撤销检查。首次升级需重新登录，未设密码的邮箱需先由管理员设置密码才能独立登录。

- 安全检查结果和部署影响见 [安全检查报告](docs/security-review-2026-12-11.md)。
- CI 会在部署前执行 `npm test` 安全回归。
- `JWT_TOKEN` 只用于签名；脚本调用如有需要，单独配置随机 Secret `ADMIN_API_TOKEN`（至少 32 字符）。URL 管理令牌已移除。
- 线上健康检查 `/api/runtime-config-health` 已返回 `success=true`；未登录访问 `/api/session` 返回 401。
- 部署后会记录不含密码、令牌、邮箱地址和邮件内容的安全事件；日志保留期以 Cloudflare 套餐为准。

## 部署配置

### 快速开始

1. **部署到 Cloudflare**：Fork 本仓库，按照 [部署指南](docs/yijianbushu.md) 完成配置
2. **配置邮件路由**（收件必需）：域名 → Email Routing → Catch-all → 绑定 Worker
3. **配置发件**（可选）：参考 [Resend 配置教程](docs/resend.md)

> ⚠️ 防止“部署后变量丢失”（核心原则：变量在 Dashboard 设一次为 Secret，CI 只负责部署）
>
> 1. **把 `MAIL_DOMAIN`、`ADMIN_PASSWORD`、`JWT_TOKEN` 在 Dashboard → Worker → Settings → Variables and Secrets 中设为 Secret（加密）类型，不要用 Plaintext（明文）类型**。
>    这是最常见的丢失根因：明文变量会被 `wrangler deploy` 按 `wrangler.toml` 对账，由于本项目 toml 没有 `[vars]`，每次部署会把手填的明文变量清空；而 **加密 Secret 不受 deploy 影响、跨部署永久保留**。
>    若你已填成 Plaintext，删掉该行，重新以 Secret 类型添加同名变量即可。
> 2. 保持 `wrangler.toml` 不包含 `[vars]`（本项目已处理）
> 3. 不要随意修改 Worker 名称 `name`，避免发布到新脚本导致看起来像“变量被清空”
> 4. 每次发布后在 Dashboard → Worker → Settings 核对绑定，确认存在 `TEMP_MAIL_DB`、`MAIL_EML`、`MAIL_DOMAIN`、`JWT_TOKEN`
> 5. 访问 `/api/runtime-config-health`，确认 `success=true`；若为 `503`，按返回 `missing` 字段补齐变量/绑定

### CI 自动部署（推荐）

仓库已提供 GitHub Actions 工作流 [`deploy-worker.yml`](.github/workflows/deploy-worker.yml)。**变量在 Dashboard 设一次即可，CI 只负责部署**（这样不会与 Cloudflare 的版本化部署 Worker Versions 冲突）。

1. 在 Cloudflare Dashboard → Worker → Settings → Variables and Secrets 中，把 `MAIL_DOMAIN`、`ADMIN_PASSWORD`、`JWT_TOKEN`（及可选的 `RESEND_API_KEY` 等）设为 **Secret（加密）类型**。设一次即永久保留。
2. 在 GitHub 仓库 → Settings → Secrets and variables → Actions 中只需添加部署凭证：
   - 必填：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`
   - 可选健康检查地址：`WORKER_HEALTH_URL`（例如 `https://your-worker.example.workers.dev`）
3. 推送到 `main` 分支后自动执行 `wrangler deploy`。由于运行时变量已是加密 Secret，部署不会触碰它们。
4. 部署后访问 `/api/runtime-config-health`，若返回 `success=true` 即表示运行时配置完整。

### 环境变量

| 变量名 | 说明 | 必需 |
|--------|------|------|
| TEMP_MAIL_DB | D1 数据库绑定 | 是 |
| MAIL_EML | R2 存储桶绑定 | 是 |
| MAIL_DOMAIN | 邮箱域名，多个用逗号分隔 | 是 |
| ADMIN_PASSWORD | 严格管理员密码 | 是 |
| ADMIN_NAME | 严格管理员用户名（默认 `admin`） | 否 |
| JWT_TOKEN | JWT 签名密钥 | 是 |
| ADMIN_API_TOKEN | 可选管理员 API 凭证，至少32字符，与JWT_TOKEN不同 | 否 |
| RESEND_API_KEY | Resend 发件密钥，支持多域名配置 | 否 |
| FORWARD_RULES | 邮件转发规则 | 否 |
| SITE_NAME | 站点名称（左上角品牌、标题、页脚等） | 否 |
| REPO_URL | HTTPS 仓库地址（留空、无效或含用户凭据时隐藏按钮） | 否 |
| FOOTER_TEXT | 页脚文字（默认 "简约而不简单"） | 否 |

<details>
<summary><strong>RESEND_API_KEY 配置格式</strong></summary>

```bash
# 单密钥（向后兼容）
RESEND_API_KEY="re_xxxxxxxxxxxxxxxxxxxxxxxx"

# 键值对格式（推荐）
RESEND_API_KEY="domain1.com=re_key1,domain2.com=re_key2"

# JSON格式
RESEND_API_KEY='{"domain1.com":"re_key1","domain2.com":"re_key2"}'
```

系统会根据发件人域名自动选择对应的 API 密钥。
</details>

<details>
<summary><strong>FORWARD_RULES 配置格式</strong></summary>

规则按前缀匹配，`*` 为兜底规则。

⚠️ **重要**：转发目标邮箱必须在 Cloudflare 控制台中验证后才能使用：
1. 进入 Cloudflare 控制台 → 域名 → 电子邮件 → 电子邮件路由
2. 切换到「目标地址」选项卡
3. 点击「添加目标地址」，输入转发目标邮箱
4. 前往目标邮箱收取验证邮件并点击确认链接

```bash
# 键值对格式
FORWARD_RULES="vip=a@example.com,news=b@example.com,*=fallback@example.com"

# JSON格式
FORWARD_RULES='[{"prefix":"vip","email":"a@example.com"},{"prefix":"*","email":"fallback@example.com"}]'

# 禁用转发
FORWARD_RULES="" 或 "disabled" 或 "none"
```
</details>

## 故障排除

<details>
<summary><strong>常见问题</strong></summary>

1. **邮件接收不到**：检查 Email Routing 配置、MX 记录、MAIL_DOMAIN 变量
2. **数据库连接错误**：确认 D1 绑定名为 `TEMP_MAIL_DB`，检查 database_id
3. **登录问题**：确认 ADMIN_PASSWORD 和 JWT_TOKEN 已设置，清除浏览器缓存
4. **界面显示异常**：检查静态资源路径，查看浏览器控制台错误
5. **部署后变量“丢失”**：先确认是否发布到了错误账号/错误脚本名，再到 Worker Settings 检查 `bindings` 是否包含 `TEMP_MAIL_DB`、`MAIL_EML`、`MAIL_DOMAIN`、`JWT_TOKEN`，并调用 `/api/runtime-config-health` 查看缺失项
</details>

<details>
<summary><strong>调试技巧</strong></summary>

```bash
# 本地调试
wrangler dev

# 查看实时日志
wrangler tail

# 检查数据库
wrangler d1 execute TEMP_MAIL_DB --command "SELECT * FROM mailboxes LIMIT 10"
```
</details>

## 注意事项

- **静态资源缓存**：更新后若仍显示旧首页，先强制刷新，再按[发布检查](docs/yijianbushu.md#v52-home)核对资源版本
- **R2/D1 费用**：有免费额度限制，建议定期清理过期邮件
- **安全**：生产环境务必修改默认的 `ADMIN_PASSWORD` 和 `JWT_TOKEN`

## 许可证

Apache-2.0 license
