# 桌面客户端

`apps/desktop` 基于 Meetingly。录音、本地转写、自动回答和截图这些底层能力沿用 Meetingly 原有代码。界面换成 `src/app/` 下新写的主窗口，Meetingly 原来的工具条和悬浮面板不再显示，代码保留下来给它自带的冒烟测试用。

## 连 mock 运行

```bash
# 终端 1：假数据服务（api + relay 都在这个端口）
cd services/mock && npm start                 # http://127.0.0.1:8787

# 终端 2：客户端
cd apps/desktop
npm run fetch:asr                              # 第一次运行时下载本地转写引擎
IA_API_URL=http://127.0.0.1:8787 npm run dev
```

测试账号的密码都是 `123456`：

| 账号 | 用途 |
|---|---|
| `demo` | 余额 ¥20 |
| `low` | 余额 ¥0.25，很快会用完 |
| `empty` | 余额 0，无法开始面试 |
| `disabled` | 已停用 |

需要充值时（替代管理后台）：`curl -X POST localhost:8787/mock/topup -d '{"username":"empty","amountFen":500}'`。加上 `MOCK_SPEED=30` 可以让计费时钟加快 30 倍，用来演示余额用完的情况。

### 系统声音在开发时的限制

macOS 把系统音频采集权限算在**启动应用的进程**上。`npm run dev` 从终端启动，权限算到终端/IDE 头上，而它们没有 `NSAudioCaptureUsageDescription`：音轨会立刻变成 `ended`，收不到声音，也不会弹授权框。

要验证「面试官声音」，用从访达启动的方式（和打包版一样）：

```bash
cd apps/desktop
npm run build
open -n -a "$PWD/node_modules/electron/dist/Electron.app" --args "$PWD"
```

首次使用时在系统弹窗里允许“屏幕与系统音频录制”。设备检测会自动播一声很轻的测试音，通过系统回环收回来；几秒内「面试官声音」就会变绿。

## 开发用的环境变量

只在未打包的开发版本中生效。

| 变量 | 作用 |
|---|---|
| `IA_API_URL` | 账号和计费服务的地址，默认 `http://127.0.0.1:8787` |
| `IA_RELAY_URL` | 模型网关的地址，默认和 `IA_API_URL` 相同 |
| `IA_FAKE_ASR=1` | 不采集真实音频，改为播放一段脚本面试。整条链路（转写 → 自动回答 → relay）都会走一遍 |
| `IA_SNAPSHOT=<目录>` + `IA_SNAPSHOT_SCRIPT` | 自动操作窗口并截图，用于界面检查 |

## 流程

登录 → 新建面试（填写岗位，第一次使用时还要填简历，然后做设备检测）→ 面试中 → 结束后自动打开这场面试的记录。

计费从“开始面试”时开始，服务端每 30 秒收到一次心跳。如果服务端判定面试已结束（余额不足、连接中断），客户端会停止录音、保存已有的转写，并弹窗说明原因。

## 和 Meetingly 不同的地方

- 不再使用 `APP_TOKEN`。请求 relay 时带的是登录后拿到的 access token。
- 去掉了套餐、云端转写、会议报告和账号同步。
- 屏幕共享隐藏（`stealth`）沿用 Meetingly 的做法，但作用在 `AppWindow` 上：开启后其他应用的截屏、录屏拍不到主窗口，macOS 的调度中心里也不显示。开关在「账户与设置 → 隐私」，默认开启。注意 macOS 14 起改用 ScreenCaptureKit 的会议软件可能仍能捕获窗口。
- 主窗口仍然和普通应用一样出现在 Dock 中（内置的托盘菜单也保留）。
- 登录凭证用系统钥匙串加密后保存在 `userData/session.bin`。
