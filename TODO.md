# TODO

截至 2026-11-28。`[x]` 是本地验证过的，`[ ]` 是没做的，带 ⚠️ 的是代码写了但没在真实环境跑过。

现状一句话：客户端 + mock + 真实 DeepSeek 全链路已打通（`scripts/start-dev.sh` 一键启动）；mac 包已出（未签名）；管理后台和签名公证都没有。

## 1. relay 接入真实 api ✅

- [x] 每个请求先调 `GET /internal/entitlement`，只有 `active: true` 才转发给模型
- [x] 用用户的 access token 鉴权；客户端 headers `X-Interview-Task` + `X-Device-Id` + `Authorization: Bearer`
- [x] 删掉 `plans.mjs`、`quotas.mjs`、Deepgram、`APP_TOKEN`
- [x] 错误码对齐 `packages/contract` 的 `ErrorCode`
- [x] 21 个 relay 测试全过

## 2. 真实模型链路 ✅

- [x] 本地 relay 指向 DeepSeek（`deepseek-flash`），mock 提供 entitlement
- [x] 客户端通过 `.env` 文件读 `IA_RELAY_URL`，从访达启动也能连本地 relay
- [x] `scripts/start-dev.sh` 一键启动 mock + relay + 客户端
- [x] 真实回答已验证（不再是 mock 的 66 字通用回复）
- [x] 钥匙串弹窗已去掉（dev 模式 base64，不碰 safeStorage）

## 3. 客户端：真实环境验证

- [ ] 在腾讯会议 / Zoom / 飞书上验证系统声音采集 + 麦克风 / 屏幕录制权限弹窗
  - ⚠️ 从终端启动拿不到系统声音（macOS 权限算在终端头上），**必须从访达双击 .app 启动**
- [ ] 真实会议软件里验证「屏幕共享隐藏」：共享整屏 / 共享窗口都看不到主窗口
- [x] 「本地中文转写」检测格改成真检查：IPC `asr:status` 报告实时模型 / 精修模型是否就绪、下载进度
- [ ] 真实麦克风下的识别和回答质量（Metal 第二遍 0.5s/句，但没在真实面试里看效果）

## 4. 客户端：已完成的功能

- [x] 屏幕共享隐藏（`setContentProtection` + Mission Control），设置页有开关，默认开启
- [x] 窗口透明度（`setOpacity`），设置页滑块 30%–100%，和屏幕共享隐藏相互独立
- [x] 菜单栏图标（WorkBuddy 风格）：气泡声波单色模板图 22/@2x 44，点击只弹菜单不碰主窗口
- [x] 菜单：最近面试 / 新建面试 / 打开-隐藏面试助手 / 查看日志 / 退出；面试中加「截图回答」「结束面试」和岗位名
- [x] 菜单栏图标不显示计时（已去掉）
- [x] 全局快捷键 ⌘⇧S 截图、⌘L 录音；Meetingly 其他键清空
- [x] 准备阶段不扣费：先录音再计费，面试页有分阶段提示
- [x] 结束面试三条路径统一走 `view.finished`，页面都能正确离开 live
- [x] 重启后自动结束服务端遗留的面试（`billing.closeStale`），新建面试不再被 409 卡住
- [x] 中文第二遍识别改用 Metal（每句 0.5s vs CPU 2.2s）
- [x] 登录页 / 转写气泡 / 全局样式修复
- [x] 应用图标重做：蓝紫渐变气泡，1024 填满
- [x] 产品名「面试助手」、`appId app.interview-agent.desktop`、`LSUIElement: false`
- [x] 钥匙串弹窗去掉（dev 模式不碰 safeStorage）

## 5. 客户端：小项

- [x] 全局快捷键被占用时提示用户（设置页显示被占用的快捷键）
- [x] macOS 菜单栏「面试助手 → 设置…」接到账户页
- [x] 菜单「截图回答」的 accelerator 和全局 ⌘⇧S 重复注册（已去掉菜单的 accelerator）
- [x] 退出登录时保留本地会议记录（用户选择不清除）
- [x] 崩溃后重启：自动结束遗留面试并 toast 提示「检测到上次未结束的面试，已自动结束」

## 6. 管理后台 `apps/admin`

现在充值只能 `curl /mock/topup` 或直接改库。

- [ ] 管理员正式登录
- [ ] 建号、停用、重置密码、改余额（幂等键）
- [ ] 余额流水查询
- [ ] 两步验证

## 7. 服务端其他

- [x] 数据库改用 SQLite（`node:sqlite`，零依赖，WAL 模式）
- [x] api 部署到 `115.190.148.200:8091`（systemd `interview-api.service`）
- [x] relay 部署到 `115.190.148.200:8090`（systemd `interview-relay.service`）
- [x] 专用域名：`https://interview-agent.underpinetree.com/api/` 和 `/relay/`，Let's Encrypt 证书，配置在 `infra/nginx/interview-agent.conf`
- [x] 端到端验证：建号→充值→登录→开始面试→DeepSeek 真实回答（走公网域名）
- [x] `/internal/usage`：relay 每 5 分钟上报当日 token 用量，api 存 `usage_daily`（按天 + 用户，取最大值不回退）
- [x] 限额：每用户每分钟 `RPM_PER_USER=60` 次，每场面试 `MAX_TOKENS_PER_INTERVIEW=200000` token
- [x] 生产密钥轮换为随机值（`TOKEN_SECRET` / `INTERNAL_TOKEN` / `ADMIN_TOKEN`），管理 token 存在服务器 `/root/.interview-agent-admin-token`
- [x] nginx 屏蔽 `/api/admin/` 和 `/api/internal/`（公网 404，relay 走 127.0.0.1 不受影响）
- [x] SQLite 每日备份：`infra/backup/interview-backup.mjs` + `interview-backup.timer`（03:20，`VACUUM INTO`，保留 7 份）
- [ ] 并发压测

## 8. 发布前

- [ ] macOS 签名、公证、DMG（现在只是本地 `electron-builder --mac dir`，ad-hoc 签名）
- [ ] 更新源 `publish.url`
- [ ] `UPSTREAM.md` 里的上游值清单过一遍

## 9. 明确不做

- 手机端、网页版、暂停 / 继续、免费额度、云端转写、会议报告、账号同步

## 建议顺序

**小项（5）→ 发布（8）→ 服务端（7）→ 真实环境验证（3）→ 管理后台（6）**

模型链路已通，小项和发布准备可以马上做；真实环境验证和管理后台优先级最低，等有真实用户再验。
