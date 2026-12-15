# 桌面客户端文档

`apps/desktop` 是面试助手的 Electron 桌面客户端，采用 **纯单机本地直连（BYOK）** 架构：语音转写完全在本地离线运行，大模型请求由客户端直接发往用户配置的 OpenAI 兼容 API，无需任何账号或服务端中转。

## 本地运行与调试

### 1. 开发模式

```bash
cd apps/desktop
npm install
npm run fetch:asr   # 首次运行拉取本地语音转写引擎（transcribe.cpp）
npm run dev         # 启动 Vite + Electron
```

### 2. 独立数据目录调试（推荐）

如果你的电脑上同时开着已安装的 `/Applications/面试助手.app`，直接 `npm run dev` 会触发 Electron 单实例锁退出。可以构建后用独立 `--user-data-dir` 启动，并复用本机已下载的语音模型：

```bash
cd apps/desktop
npm run build
MEETINGLY_MODEL_DIR="$HOME/Library/Application Support/面试助手/models" \
  ./node_modules/.bin/electron . --user-data-dir=/tmp/ia-standalone-test
```

### 3. 打包与签名验证系统声音

macOS 将系统音频采集权限归属到**启动进程**上。从终端启动时权限算在终端/IDE 头上，无法采集「面试官声音」。验证完整音视频链路请打包并从访达双击启动：

```bash
cd apps/desktop
npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir
codesign --force --deep --sign - release/mac-arm64/面试助手.app
```

首次从访达启动时，在系统弹窗中允许「麦克风」与「屏幕与系统音频录制」权限即可。

## 使用流程

1. **首次初始化引导**：未配置模型时，首屏展示温和的「欢迎使用面试助手」引导卡，填入 API 地址、API Key 和模型名称，点击 **「验证并保存」**（测试通过自动落盘并写入验证状态）；也可点「稍后再配，先逛逛」。
2. **新建面试**：
   - 顶部状态条展示缓存的模型验证状态（不会在每次切页时重复发请求扣 Token），点击「立即配置 / 修改」可就地弹出 `ModelConfigModal`，保留已填 JD 与步骤。
   - 填写职位描述（JD）与岗位名称；首次使用还需填写简历（支持粘贴或拖拽/选择 **PDF / Word `.docx` / Markdown / TXT / 图片** 由大模型自动整理）。
   - 进入 **设备检测**：自动检测麦克风、面试官声音、屏幕录制权限、本地中文转写模型，并对 **「模型与 API」** 执行实时连通性探测。
3. **面试进行中**：
   - 左侧实时流式展示双方转写气泡，右侧自动识别面试官提问并流式生成回答。
   - 按 `⌘ + ⇧ + S` 或点「截图回答」可截取屏幕由视觉模型解题。
   - 点击顶部「手机端同步」生成二维码，同一局域网下手机扫码即可同步查看转写/回答并远程控制。
   - 若中途出现模型限流或 Key 失效，错误卡片底部提供「检查 / 更换模型配置 →」，可原地弹窗热切换备用 Key/模型，不中断录音。
4. **面试结束与记录**：结束后自动保存本地记录（`meetings/<id>.json`）并跳转详情页。

## 核心 IPC 通道

定义在 [shared/ipc.ts](../apps/desktop/shared/ipc.ts)，主进程注册于 [electron/ipc/index.ts](../apps/desktop/electron/ipc/index.ts) 与 [electron/ipc/app.ts](../apps/desktop/electron/ipc/app.ts)：

| 通道 | 作用 |
|---|---|
| `settings:get` / `settings:update` | 读取与更新本地设置（受 `guard.ts` `EDITABLE` 白名单保护，含 `llm`） |
| `llm:test` | 对当前或候选 `LlmConfig` 发送最小 `max_tokens: 1` 探测请求并返回延迟或错误 |
| `resume:pick-file` | 弹出多格式原生文件选择框（PDF / DOCX / MD / TXT / 图片） |
| `resume:import-file` | 对选中或拖入的本地文件提取文本/图像并调用 LLM 整理为简历 |
| `interview:start` / `interview:end` / `interview:state` | 控制本地面试生命周期与计时 |
| `session:*` / `chat:*` / `asr:status` / `screen:*` / `lan:*` | 音频转写、AI 对话、本地模型状态、录屏权限与局域网面板 |

## 本地数据文件

默认存储于 `~/Library/Application Support/面试助手/`：

| 路径 | 说明 |
|---|---|
| `settings.json` | 本地配置（`0o600` 权限，含 `llm` 配置、非明文 `verifiedKey` 指纹、简历、隐私偏好） |
| `meetings/<id>.json` | 按场拆分的面试记录（仅存本机，兼容旧版单文件 `meetings.json` 自动迁移） |
| `models/` | 本地语音识别实时模型与精修模型（约 550MB+） |
| `logs/meetingly.log` | 主进程与渲染进程运行日志（不记录 `apiKey`） |

## 开发环境变量

仅在未打包的开发版本中生效：

| 变量 | 作用 |
|---|---|
| `MEETINGLY_MODEL_DIR` | 指定本地语音模型目录（便于独立 `userData` 调试时复用已下载模型） |
| `IA_FAKE_ASR=1` | 不采集真实音频，改为回放脚本面试（用于无麦环境下联调转写与自动回答） |
| `IA_SNAPSHOT=<目录>` + `IA_SNAPSHOT_SCRIPT` | 自动操作窗口并截图，用于界面回归检查 |
| `IGPT_LOG_LEVEL` | 调整日志级别（`debug` / `info` / `warn` / `error`） |
