# AGENTS.md

This file provides guidance to AI agents working in this repository.

## 项目概述

interview-agent（面试助手）是一个 macOS 桌面应用，在真实面试中实时辅助：本地离线转写面试官与候选人的声音，直连用户自备的 OpenAI 兼容大模型 API（BYOK）自动生成回答，支持截图解题与局域网手机端同步面板。基于 Meetingly（Apache-2.0）导入后深度重写，上游代码已不再合并。

> **架构分支说明**：
> - `master`（当前分支）：**纯单机本地直连版（BYOK）**，彻底移除了账号登录、服务端计费与中转依赖，所有配置与面试记录仅存于本机。
> - `archive/account-billing`：归档保存了重构前的完整账号与按分钟计费版本（含 `services/api` + `services/relay` 联动）。

## 目录结构

```text
apps/desktop/          Electron 桌面客户端（TypeScript + React 19 + Tailwind 3 + Vite 8）
prototype/             手机端局域网面板原型（lan-panel.html 与 electron/services/lanPanel.ts 单源同步）
docs/                  客户端与历史服务端文档
services/api/          [归档] 原账号、计费、面试状态服务（Fastify + node:sqlite）
services/relay/        [归档] 原模型转发网关（纯 .mjs）
services/mock/         [归档] 原本地联调用假数据服务
packages/contract/     [归档] 原客户端与服务端契约类型
infra/                 [归档] 原服务器 nginx / systemd / backup 配置
```

## 客户端技术栈

| 组件 | 技术 |
|---|---|
| 桌面客户端 | Electron 44 + React 19 + Tailwind 3 + Vite 8 |
| 语音识别 | `transcribe.cpp`（Nemotron 实时 + Qwen3-ASR 精修，Metal GPU） |
| 大模型直连 | 官方 `openai` SDK（动态读取本机 `settings.llm`，兼容任意 OpenAI 协议服务商及本地 Ollama） |
| 简历解析 | `unpdf`（PDF）+ `mammoth`（Word `.docx`）+ UTF-8（MD/TXT）+ 视觉模型（PNG/JPG/WebP） |
| 本地存储 | JSON 原子写入（`settings.json` `0o600` 权限，`meetings/<id>.json` 按场拆分） |

## 客户端架构

```text
apps/desktop/
├── shared/
│   ├── types.ts              共享类型、LlmConfig、isLlmConfigured / llmConfigSignature / isLlmVerified / isLikelyTextOnlyModel
│   ├── interview.ts          本地面试计时状态（InterviewTimerState）、InterviewSetup、InterviewView
│   ├── ipc.ts                IPC 通道单一真相源（InvokeMap / EventMap / RendererApi）
│   └── i18n.ts               多语言工具
├── electron/
│   ├── main.ts               主进程入口，组装所有本地服务（无账号/计费依赖）
│   ├── preload.ts            预加载脚本，暴露 window.api（含 webUtils.getPathForFile 拖拽路径解析）
│   ├── ipc/
│   │   ├── index.ts          设置、录音、聊天、ASR、屏幕权限、LAN 通道
│   │   ├── app.ts            面试、历史记录、llm:test、resume:pick-file / resume:import-file
│   │   └── guard.ts          trustedFrame 校验与 rendererSettingsPatch 字段白名单（含 llm）
│   ├── windows/AppWindow.ts  主窗口（屏幕共享隐藏、透明度）
│   ├── menuBar.ts            菜单栏图标（Tray）
│   ├── shortcuts.ts          全局快捷键（⌘⇧S 截图、⌘L 录音）
│   └── services/
│       ├── llm.ts            直连 OpenAI 兼容客户端（动态重建、URL 规范化、独立视觉模型、testConnection）
│       ├── resumeImport.ts   多格式简历提取（PDF/DOCX/MD/TXT/图片）+ LLM 整理
│       ├── interview.ts      面试控制器（本地 InterviewTimerState + session + chat + 30s 草稿保存）
│       ├── session.ts        录音会话（本地转写 + 精修）
│       ├── chat.ts           AI 对话（自动回答 SKIP_TOKEN 门控 + 追问 + 截图回答）
│       ├── settings.ts       设置持久化（0o600 权限，自动规范化 llm 字段）
│       ├── meetings.ts       面试记录按场存储（meetings/<id>.json，兼容旧 meetings.json 迁移与旧 billing 字段）
│       ├── asrModel.ts       实时语音模型下载管理
│       ├── refine.ts         精修模型（Qwen3-ASR，Metal GPU）
│       ├── localAsr.ts       本地 ASR worker 通信
│       ├── capture.ts        屏幕截图
│       ├── lanServer.ts      局域网手机端实时面板（HTTP + SSE，默认 9527 端口）
│       └── lanPanel.ts       手机端面板 HTML 单源模板（与 prototype/lan-panel.html 同步）
└── src/app/
    ├── AppWindow.tsx         主窗口（侧边栏 + 首屏初始化引导 + 页面路由）
    ├── ModelConfigForm.tsx   统一模型配置表单（「验证并保存」/「仅保存」、纯文本模型视觉提示）
    ├── ModelConfigModal.tsx  全应用统一的独立模型配置弹窗（设置/新建面试/导入简历/面试中热切换复用）
    ├── ResumeEditor.tsx      统一多格式简历编辑器（选择+拖拽导入、AI 解析遮罩、一键撤销、未配模型闭环）
    ├── NewInterviewPage.tsx  新建面试（缓存验证状态条 + JD + 简历 + 设备检测）
    ├── DeviceCheck.tsx       设备检测（麦克风 + 系统声音 + 屏幕录制 + 本地转写 + 模型与 API 实时探测）
    ├── InterviewPage.tsx     面试中（转写 + 回答 + 错误卡片热切换模型 + 局域网分享）
    ├── RecordPage.tsx        面试记录详情（本地只读查看与删除）
    └── SettingsPage.tsx      设置页（模型状态卡触发独立弹窗 + 简历 + 回答 + 隐私）
```

## 关键设计决策

- **纯本地直连（BYOK）**：无登录页、无计费心跳、无服务端依赖；`Llm` 每次请求动态读取 `settings.llm`，修改后无需重启立即生效。
- **非明文验证指纹**：`LlmConfig.verifiedKey` 存储 `baseUrl | model | FNV-1a(apiKey)` 指纹（不含明文 Key），结合 `verifiedAt` / `verifiedLatencyMs` 缓存验证状态；只要主配置任一字段变更即失效为“未验证”。新建面试页仅读取缓存态，避免切页浪费 Token，在「设备检测」步骤才执行实时连通性探测。
- **统一独立弹窗 `ModelConfigModal`**：设置页、新建面试、设备检测、简历导入与面试中报错全部复用同一个独立配置弹窗，保留当前表单进度、面试中热切换不中断录音。
- **视觉模型主动提示**：`isLikelyTextOnlyModel()` 识别 `deepseek-chat`、`deepseek-reasoner`、`qwen-plus` 等常见纯文本模型，未配视觉模型时提前提醒 `⌘⇧S` 截图回答限制；`vision()` 支持单独配置 `visionModel` / `visionBaseUrl` / `visionApiKey`。
- **两步式多格式简历导入**：拆分为 `resume:pick-file`（仅弹系统文件选择框）与 `resume:import-file`（选中或拖入文件后才展示解析遮罩并调用 AI），避免弹窗瞬间误显示“正在解析”；导入前自动校验模型配置，导入覆盖后提供「撤销恢复上一版」。
- **IPC 字段白名单**：`electron/ipc/guard.ts` 的 `EDITABLE` 白名单控制渲染进程允许更新的 `Settings` 字段——**每次在 `Settings` 中新增可编辑字段时，必须同步加入 `EDITABLE`**，否则会被静默过滤。
- **本地面试状态机**：`InterviewController` 内部维护 `InterviewTimerState`（`idle | active | ended`），统一驱动菜单栏、主窗口与局域网手机端面板；结束面试所有路径统一走 `view.finished`。
- **屏幕共享隐藏**：`setContentProtection` + Mission Control，和窗口透明度独立。
- **手机端局域网实时面板**：`LanServer` 优先绑定物理网卡内网 IP（默认 9527 端口，冲突回退随机端口），通过随机 token 鉴权与 SSE 推送实时转写、AI 回答与 `timer` 状态；**修改 `lanPanel.ts` 必须同步修改 `prototype/lan-panel.html`**（有单测强制校验）。

## 本地开发与调试

```bash
# 安装依赖与本地语音引擎
cd apps/desktop
npm install
npm run fetch:asr

# 开发模式（Vite + Electron；注意：终端启动无法采集系统声音）
npm run dev

# 独立数据目录启动已构建版本（不与正在运行的 /Applications/面试助手.app 抢单实例锁，且复用本机语音模型）
npm run build
MEETINGLY_MODEL_DIR="$HOME/Library/Application Support/面试助手/models" \
  ./node_modules/.bin/electron . --user-data-dir=/tmp/ia-standalone-test

# 打包与 ad-hoc 深度签名（macOS arm64）
npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir
codesign --force --deep --sign - release/mac-arm64/面试助手.app
codesign --verify --deep --strict release/mac-arm64/面试助手.app
```

## 测试与类型检查

```bash
cd apps/desktop
npm run typecheck      # tsc -p tsconfig.json && tsc -p tsconfig.electron.json
npm test               # Vitest 单元测试（11 个测试文件，82 项测试）
npm run build          # Vite 构建 renderer + main + preload + asr-worker
```

## 注意事项

- **系统声音权限**：从终端启动的 Electron 拿不到 macOS 系统声音（权限归属终端），必须打包后从访达双击 `.app` 启动。
- **单实例锁**：同一 `userData` 目录只允许运行一个实例；强制杀进程后若起不来，需清理 `~/Library/Application Support/面试助手/Singleton*`，或调试时传入 `--user-data-dir=/tmp/...`。
- **日志脱敏**：主进程 `instrument()` 仅记录非敏感设置项，切勿将 `settings.llm.apiKey` 或完整 `Settings` 对象写入 `meetingly.log`。
- **历史兼容**：`Meeting.billing` 在 `shared/types.ts` 中保留为可选字段，仅用于兼容读取历史落盘的 `meetings/<id>.json`。
- **归档云端服务**：`services/api`、`services/relay` 与 `<server-ip>` 服务器运维流程已归档至 `archive/account-billing` 分支；若操作服务器 nginx，仍需严守备份 + `nginx -t` 红线。
