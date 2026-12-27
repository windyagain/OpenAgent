# OpenAgent 桌面版

macOS 桌面应用，Electron 45 + React 19 + TypeScript + Vite。它把 `resources/course-core` 的 Python 助手移植成 TypeScript 内核，内置一个真实的多标签浏览器。新标签页还可以打开与课程同源的 Python 助手，以及 17 集交互实验室。两套助手分别保存会话。逐集对照与缺口见 [docs/COURSE_MAPPING.md](docs/COURSE_MAPPING.md)。

## 动画图解 AI Agent · 第二集
- [记忆管理](src/main/memory.ts) · 用户偏好提取、校验、向量检索与更新
- [上下文与 Agent Loop](src/main/agent.ts) · 近期问答、候选记忆和工具调用
- [SQLite 存储](src/main/db.ts) · 会话和长期记忆分开保存

课程中用来解释大规模近似检索的 IVF 属于拓展内容。本项目按用户过滤后计算余弦相似度，最多选取 24 条候选。首次检索缺失向量时补算。

## 启动

```bash
npm install
# 首次启动后在设置中填写自己的百炼 API Key，或预先配置 DASHSCOPE_API_KEY 环境变量
npm start                          # 构建后启动
npm run dev                        # Vite 热更新渲染进程，主进程改动需重启
```

默认模型是百炼 Qwen Plus，向量模型是 text-embedding-v4，调用会产生费用。`OPENAGENT_MODEL` 可换模型，`OPENAGENT_API_BASE` 可换成兼容 OpenAI 的接口地址。

数据默认保存在 `~/Library/Application Support/OpenAgent`。设置 `OPENAGENT_DATA_DIR` 可改到其他目录，Cookie、缓存、对话库、浏览历史和会话文件都会跟着走。

## 打包

```bash
npm run pack   # 快速生成 release/mac-arm64/OpenAgent.app（未签名，不发布）
npm run dist   # 生成 dmg
```

包内只有 `dist/`、内置技能、课程 Python 核心、课程实验室和课程 MCP 服务，没有数据库、日志、浏览器状态或密钥。

## 测试

```bash
npm test             # 类型检查 + 单元测试 + 端到端测试
npm run test:unit    # vitest，纯逻辑，内存数据库，不联网
npm run test:e2e     # 构建后用 Playwright 驱动 Electron
```

端到端测试每个用例都会新建临时数据目录，结束后删除。测试启动环境会移除 `DASHSCOPE_*`、`LANGFUSE_*` 变量。模型请求发往本机的模拟百炼服务，网页来自本机测试站点，只有该站点的端口通过 `OPENAGENT_ALLOW_HOSTS` 白名单放行，而且只在未打包的测试模式下生效。覆盖的场景：

| 文件 | 场景 |
|---|---|
| `browser.spec.ts` | 数据目录隔离；地址栏、前进后退、新建、切换、关闭标签；历史搜索与删除；重启后恢复标签和侧栏、浏览器的收起状态 |
| `security.spec.ts` | 网页拿不到应用接口与 Node；定位、通知权限被拒；本机端口与局域网被阻止；弹窗改为标签页；file: 被阻止；应用界面不能被导航 |
| `agent.spec.ts` | 工具循环与错误回填、流程面板；记忆写入、召回、增改删、换身份、关闭记忆；花店报价、丢回执、查单、同编号重试；文件上传、写文件、下载 |
| `control.spec.ts` | Agent 在独立标签页填表与点击并截图；受控时阻止 POST；暂停后旧编号失效；接管；停止；读取当前页需逐轮授权 |
| `current-tab.spec.ts` | 授权后在原标签操作当前页；切换纯浏览视图（合作者编写） |

## 结构

```
src/main/            主进程：Agent 内核、工具、记忆、技能、花店、IPC
src/main/browser/    WebContentsView 标签管理、会话加固、Agent 浏览器桥、浏览历史
src/preload/         只向应用界面暴露白名单 IPC；网页标签不加载 preload
src/renderer/        React 界面，样式沿用 OpenAgent 网页版
resources/skills/    内置技能（复制自课程工程）
tests/unit, tests/e2e
```

## 浏览器与隔离

- 每个标签是一个沙箱化的 WebContentsView，开启 contextIsolation，没有 Node 和 preload。用户标签使用 `persist:openagent-web` 分区，所以登录状态会保留。
- 摄像头、麦克风、定位、通知、屏幕共享、USB/HID/串口一律拒绝，被拒时显示提示。导航只允许 http(s)，弹窗改为新标签。默认阻止本机与局域网地址，可在设置中为用户标签放开。
- Agent 使用 `browser` 工具时，会在本轮专用的 Agent 标签页里操作。这个标签用内存会话，看不到你的 Cookie，也不写入历史。受控期间只允许 GET/HEAD，只能打开公开 HTTPS 地址，下载会被阻止。
- 浏览器上方的控制条有暂停、继续、接管和停止。暂停时页面交还给你，继续后 Agent 必须重新观察页面才能点击或输入。接管后 Agent 收到「用户已接管」，不再操作页面。
- 只有在本轮打开「附带当前页」时，`read_current_page` 才可用，授权只对这一轮有效。「操作此页」允许 Agent 在你当前的标签上操作（合作者集成）。

## 已知限制

- 主窗口历史最多 8 轮，另有 6000 个估算 Token 的预算。向量召回是线性扫描。
- `run_skill` 需要本机 Docker。已实测 table-export 容器导出；Langfuse 外部上报尚未实测。
- 花店是模拟商店，不会真实下单。
- 工作区打包默认未做 Developer ID 签名或公证。本机安装副本做了 ad-hoc 签名。

## 本机安装与验收

从 Finder 打开用户应用程序目录里的 OpenAgent.app。本机配置允许主进程读取现有 ~/.zshrc 中 DASHSCOPE_API_KEY 的字面赋值；只在本进程内用于模型请求。关闭 settings.json 的 useLoginShellCredential 即可取消这一设置。菜单「课程」和新标签页都提供 Python 助手与离线实验室入口。

完整结果见 [交付验收](docs/ACCEPTANCE.md)。

## 长任务

主助手每次运行最多执行 100 轮规划、200 次工具调用，连续 3 次工具失败或没有新结果时收尾。每条新消息重新计算额度。记忆处理、独立审阅和最后的进度总结可能额外调用模型。任务上下文按 UTF-8 字节数估算，在 32000 Token 预算的 75% 触发压缩，保留原目标和最近一批工具调用。

每个身份的每个会话保留一个断点。停止、执行预算用完或网络中断后，在原会话点「从断点继续」。重启后从最近对话选回原会话。断点保存原任务与最近的工具结果摘录，浏览器操作授权需要重新授予。新任务会替换同会话的旧断点。需要保留旧任务时请用新对话。
