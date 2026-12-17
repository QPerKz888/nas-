# 安仓 · 家用电脑与 NAS 的备份同步器

面向家用电脑与 NAS 的桌面备份工具。连接 NAS 后，勾选本机磁盘或文件夹作为同步源，在内置文件管理器中选择 NAS 目标目录，按三种删除策略把文件稳稳地同步过去。

- Electron + React 19 + TypeScript
- 支持 WebDAV、SFTP 与已挂载的本机目录（可用于离线试用）
- 三种策略：仅同步 / 删除跟随 / 稳态跟随删除（默认 7 天观察期）
- 删除 NAS 文件必须逐项确认，日志不出现明文密码
- 附带模拟 NAS 的浏览器 UI 预览，可直接验收界面

![连接界面](docs/connect.png)

## 快速开始

环境要求：Node.js 20 及以上（开发时使用 Node 22 验证），Windows / macOS / Linux 均可。

```bash
npm install
npm run dev
```

`npm run dev` 会同时启动 Vite 渲染进程与 Electron 主进程。

打包构建并启动生产版本：

```bash
npm run build
npm start
```

> 如果 npm 下载 Electron 二进制很慢，可在安装前使用镜像：
>
> ```bash
> ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
> ```

只想先看界面，可以直接运行浏览器预览（见下文「浏览器 UI 预览」），无需 Electron 二进制。

## Windows 免安装版

Windows x64 免安装程序位于交付包的 `windows/` 目录，解压后直接双击 `windows/ancang.exe` 运行（约 330 MB，含 Electron 运行时）。

- 不要只移动或复制 exe，程序依赖同目录的 dll、`locales/` 与 `resources/app`。
- 未签署代码签名证书，首次运行若出现 SmartScreen 提示，选择「更多信息 → 仍要运行」。
- 配置、日志与演示数据写入 `%APPDATA%\ancang`，卸载时删除该目录即可清理。
- 该目录内附带 `使用说明.txt`。

组装方式：以 `npm run build` 的 `out/` 产物 + 官方 Electron 39.8.10 win32-x64 运行时为基础，把应用放入 `resources/app`（`out/`、精简后的生产依赖 `ssh2`、`package.json`），重命名并替换 `ancang.exe` 的图标与版本信息。更新代码后需要按同样结构重新组装。

## 使用方式

### 1. 连接 NAS

启动后进入连接页，填写 NAS 根目录地址、用户名和密码：

| 协议 | 地址示例 | 说明 |
| --- | --- | --- |
| WebDAV | `https://nas.local:5006/home` | 推荐。地址末尾可带共享目录；HTTP 也可用 |
| SFTP | `192.168.1.20:22/volume1` | 可写成 `sftp://192.168.1.20/volume1`，默认端口 22 |
| 本机目录 | `/Volumes/nas` 或 `D:\NAS` | 已挂载的网络盘，或用于离线试用 |

- 群晖：控制面板 → 文件服务 → WebDAV → 启用 HTTP/HTTPS 端口（常见 5005 / 5006）。
- 威联通：控制台 → 网络和文件服务 → WebDAV。
- SMB 未直接内置。若 NAS 只开放 SMB，请先在 NAS 上启用 WebDAV，或把共享盘挂载成本机目录后选择「本机目录」。
- 连接页提供「使用演示数据进入」，会准备一套可真实同步的示例文件与任务。

### 2. 新建同步任务

- 勾选整块磁盘，或用「添加文件夹」精确选择目录；支持一个任务多个同步源。
- 每个源会写入 NAS 目标目录下的同名子文件夹，配置时会显示「源 → 目标」映射预览。
- 目标目录通过内置 NAS 文件管理器选择，支持新建文件夹、面包屑跳转。
- 冲突策略：本机覆盖 NAS，或跳过冲突并在日志中记录。
- 可选「复制后校验内容哈希」：默认只校验文件大小，开启后会下载远端内容比对 SHA-256（256 MB 以上文件自动跳过并记录）。

### 3. 运行与删除确认

点击「立即同步」后先扫描变化并生成计划：

- 无删除：直接进入执行面板。
- 有删除：先弹出删除清单，列出每个文件的路径、大小和原因（本机已删除 / 观察期已满），勾选确认后才会执行。后端同样强制校验该确认参数。
- 执行过程中可查看进度、当前文件、速度、最近处理记录，并支持中断；已完成的文件会保留。

### 4. 日志

「运行日志」记录每次连接、复制、冲突与删除，支持按任务、级别、关键词筛选。Electron 版日志写入应用数据目录下的 `logs/sync.jsonl`，可直接打开日志目录。日志在写入前会过滤密码、Basic 认证头和 URL 中的凭据。

## 三种同步策略

| 策略 | 行为 | 适用场景 |
| --- | --- | --- |
| 仅同步 | 复制新增与修改的文件；本机删除文件时，NAS 上的副本保留，不执行删除 | 只想把电脑文件备份到 NAS，NAS 上的历史文件不能被误删 |
| 删除跟随 | 本机删除后，计划在下一次同步删除 NAS 对应文件；执行前必须确认 | 本机与 NAS 保持严格一致，删除需要立即生效 |
| 稳态跟随删除 | 本机删除后进入观察期（默认 7 天，可设 1–90 天）；期间恢复文件会取消删除；观察期满后的同步才计划删除，并再次要求确认 | 防止误删：给照片、文档留出恢复时间 |

实现要点：

- 每个任务维护一份同步基线（本机与 NAS 的大小、修改时间）和观察列表，保存在应用数据目录，重启后仍有效。
- 「稳态跟随删除」的计时从检测到本机文件消失的那次同步开始；观察期内文件恢复会自动取消记录。
- 「仅同步」在本机删除后只清除同步记录，NAS 上的文件继续保留。
- 修改任务的同步源或目标目录会重置该任务的同步基线（避免把旧目录的基线错误套用到新目录），但不会自动删除 NAS 文件。
- 同步只复制文件，不专门同步空文件夹；文件所需的父目录会自动创建，删除后会清理目标目录内的空目录。
- 同一时刻只允许一个同步任务运行；冲突检测、失败重试（1 次）与失败原因都会写入日志。

## 安全与隐私

- 密码只保存在主进程内存，不写入配置文件、不进入日志；应用重启后需要重新输入。
- 日志写入前统一脱敏（password 参数、Authorization 头、URL 内嵌凭据）。
- 删除类操作（NAS 文件删除、任务删除、断开连接）都有明确确认；NAS 文件删除还要求勾选核对清单。
- 删除任务只删除配置与基线，不会删除 NAS 文件。
- 跳过符号链接、`.DS_Store`、`Thumbs.db`、`desktop.ini`、`~$` 临时文件与上传临时文件。
- SFTP 当前使用密码认证，未实现主机指纹校验；生产环境建议使用 WebDAV over HTTPS，或把 NAS 限制在可信局域网内。

## 浏览器 UI 预览

浏览器预览复用同一套 React 界面，在没有 Electron 预加载接口时自动切换到内存中的模拟 NAS。

```bash
npm run preview:build
npm run preview:serve
# 打开 http://localhost:4173
```

开发模式（热更新）：

```bash
npm run preview:web
# 打开 http://localhost:5199
```

预览内的数据都在内存中，刷新页面会重置；它不连接真实 NAS，但可以完整体验：连接、概览、新建任务、磁盘勾选、NAS 目录选择、三种策略配置、删除确认、执行进度、完成结果与日志筛选。

预览种子数据包含：

- 3 个示例任务（稳态跟随删除 / 仅同步 / 删除跟随）
- 观察期已满与仍在观察中的删除记录
- 照片、文档、工作资料的模拟 NAS 目录
- 近 14 天的同步活动记录与日志

![概览](docs/overview.png)

![删除确认](docs/delete-confirm.png)

![任务列表](docs/tasks.png)

![执行结果](docs/run-result.png)

## 自测与校验

```bash
npm run typecheck   # 主进程 / 预加载 / 渲染层类型检查
npm run selftest    # 在临时目录中模拟 NAS，验证同步引擎
npm run build       # 构建 Electron 主进程、预加载与渲染层
```

`npm run selftest` 覆盖：

- 仅同步：新增/修改会复制，本机删除不删除 NAS
- 删除跟随：计划删除，未确认不执行
- 稳态跟随删除：观察期内保留，超期才计划删除
- 观察期内恢复文件取消删除
- 冲突跳过与本地覆盖
- SHA-256 校验与 NAS 文件缺失修复

## 目录结构

```
src/
  main/                 Electron 主进程
    nas/                WebDAV / SFTP / 本机目录适配器
    sync/               同步计划（planner）与执行器（executor）
    store.ts            任务、基线、运行记录、日志持久化
    disks.ts            本机磁盘与目录扫描
    demo.ts             演示 NAS 与示例任务
    index.ts            窗口、IPC、运行管理
  preload/              contextBridge 暴露的类型化接口
  renderer/             React 界面（同一套代码也用于浏览器预览）
    src/components/     侧栏、任务编辑器、NAS 浏览器、运行面板、删除确认等
    src/pages/          连接、概览、任务、NAS 文件、日志、设置
    src/mock/           浏览器预览使用的内存 NAS
  shared/types.ts       主进程与渲染层共享的数据契约
scripts/
  engine-selftest.ts    同步引擎自测脚本
preview/                浏览器预览的构建产物
release/                Windows 免安装包（ancang-1.0.0-win-x64-portable.zip）
docs/                   README 截图
```

数据位置（Electron）：

- 配置与同步基线：`app.getPath('userData')/ancang.json`
- 日志：`app.getPath('userData')/logs/sync.jsonl`
- 演示 NAS：`app.getPath('userData')/demo-nas`
- 演示同步源：`app.getPath('userData')/demo-sources`

## 已知限制

- 不直接支持 SMB；请使用 WebDAV、SFTP，或将共享盘挂载为本地目录。
- WebDAV 使用 Node 内置 fetch，默认校验证书；自签名 HTTPS 证书需要更换为受信任证书或使用 HTTP/局域网。
- 待删除观察记录按任务保存；修改任务的同步源或目标目录会重置该任务的基线与观察记录。
- 未实现定时调度、双向同步与断点续传；大文件按单文件复制，超时/中断后下次从头复制。
- 内容哈希校验需要把远端文件读回本地，仅建议在需要严格校验时开启。
- Windows 包在 Linux 环境交叉组装并通过结构校验，但未在真实 Windows 机器上运行验证；包未签名，Windows 版本下的磁盘扫描、路径处理与 NAS 连接需要实机复核。

## 设计与实现说明

界面按照 [unslop](https://github.com/heydamir/unslop)（Damir Sokolovsky，CC BY 4.0）的设计方法实现：从产品本身确定方向（温暖的石墨底色、琥珀色唯一强调色、NAS 设备与同步轨道作为产品特有的视觉时刻），控制面板保持安静，统一 4px 间距、细发丝边框、三档文本层级与状态灯细节；不使用紫色渐变、发光、渐变文字或 emoji 图标。

动效参考 GreenSock 官方 [gsap-skills](https://github.com/greensock/gsap-skills)（MIT）：React 中使用 `useGSAP` 与 scope、用 timeline 编排入场、用 `matchMedia` 尊重 `prefers-reduced-motion`，只对颜色、透明度与 transform 做过渡，不对布局属性做动画。

## 许可

MIT。unslop 为 CC BY 4.0，GSAP 及 gsap-skills 为各自许可；本项目仅参考其公开方法与示例。
