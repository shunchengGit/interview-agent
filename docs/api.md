# services/api 设计

账号、登录、余额、按分钟计费。Node + TypeScript（Fastify），MySQL 8+。

面试的转写和回答内容**不经过、不存储**在这里，只在客户端本机保存。服务端只记录时长和扣费。

## 计费规则

- 单价 ¥0.10/分钟，按**有效时长**的每个开始分钟计费。开始面试立即扣第 1 分钟。
- 有效时长只计“进行中”的时间。暂停（用户暂停或余额不足）期间不计时、不扣费。
- 已扣的分钟不退。在已付费的分钟内暂停、恢复或结束，不会再扣。
- 下一分钟扣不起时，面试进入 `paused_balance`，有效时长冻结在已付费的部分，余额不会变成负数。管理员充值后，下一次心跳自动恢复。
- 计时只用**数据库时钟**（`UTC_TIMESTAMP(3)`），客户端上报的时间一律不用。

## 面试状态

```
            pause                     resume
  active ─────────► paused ──────────────────► active
    │                 │
    │ 余额不够下一分钟   │ 暂停超过 30 分钟
    ▼                 ▼
paused_balance      ended (pause_timeout)
    │ 充值后心跳
    ▼
  active

任意未结束状态 ── 用户结束 / 退出登录 / 90 秒无心跳 ──► ended
```

| 常量 | 值 | 位置 |
|---|---|---|
| 单价 | 10 分 / 分钟 | `src/billing.ts` |
| 心跳超时 | 90 秒 | `src/billing.ts` |
| 暂停上限 | 30 分钟 | `src/billing.ts` |

客户端每 30 秒发一次心跳。90 秒没有心跳，服务端关闭面试，**只按最后一次心跳之前的时间计费**。后台每 30 秒扫描一次，关闭失联的面试。

## 接口

### 客户端

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/v1/auth/login` | `{username, password, device?}` → access token（15 分钟）+ refresh token（30 天） |
| POST | `/v1/auth/refresh` | `{refreshToken}` → 新的一对 token，旧 refresh token 立即失效 |
| POST | `/v1/auth/logout` | 撤销当前设备，结束这台设备上正在进行的面试 |
| GET | `/v1/me` | 账号、余额（分）、单价、可用分钟数、进行中的面试 |
| POST | `/v1/interviews` | 开始面试并扣第 1 分钟。余额不足返回 402，已有进行中的面试返回 409 |
| POST | `/v1/interviews/:id/heartbeat` | 补扣到期的分钟，返回当前状态 |
| POST | `/v1/interviews/:id/pause` | 暂停，不计费 |
| POST | `/v1/interviews/:id/resume` | 恢复。需要新的一分钟但余额不足时返回 402 |
| POST | `/v1/interviews/:id/end` | 结束，返回最终时长和费用 |

面试相关接口都返回同一结构：

```json
{ "id": 1, "status": "active", "activeSeconds": 75, "billedMinutes": 2,
  "costFen": 20, "balanceFen": 1980, "pauseRemainingSeconds": null, "endReason": null }
```

错误统一为 `{ "error": { "code": "insufficient_balance", "message": "余额不足 1 分钟，请联系管理员充值" } }`。`message` 可以直接显示给用户。

### relay（只在内网调用）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/internal/entitlement` | 请求头 `X-Internal-Token` + 用户的 `Authorization: Bearer`。返回 `{userId, active, interviewId}`。**只有 `active: true` 时才转发给模型** |

### 管理后台

临时使用共享密钥 `X-Admin-Token`。**上线前必须换成管理员登录 + 两步验证。**

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/admin/users` | `{username, password}` 开账号 |
| POST | `/admin/users/:id/topups` | `{amountFen, idempotencyKey, note?}` 充值。同一个 `idempotencyKey` 只生效一次 |

## 数据

见 `services/api/migrations/001_init.sql`。

- 金额全部用整数“分”存储。
- `ledger` 只追加，不修改。每一笔都和 `users.balance_fen` 在同一个事务里更新，并记录 `balance_after_fen`，用来对账。
- 所有修改余额的操作，先 `SELECT … FOR UPDATE` 锁住用户行，同一用户的扣费因此是串行的。测试里并发发 8 次心跳，只扣了一次。
- 每个用户同一时间最多一场未结束的面试，由生成列加唯一索引在数据库层保证。
- `users.balance_fen` 有 `CHECK (>= 0)`，余额不可能被扣成负数。

## 安全

- 密码用 argon2id 哈希。账号不存在时也会做一次哈希校验，避免通过响应时间判断账号是否存在。
- 登录按账号和 IP 分别计数：15 分钟内失败 5 次，锁定 15 分钟。
- 一个账号只能在一台设备上登录。新设备登录会撤销旧设备，并结束旧设备上的面试。
- access token 由 HMAC 签名，每次请求都会检查设备是否已撤销，所以退出登录后立即失效。
- refresh token 和密码都只存哈希。
- 未知错误只在服务端记录日志，返回给客户端的是通用提示。

## 本地开发

```bash
cd services/api
cp .env.example .env        # 填入数据库地址和三个密钥（openssl rand -hex 32）
npx -y npm@11 install       # 见下方说明
npm run migrate
npm run dev
npm test                    # 需要 TEST_DATABASE_URL，库名必须以 _test 结尾
```

`npm install` 用 npm 10.9.0（Node 23.3 自带的版本）会在解析 vitest 的 peer 依赖时崩溃，报错 `Cannot read properties of null (reading 'edgesOut')`，这是 npm 自身的 bug。用 npm 11 安装正常。esbuild 的 postinstall 脚本被 npm 11 默认拦截，这不影响使用：它的平台二进制包已经通过可选依赖安装好了。

## 还没做

- 管理后台的正式登录、两步验证，以及停用账号、重置密码、查看流水的接口。
- `/internal/usage`：relay 上报 token 用量，用于核算成本。
- 每场面试的模型调用频率和 token 上限，防止有人用脚本刷请求导致成本失控。
- relay 改造：接入 `/internal/entitlement`，删除 `APP_TOKEN`、套餐和 Deepgram 相关代码。
