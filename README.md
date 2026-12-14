<div align="center">
  <img src="./assets/meta-live2d-logo-cropped.png" alt="Meta-Live2D Logo" width="360" />
  <p>基于 FastAPI + Next.js 的 Live2D 数字人交互平台，支持 ASR / TTS / Vision / Agent 模块化接入。</p>

  <p>
    <img src="https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white" alt="Python 3.10+" />
    <img src="https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white" alt="FastAPI Backend" />
    <img src="https://img.shields.io/badge/Next.js-Frontend-000000?logo=nextdotjs&logoColor=white" alt="Next.js Frontend" />
    <img src="https://img.shields.io/badge/Live2D-Cubism-FF6B6B" alt="Live2D Cubism" />
    <img src="https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white" alt="Docker Ready" />
    <img src="https://img.shields.io/badge/License-Apache--2.0-blue" alt="Apache 2.0" />
  </p>

  <p>
    <a href="#快速开始">快速开始</a> ·
    <a href="./docs/deploy_instrction.md">部署文档</a> ·
    <a href="./docs/developer_instrction.md">开发文档</a> ·
    <a href="./docs/Q&A.md">常见问题</a>
  </p>
</div>

## 项目简介

Meta-Live2D 是一个面向 Web 的数字人交互平台，内置原创 Live2D 角色 **MochiStar-42（星绒·42）** 与暗色演播室风格前端（Sentio 数字人工作室），提供角色展示、文本/语音对话、视觉能力接入、右下角项目挂件嵌入，以及面向 Dify、FastGPT、Coze、OpenAI Compatible 等服务的 Agent 扩展能力。

项目采用前后端分离架构：

- 后端使用 FastAPI 提供 REST API 与 WebSocket 能力，服务入口在 `main.py`，接口统一挂载在 `/adh` 前缀下。
- 前端使用 Next.js 15 构建，产品页入口位于 `web/app/(products)/sentio`，支持 Live2D 与 WebGL 双渲染器按需切换。
- 引擎与 Agent 通过配置和注册机制组织，便于替换 ASR、TTS、Vision 和上层业务编排。

## 界面预览

| Desktop（Sentio 数字人工作室） | Mobile |
| --- | --- |
| ![Meta-Live2D Desktop](./assets/webPage.png) | ![Meta-Live2D Mobile](./assets/phone_web.png) |

### 默认原创角色：MochiStar-42（星绒·42）

![MochiStar-42 五态设定](./assets/skygazer42-mascot/mochistar42-5states.png)

- 支持 `Idle` / `Greeting` / `Listening` / `Thinking` / `Speaking` 五态动作与语音口型同步。
- 采用自研连续软形变针织袖与独立弹性猫耳驱动（[`web/lib/live2d/src/custom-rig/`](./web/lib/live2d/src/custom-rig/)），支持鼠标视线跟随、待机自然微晃与点击挥手互动。
- 内置一键可复现资产构建脚本 [`assets/skygazer42-mascot/build_mochistar42_live2d.py`](./assets/skygazer42-mascot/build_mochistar42_live2d.py)。

## 核心能力

- **原创 Live2D 与双渲染器支持**：内置 `MochiStar-42` 等多套 Live2D 模型及 WebGL 渲染器，桌面端与移动端自适应展示。
- **Sentio 暗色演播室界面**：顶部悬浮 HUD（当前角色与状态指示、免按键对话开关、画廊与设置直达）、左侧非遮挡对话流与融合式玻璃态输入坞，后端离线时提供清晰恢复提示。
- **右下角项目挂件嵌入**：支持通过 `embed.js` / `iframe` 将透明底数字人助手嵌入任意文档站或业务页面，说明见 [`web/examples/README.md`](./web/examples/README.md)。
- **语音链路**：支持实时/流式交互，可接入 ASR 与 TTS，并驱动实时口型同步与音频队列打断。
- **[免按键对话](./docs/vision-speech.md)** 默认仅用麦克风，浏览器通过本地 Silero VAD 检测人声。需要人脸或唇动辅助时可打开视觉检测，服务端按需加载所选模型。
- **Agent 扩展**：支持 OpenAI Compatible、Dify、FastGPT、Coze 等外部服务。
- **Vision 模块**：支持人脸/唇形检测与 OpenCV 人脸检测能力。
- **本地扩展与自定义角色**：支持 Docker 快速体验、本地源码开发，以及在浏览器内临时注册并持久化自定义 Live2D 角色。

## 能力矩阵

| 模块 | 当前仓库内可用配置 |
| --- | --- |
| Agent | `repeaterAgent`、`openaiAPI`、`difyAgent`、`fastgptAgent`、`cozeAgent` |
| ASR | `difyAPI`、`cozeAPI`、`tencentAPI`、`funasrStreamingAPI` |
| TTS | `edgeAPI`、`tencentAPI`、`difyAPI`、`cozeAPI` |
| Vision | `faceLipDetector`、`opencvFaceDetector` |

相关配置文件位于 [`configs/`](./configs/) 目录，默认启用项可在 [`configs/config.yaml`](./configs/config.yaml) 中调整。

## 架构概览

![Meta-Live2D Architecture](./assets/arch.png)

整体调用链可以概括为：

1. 用户通过 Next.js 前端进入 Sentio 页面，与 Live2D 角色进行文本或语音交互。
2. 前端将请求发送到 FastAPI 服务，后端通过 `/adh` 前缀下的 API 与 WebSocket 路由处理业务。
3. 后端根据 `configs/config.yaml` 加载引擎池与 Agent 池，选择对应的 ASR、TTS、Vision 与 Agent 实现。
4. Agent 可以继续转发到 Dify、FastGPT、Coze 或 OpenAI Compatible 服务，形成完整对话链路。

## 快速开始

### 方式一：Docker 快速体验

该方式直接使用预构建镜像，适合快速拉起完整体验环境。

```bash
git clone https://github.com/skygazer42/meta-live2d.git
cd meta-live2d
docker compose -f docker-compose-quickStart.yaml up -d
```

启动后访问：

- `http://localhost:8880`

### 方式二：本地源码开发

适合调试后端、前端页面和各类自定义引擎。

#### 1. 启动后端

```bash
git clone https://github.com/skygazer42/meta-live2d.git
cd meta-live2d
pip install -r requirements.txt
sudo apt install ffmpeg
python main.py
```

默认后端地址：

- `http://127.0.0.1:8880`

#### 2. 启动前端

```bash
cd web
npm install -g pnpm
pnpm install
pnpm dev
```

默认前端地址：

- `http://127.0.0.1:3000`

如果需要生产模式，可执行：

```bash
cd web
pnpm build
pnpm start
```

## 配置说明

### 后端配置

- 全局配置文件：[`configs/config.yaml`](./configs/config.yaml)
- Agent 配置目录：[`configs/agents/`](./configs/agents/)
- 引擎配置目录：[`configs/engines/`](./configs/engines/)
- 模板文件：[`configs/config_template.yaml`](./configs/config_template.yaml)

默认配置中：

- 后端服务监听 `0.0.0.0:8880`
- API 前缀为 `/adh`
- Agent 默认值为 `repeaterAgent.yaml`

### 前端配置

前端运行参数位于 [`web/.env`](./web/.env)：

```env
NEXT_PUBLIC_SERVER_IP="127.0.0.1"
NEXT_PUBLIC_SERVER_PROTOCOL="http"
NEXT_PUBLIC_SERVER_PORT="8880"
NEXT_PUBLIC_SERVER_VERSION="v0"
NEXT_PUBLIC_SERVER_MODE="prod"
```

如果修改服务端口，需要同步更新 Docker 端口映射以及 `web/.env` 中的后端地址。

## 自定义 Live2D 角色

前端支持在浏览器中临时注册自定义角色，入口位于 `Sentio -> 模型/画廊`。如果希望把角色做成项目内置资源，建议放到以下目录：

```text
web/public/sentio/characters/custom/<ModelName>/
```

常见资源命名约定：

- 压缩包：`<ModelName>.zip`
- 解压目录：`<ModelName>/`
- 预览图：`<ModelName>.png`
- 模型入口：`<ModelName>.model3.json`

如果要让角色出现在默认列表中，还需要同步修改 [`web/lib/constants.ts`](./web/lib/constants.ts) 中对应的角色数组。更完整的替换流程可参考 [`docs/developer_instrction.md`](./docs/developer_instrction.md)。

## 项目结构

```text
.
├── main.py                         # 后端启动入口
├── digitalHuman/                   # FastAPI 服务、引擎池、Agent 池与核心逻辑
├── web/                            # Next.js 前端与 Live2D 页面
├── configs/                        # 全局配置、Agent 配置、引擎配置
├── docker/                         # Dockerfile、Nginx 与相关资源
├── docs/                           # 部署、开发、协议、Q&A 等文档
├── assets/                         # 架构图、截图与说明图片
└── test/                           # API / WebSocket / 回归测试脚本
```

## 测试

后端测试与调试脚本位于 [`test/`](./test/)，前端回归、角色/渲染器与骨骼驱动单元测试位于 [`web/tests/`](./web/tests/)。

常用命令：

```bash
# 后端测试
pytest

# 前端单元测试、类型和代码规范检查
cd web
node --test tests/*.test.mjs
npx tsc --noEmit
npm run lint

# 对照基线，验证流式历史记录和角色逐帧更新
node scripts/benchmark-stream.mjs 253ae59 --voice
node scripts/benchmark-stream.mjs a852833
node scripts/benchmark-rig.mjs a852833
```

更多测试说明见 [`test/README.md`](./test/README.md)。[性能报告](./docs/performance.md) 记录了浏览器复测步骤、数据范围和已知限制。

## 文档索引

- [部署文档](./docs/deploy_instrction.md)
- [开发文档](./docs/developer_instrction.md)
- [挂件嵌入示例](./web/examples/README.md)
- [流式协议说明](./docs/streaming_protocol.md)
- [免按键对话、视觉检测与性能复测](./docs/vision-speech.md)
- [常见问题 Q&A](./docs/Q&A.md)

## Roadmap

- [ ] RTC 音视频流支持
- [x] 跨模态交互（麦克风 / 摄像头）
- [x] 原创 Live2D 角色（MochiStar-42）与五态动作/耳动驱动
- [x] 可嵌入项目助手挂件（iframe / script）
- [ ] 基于情感的更丰富表情与动作扩展

## 致谢

- [Dify](https://github.com/langgenius/dify)
- [Live2D Cubism SDK](https://github.com/Live2D)
- [FunASR](https://github.com/modelscope/FunASR)

## License

本项目基于 [Apache-2.0 License](./LICENSE) 开源。
