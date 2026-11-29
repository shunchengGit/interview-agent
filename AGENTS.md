# AGENTS.md

This file provides guidance to AI agents working in this repository.

## 项目概述

interview-agent 是一个 macOS 桌面应用，在真实面试中实时辅助：本地转写面试官的声音，自动用 AI 生成回答。基于 Meetingly（Apache-2.0）导入后重写，上游代码已不再合并。

**服务器**：`115.190.148.200`（CentOS Stream 9），通过 SSH（`root`，密钥认证）管理。部署了 nginx（443 公网入口）反代 interview-agent 的 api（8091）和 relay（8090），以及 9router（20128）、cost-controller（20130）等其他服务。

**域名**：`interview-agent.underpinetree.com`（Let's Encrypt 证书），`/api/` → 8091，`/relay/` → 8090。

## 目录结构

```
apps/desktop/          Electron 桌面客户端（TypeScript + React + Tailwind）
services/api/          账号、计费、面试状态（Fastify + node:sqlite）
services/relay/        模型网关（纯 .mjs，转发 DeepSeek）
services/mock/         假数据服务（开发用，api + relay 合一）
packages/contract/     客户端与服务端共享的 API 契约类型
infra/nginx/           nginx 配置（interview-agent.conf）
infra/systemd/         systemd unit（interview-api、interview-relay、interview-backup）
infra/backup/          SQLite 备份脚本
docs/                  运维文档
```

## 技术栈

| 组件 | 技术 |
|---|---|
| 桌面客户端 | Electron 44 + React 18 + Tailwind 3 + Vite 8 |
| 语音识别 | transcribe.cpp（Nemotron 实时 + Qwen3-ASR 精修，Metal GPU） |
| api | Fastify 5 + `node:sqlite`（Node 22 内置，零依赖） |
| relay | 纯 `.mjs`，无框架，转发 OpenAI 兼容接口 |
| 模型 | DeepSeek（`deepseek-flash`，通过 relay） |
| 数据库 | SQLite（WAL 模式，`/var/lib/interview-agent/interview.db`） |
| 部署 | systemd + nginx + Let's Encrypt |

## 本地开发

```bash
# 一键启动 mock + relay + 客户端
cd apps/desktop && bash scripts/start-dev.sh

# 或分开启动
cd services/mock && npm start          # mock api + relay on :8787
cd services/relay && node relay.mjs    # real relay on :8090（需设环境变量）
cd apps/desktop && npm run dev         # Vite + Electron（系统声音不可用）

# 打包
cd apps/desktop && npm run build && CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir
codesign --force --deep --sign - release/mac-arm64/面试助手.app
```

**⚠️ 系统声音限制**：从终端启动 Electron 拿不到系统声音（macOS 把权限算在终端头上）。必须从访达双击 `.app` 启动。

## 测试

```bash
# api（54 个测试，需要 Node 22+）
cd services/api && npm test

# relay（20 个测试）
cd services/relay && node --test

# desktop（86 个测试）
cd apps/desktop && npm test

# 类型检查
cd apps/desktop && npm run typecheck
cd services/api && npm run typecheck
```

## 服务器部署

### 服务管理

```bash
ssh root@115.190.148.200

# 重启
systemctl restart interview-api interview-relay

# 查看日志
journalctl -u interview-api --no-pager -n 20
journalctl -u interview-relay --no-pager -n 20

# 备份（每天 03:20 自动，手动触发）
systemctl start interview-backup.service
ls /var/lib/interview-agent/backups/
```

### 更新部署

```bash
# 本地构建
cd services/api && npm run build
cd apps/desktop && npm run build

# 打包上传（COPYFILE_DISABLE 避免 macOS 的 ._ 文件）
COPYFILE_DISABLE=1 tar czf /tmp/ia-update.tar.gz \
  services/api/dist services/api/migrations \
  services/relay/relay.mjs services/relay/models.mjs
scp /tmp/ia-update.tar.gz root@115.190.148.200:/tmp/

# 服务器上解压并重启
ssh root@115.190.148.200 "cd /opt/interview-agent && rm -rf services/api/dist && tar xzf /tmp/ia-update.tar.gz && systemctl restart interview-api interview-relay"
```

### 管理操作（SSH 到服务器后执行）

```bash
# 建号
curl -X POST http://127.0.0.1:8091/admin/users \
  -H "x-admin-token: $(cat /root/.interview-agent-admin-token)" \
  -H 'content-type: application/json' \
  -d '{"username":"xxx","password":"xxxxxxxx"}'

# 充值
curl -X POST http://127.0.0.1:8091/admin/users/1/topups \
  -H "x-admin-token: $(cat /root/.interview-agent-admin-token)" \
  -H 'content-type: application/json' \
  -d '{"amountFen":2000,"idempotencyKey":"topup-001"}'
```

## API 端点

### 客户端 → api（`https://interview-agent.underpinetree.com/api/`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 健康检查 |
| POST | `/v1/auth/login` | 登录，返回 access + refresh token |
| POST | `/v1/auth/refresh` | 刷新 access token（refresh token 旋转） |
| GET | `/v1/me` | 账号信息 + 余额 + 进行中的面试 |
| POST | `/v1/interviews` | 开始面试（计费第 1 分钟） |
| POST | `/v1/interviews/:id/heartbeat` | 心跳（每 30 秒，计费后续分钟） |
| POST | `/v1/interviews/:id/end` | 结束面试 |

### relay → api（仅内网，`x-internal-token` 鉴权）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/internal/entitlement` | relay 每次模型请求前检查：面试进行中 + 余额够 |
| POST | `/internal/usage` | relay 每 5 分钟推送当日 token 用量 |

### 管理（仅 SSH，公网 404）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/admin/users` | 建号 |
| POST | `/admin/users/:id/topups` | 充值（幂等键） |

### relay（`https://interview-agent.underpinetree.com/relay/`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 健康检查 + 模型配置 |
| POST | `/v1/chat/completions` | OpenAI 兼容，流式转发到 DeepSeek |

## 客户端架构

```
electron/main.ts          入口，组装所有服务
electron/windows/AppWindow.ts   主窗口（屏幕共享隐藏、透明度、紧凑模式）
electron/menuBar.ts       菜单栏图标（Tray）
electron/shortcuts.ts     全局快捷键（⌘⇧S 截图、⌘L 录音）
electron/services/
  account.ts              登录、token 刷新、session 持久化
  billing.ts              计费（start/heartbeat/end + closeStale）
  interview.ts            面试控制器（billing + session + chat 统一启停）
  session.ts              录音会话（本地转写 + 精修）
  chat.ts                 AI 对话（自动回答 + 截图回答）
  llm.ts                  模型调用（通过 relay）
  asrModel.ts             语音模型下载管理
  refine.ts               精修模型（Qwen3-ASR，Metal GPU）
  localAsr.ts             本地 ASR socket（worker 进程）
  settings.ts             设置持久化
  meetings.ts             面试记录存储（按场拆分为 meetings/<id>.json，兼容旧 meetings.json 自动迁移）
  secretBox.ts            refresh token 编码（base64，非加密）
  capture.ts              截图
  lanServer.ts            局域网手机端实时面板（HTTP + SSE，默认 9527 端口）
  lanPanel.ts             手机端面板 HTML 单源模板（与 prototype/lan-panel.html 同步）
src/app/                  React 页面
  AppWindow.tsx            主窗口（侧边栏 + 页面路由）
  LoginPage.tsx            登录
  NewInterviewPage.tsx     新建面试（岗位 + 简历 + 设备检测）
  InterviewPage.tsx        面试中（转写 + 回答）
  RecordPage.tsx           面试记录详情
  AccountPage.tsx          账户与设置
  DeviceCheck.tsx          设备检测（麦克风 + 系统声音 + 模型 + 网络）
```

## 关键设计决策

- **先录音再计费**：模型加载可能 20 秒，这段时间不扣费
- **结束面试三条路径统一**：主窗口按钮 / 菜单栏 / 服务端，都走 `view.finished`
- **重启自动清理遗留面试**：`billing.closeStale()` 结束服务端仍 active 的面试
- **屏幕共享隐藏**：`setContentProtection` + Mission Control，和窗口透明度独立
- **钥匙串不用**：refresh token 靠文件权限（0o600）保护，base64 编码防随手查看
- **suggestions / ownKey / logout 已删**：UI 不存在这些功能，代码已清理
- **手机端局域网实时面板**：`LanServer` 优先绑定物理网卡内网 IP（默认 9527 端口，冲突时回退随机端口），通过随机 token 鉴权与 SSE 推送实时转写（含中间态）、AI 回答及计费状态，支持远程截图/答上句/追问/显隐窗口/结束面试；`lanPanel.ts` 与 `prototype/lan-panel.html` 保持单源同步

## 环境变量

### api（`/opt/interview-agent/services/api/.env`）

| 变量 | 说明 |
|---|---|
| `DATABASE_FILE` | SQLite 文件路径 |
| `TOKEN_SECRET` | JWT 签名密钥（96 位随机） |
| `INTERNAL_TOKEN` | relay 内部鉴权（64 位随机） |
| `ADMIN_TOKEN` | 管理接口鉴权（64 位随机，存 `/root/.interview-agent-admin-token`） |
| `HOST` / `PORT` | 监听地址（默认 127.0.0.1:8091） |

### relay（`/opt/interview-agent/services/relay/.env`）

| 变量 | 说明 |
|---|---|
| `API_URL` | api 地址（`http://127.0.0.1:8091`） |
| `INTERNAL_TOKEN` | 和 api 一致 |
| `UPSTREAM_BASE_URL` | 模型网关（`https://api.deepseek.com/v1`） |
| `UPSTREAM_API_KEY` | DeepSeek API key |
| `DEFAULT_MODEL` | 默认模型（`deepseek-flash`） |
| `MAX_TOKENS_PER_INTERVIEW` | 每场面试 token 上限（200000） |
| `RPM_PER_USER` | 每用户每分钟请求上限（60） |

### 客户端（`~/Library/Application Support/面试助手/.env`）

| 变量 | 说明 |
|---|---|
| `IA_API_URL` | api 地址（`https://interview-agent.underpinetree.com/api`） |
| `IA_RELAY_URL` | relay 地址（`https://interview-agent.underpinetree.com/relay`） |

## 注意事项

- **生产 nginx 红线**：改 `coding-api-3671-underpinetree.conf` 前必须备份，`nginx -t` 通过后再 reload。这个文件服务 9router 等生产服务，弄坏会导致全线 502。
- **AppleDouble 文件**：macOS `tar` 会带出 `._` 前缀文件，部署时用 `COPYFILE_DISABLE=1`，migrate 已过滤。
- **单实例锁**：`pkill -f "面试助手"` 后要删 `~/Library/Application Support/面试助手/Singleton*`，否则新实例起不来。
- **系统声音权限**：从终端启动的 Electron 拿不到系统声音，必须从访达双击 `.app`。
- **Node 版本**：api 需要 Node 22+（`node:sqlite`），服务器用 nvm 的 `/root/.nvm/versions/node/v22.23.4/bin/node`。relay 用 Node 20+ 即可。
