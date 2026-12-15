# Interview Agent（面试助手）

一款面向真实面试场景的 **macOS 本地直连（BYOK）实时面试辅助桌面应用**：离线语音转写面试官与你的对话，直连你自己的 OpenAI 兼容大模型 API 实时生成回答，支持一键截图解题与局域网手机端同步查看。

> **单机本地模式**：无需注册账号，无需中转服务器，不走任何计费。API Key 与面试记录全部保存在你的本机。  
> （原账号与按分钟计费版本已完整归档在 [`archive/account-billing`](../../tree/archive/account-billing) 分支。）

## 核心功能

- **本地离线语音转写**：内置 `transcribe.cpp`（Nemotron 实时转写 + Qwen3-ASR Metal GPU 精修），支持同时采集麦克风（「我」）与系统音频（「面试官」）。
- **直连任意 OpenAI 兼容模型（BYOK）**：支持 DeepSeek、OpenAI、OpenRouter、阿里百炼、火山方舟、本地 Ollama 等任意兼容 `/v1/chat/completions` 的接口；配置修改即时生效，无需重启。
- **独立视觉模型支持**：支持为 `⌘⇧S` 截图回答单独配置多模态模型（例如主对话用 `deepseek-chat`，截图用 `gpt-4o` / `qwen-vl-max`）。
- **多格式 AI 简历导入**：支持点击选择或直接拖拽 **PDF、Word (`.docx`)、Markdown、TXT、图片（PNG / JPG / WebP）**，由大模型自动提取整理核心经历与量化数据，并支持一键撤销恢复上一版。
- **局域网手机端实时面板**：内置 HTTP + SSE 局域网服务（默认 9527 端口，随机 token 鉴权），手机扫码即可实时同步查看转写与回答，并远程触发截图、答上一句、追问、显隐桌面窗口或结束面试。
- **隐私保护**：支持屏幕共享隐藏（`setContentProtection` + Mission Control 隐藏）与窗口透明度独立调节（30%–100%）。

## 快速开始

### 环境要求

- macOS（Apple Silicon 推荐，支持 Metal GPU 加速精修）
- Node.js 22+

### 本地开发

```bash
cd apps/desktop
npm install
npm run fetch:asr   # 首次运行需拉取本地语音转写引擎（不入库）
npm run dev         # 启动 Vite + Electron
```

> **⚠️ macOS 系统声音权限说明**：从终端运行 `npm run dev` 时，macOS 会把系统音频录制权限归属到终端/IDE 上，导致无法采集「面试官声音」。如需完整测试系统声音采集，请使用下方打包命令生成 `.app` 后从**访达双击**启动。

### 打包与本地签名（macOS）

```bash
cd apps/desktop
npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir
codesign --force --deep --sign - release/mac-arm64/面试助手.app
```

生成产物位于 `apps/desktop/release/mac-arm64/面试助手.app`，从访达双击即可运行。首次启动会自动下载本地语音识别模型（约 550MB），并引导配置你的大模型 API。

## 常用快捷键

| 快捷键 | 作用 |
|---|---|
| `⌘ + ⇧ + S` | 截取当前屏幕并调用视觉模型回答（笔试/算法/图表题） |
| `⌘ + L` | 开始 / 暂停 / 恢复录音聆听 |
| `⌘ + ,` | 打开设置页面 |

## 目录结构

```text
apps/desktop/          Electron 桌面客户端（TypeScript + React + Tailwind + Vite）
prototype/             局域网手机端面板原型（prototype/lan-panel.html 与客户端单源同步）
docs/                  客户端与历史服务端文档
services/              历史云端服务（api / relay / mock，现已不在单机客户端中使用）
packages/contract/     历史客户端与服务端共享契约类型
infra/                 历史服务器部署脚本（nginx / systemd / sqlite backup）
```

详细客户端架构与开发说明见 [docs/client.md](docs/client.md)，AI 协作与工程规范见 [AGENTS.md](AGENTS.md)。

## 测试与检查

```bash
cd apps/desktop
npm run typecheck      # TypeScript 类型检查（渲染进程 + 主进程）
npm test               # Vitest 单元测试（82 项）
npm run build          # 生产构建检查
```

## License

Apache-2.0. Derived from Meetingly; see `NOTICE` and `UPSTREAM.md`.
