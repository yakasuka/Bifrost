# BIFROST

> 北欧神话里连接九界的彩虹桥。这里是 **Yggdrasil / Ratatoskr / Bifröst** 系列工具中的桌面网关。

把 [Zashboard](https://github.com/Zephyruso/zashboard) 装进一个**手机屏幕比例**的桌面窗口里，并让它既能连别人、也能自己当面板、还能自己跑内核。

| 系列 | 角色 |
| --- | --- |
| **Yggdrasil** | 订阅中枢，聚合/分发订阅 |
| **Ratatoskr** | 我优化编写的 mihomo 核心配置 |
| **BIFROST** | 桌面网关：内置 WebUI、连接外部面板、可选托管内核 |

## 三种连接方式

| 模式 | 面板来自 | API 来自 | 适用场景 |
| --- | --- | --- | --- |
| **自身面板**（默认，一等公民） | BIFROST 内置 Zashboard | 任意 `external-controller`：OpenClash、Clash Verge、独立 mihomo… | 本地有一个已在跑的内核，只想用统一窗口管理 |
| **内置内核** | BIFROST 内置 Zashboard | BIFROST 启动的 mihomo + Ratatoskr 配置 | 不装其他客户端，直接当 Clash 客户端用 |
| **外部面板** | 路由器 / 其他软件已有的 WebUI | 由那个 WebUI 自己负责 | 只想把 OpenClash 的面板塞进小窗口 |

> 设计重点：**主要依托自己的 WebUI 面板**。BIFROST 在本机 `127.0.0.1` 起一个面板服务器托管 Zashboard，并把所有 Clash API 请求（含 `/traffic`、`/logs` 的 WebSocket）反向代理到控制器。Zashboard 会「自动发现同源后端」，因此开箱即连，无需在面板里再填地址。

## 快速开始

```bash
npm install                 # 安装 electron / electron-builder
npm run fetch:dashboard     # 下载 Zashboard dist（第三方资源，不入库）
npm run fetch:core          # 准备 mihomo 内核（第三方二进制，不入库）
npm start                   # 启动手机比例窗口（默认 424 × 916）
npm run dev                 # 开发模式：改 src/renderer 自动刷新、改 src/main 自动重启
npm run dist                # 打出安装包到 dist-out/（可加 -- --dir 只出免安装目录）
npm run selftest            # 纯 Node 验证：面板托管 / API 代理 / WebSocket 隧道 / 内核启停
npm run e2e                 # 启动真实窗口并通过调试协议驱动 UI，验证完整连接链路
npm run shot                # 抓取首页（浅/深）/ 设置页 / 面板 / 设置抽屉五张真实窗口截图
npm run icon                # 从彩虹小羊源图派生全套应用/托盘图标 + 预览拼图
npm run check:publish       # 推送前自检：私网地址 / 本机路径 / 凭据 / 大文件
```

> `npm start` 走 `scripts/start.mjs`：某些 IDE/CLI 终端（含 WorkBuddy）会注入 `ELECTRON_RUN_AS_NODE=1` 和 `NODE_OPTIONS` shim，直接 `electron .` 会让 electron 退化成普通 Node 并报 `app.isPackaged` 未定义。启动脚本会先剥离这些变量再拉起真正的 Electron。
>
> `npm run dev` 走 `scripts/dev.mjs` + `src/main/dev-watcher.js`：设置 `BIFROST_DEV=1` 后主进程轮询 `src/renderer`，改动即 `webContents.reload()`；launcher 轮询 `src/main`，改动即重启应用。两者都使用 `dist-out/dev-user-data` 独立用户目录，避免被桌面实例的缓存 / DevTools 锁干扰。热重载日志写入 `dist-out/dev.log`。`npm run e2e` / `npm run shot` 同样使用隔离的测试用户目录。
>
> `npm run dist` 走 `scripts/build.mjs`：用干净环境启动 electron-builder，并在系统临时目录完成打包后把安装器复制回 `dist-out/`，规避工作区文件监视器对刚解压文件的 `EPERM / EBUSY` 锁。

窗口尺寸拖拽调整后自动记住，最小尺寸钳制为 `420×700`（启动时把偏小的历史偏好拉回），避免标题栏品牌与窗口按钮挤压。已移除「手机 / 平板 / 桌面」这类预设尺寸入口——成熟软件让用户自己拖窗口，而不是选设备档位。

## 界面

- **参考 macOS Surge 的克制工具风**：中性石墨配色、细线分隔、紧凑排版、单一蓝色主操作。默认**深色**，浅色主题同样完整；设置里可固定浅色 / 深色 / 跟随系统。切换主题时从按钮位置展开圆形揭示（View Transition，减少动态效果时直接切换）。
- **BIFRÖST 标志性元素保留但更克制**：标题栏品牌是缓慢旋转的彩虹细环，顶边一条低透明度流动彩线，状态卡底部几条流动的彩虹桥弧线，版本标签里是迷你同款环，加载时是同款环加速旋转。弧线用 `stroke-dashoffset`、圆环用 `transform` 旋转，都是合成层动画；`prefers-reduced-motion` 下全部关闭。
- **玻璃卡片质感**：状态卡、连接方式列表、表单卡、设置分组用半透明渐变 + 发丝边框 + 内高光 + 柔和投影；指针高光**进入时绘制一次**，不随 pointermove 逐帧重算，也不叠加 `backdrop-filter`，避免Electron 下的重绘闪烁。
- **统一线性图标**：`src/renderer/icons.js` 集中管理 24px `currentColor` 线性图标（面板 / 内核 / 外链 / 仪表 / 密钥 / 托盘 / 日志等），圆头描边、无彩色填充、无 emoji。主题按钮的日月交叉旋转淡入沿用同一线宽；置顶用线性图钉图标。
- **环境动效**：`src/renderer/motion.css` 独立承载视图淡入、区块错峰浮现、彩线流动、弧线跑光、状态呼吸、按钮箭头轻推；全部是持续动画，不受 hover 触发。按钮/卡片 hover 与按下**只改变颜色和阴影，不缩放、不位移、不重放动画**，从根上消除「悬停像重新加载」的问题。
- 工作区**没有地址栏、没有底部工具栏**：返回 / 刷新 / 设置都收进顶部标题栏，Zashboard 独占其余空间；它自己的移动端底部导航仍保留，用于在面板内切页。
- **地址显示修正**：旧版工作区显示的是 BIFROST 自身面板的 `127.0.0.1` 地址，而不是用户填写的控制器。现在界面上不再展示本地面板地址，设置抽屉的「当前目标」显示**真实控制器 / 外部面板 URL**；内置内核模式显示 `127.0.0.1` 是因为目标确实是本机内核。空地址输入不会覆盖已保存的控制器。

## 系统托盘

- 图标与应用一致，使用 Yggdrasil 的**彩虹小羊**：连接时彩色，未连接时灰化；tooltip 显示连接类型与真实控制器地址。
- 右键菜单：显示 / 隐藏窗口、建立连接 / 断开连接、重新载入面板、关闭窗口时最小化到托盘、开机自动启动（仅安装版可用）、**退出 BIFROST**。
- 左键单击切换窗口显示 / 隐藏。关闭窗口默认是**隐藏到托盘**，面板服务器与 mihomo 内核继续在后台运行；只有托盘菜单的「退出」会真正结束进程并清理内核。在设置里关掉「关闭时最小化到托盘」即可恢复「关闭即退出」。
- 首次隐藏时 Windows 会弹一次气泡提示。托盘菜单里的连接 / 断开 / 重载会驱动界面执行同样的动作，窗口与托盘状态始终同步。

### 图标

源图 `resources/icons/bifrost-source.png`（来自 Yggdrasil 的 `assets/favicon.png`，512×512 RGBA）。`npm run icon` 用纯 Node 完成 PNG 解码 → 面积平均缩放 → PNG / ICO 编码，生成：

- `bifrost.png`（512，mac / linux / 预览）、`bifrost.ico`（16 / 24 / 32 / 48 / 64 / 128 / 256 七档，Windows exe 与窗口）
- `tray.png` + `tray@2x.png`（连接态 16 / 32）、`tray-idle.png` + `tray-idle@2x.png`（未连接灰态）
- `dist-out/icon-preview.png`：浅色 / 深色任务栏下的对照预览

换图标只需替换源图再跑一次 `npm run icon`。

Windows 任务栏图标取自**进程可执行文件**，而不是 `BrowserWindow` 图标，因此两种运行方式分别处理：

- **开发模式**（`npm run dev`）：`scripts/make-dev-exe.mjs` 复制 `electron.exe` 为 `node_modules/electron/dist/bifrost-dev.exe`，用 `rcedit` 把图标写成 `bifrost.ico` 并写入版本信息；dev launcher 改为启动这个副本。副本必须与 `electron.exe` 同目录（依赖旁边的 `icudtl.dat` / `*.pak`），仅在源 exe、图标或版本变化时重建一次。重命名 exe 会让 Electron 误判为 packaged，因此 `paths.js` 用 `BIFROST_DEV=1` 显式判定开发模式。
- **打包版**：`build.win.icon` 指向 `bifrost.ico`，`electron-builder` 直接写入 `BIFROST.exe`。
- 主进程还设置 `app.setAppUserModelId('com.bifrost.desktop')`，让 Windows 正确分组任务栏按钮。若任务栏仍显示旧图标，是 Windows 图标缓存：取消固定后重新固定，或重启资源管理器即可。

### 资源

开箱已内置（不入库，见 `.gitignore`）：

- `resources/dashboard/` — zashboard `v3.30.0` 官方 `dist.zip`
- `resources/core/mihomo.exe` — mihomo Meta `v1.19.29` (windows amd64)

重新安装 / 升级：

```bash
npm run fetch:dashboard           # 拉官方最新 zashboard dist
npm run fetch:core                # 拉当前平台最新 mihomo
npm run fetch:core -- --force     # 强制覆盖
```

也可以手动把面板 `dist` 内容放进 `resources/dashboard/`、把内核二进制放进 `resources/core/`。缺失时应用仍可运行，并会显示引导页或允许使用外部面板。

## 用自己的 Ratatoskr 配置

「内置内核」模式 → `选择 Ratatoskr / mihomo 配置文件`。BIFROST **不会改动原文件**：它会在**同目录**生成 `bifrost-runtime.yaml`，注入一个随本机空闲端口分配的私有 `external-controller` 和随机 `secret`。之所以放在同目录，是为了让配置里 `./providers/...` 这类相对路径继续有效。

不选择时使用 `resources/config/bifrost-default.yaml`（最小可用模板）；该模板会先复制到用户数据目录的 `core-home/` 再运行，避免安装目录只读时写入失败。

## 目录

```
src/main/        main.js（窗口/IPC）、panel-server.js（面板托管 + API 反向代理 + WS 隧道）
                 core-manager.js（mihomo sidecar）、tray.js（系统托盘与菜单）、store.js（加密配置）
                 paths.js、preload.js
src/renderer/    index.html / styles.css（token + 组件）/ motion.css（动效）/ icons.js（图标）/ app.js / theme-transition.js
resources/       dashboard（Zashboard）、core（mihomo）、config（默认配置）、icons（彩虹小羊源图 + 派生图标）
scripts/         start / dev / dev-watcher 配套 / make-dev-exe（带图标 dev exe）/
                 build / fetch-dashboard / fetch-core / unzip / make-icon /
                 selftest / e2e / screenshot / check-publish
                 全部只用 Node 内置模块，不引入额外依赖
```

## 安全约定

- 渲染层 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；preload 只暴露白名单 IPC。
- 面板与控制器之间只允许 `http/https`；webview 独立 partition，拒绝所有权限申请。
- `secret` 用系统密钥链（`safeStorage`，Windows 为 DPAPI）加密落在用户数据目录；渲染层只拿到「是否已保存」，密钥由主进程在代理请求时注入 `Authorization: Bearer`，**不进入页面**。
- 面板服务器只监听 `127.0.0.1`，端口每次随机分配；静态资源做了目录穿越防护。
- 退出时自动关闭面板服务器、终止内核进程树并移除托盘图标；托盘「退出」与窗口关闭走同一条清理链路。

## 备注

- 基于原有 `Bifrost-Desktop-Starter`（Electron 35 + 原生 HTML/CSS/JS）继续开发；界面改为参考 macOS Surge 的克制工具风（中性石墨配色 / 细线分隔 / 线性图标 / 玻璃卡片），保留 BIFRÖST 自己的彩虹圆环、顶部彩线与彩虹桥弧线作为点睛。
- 外部面板常见路径：OpenClash `/ui/zashboard/`、`/ui/metacubexd/`；若该面板需要鉴权，可在设置里填密钥，请求头会自动注入。
- 打包时 `electron-builder` 会把 `dashboard / core / config / icons` 作为 `extraResources` 一起带进安装包，托盘图标在安装版同样可用。

## 当前验证状态

在本机（Windows / Electron 35.7.5 / Node 22）实测：`npm run selftest` **21/21 通过**，`npm run e2e` **35/35 通过**，`npm run check:publish` **6/6 通过** —— 包含真实窗口启动、浅/深主题令牌与切换、日月图标语义、线性图钉置顶、工作区统一线稿图标、预设尺寸入口移除、彩虹品牌环 / 顶部彩线 / 版本迷你环 / 加载环 / 流动弧线齐备且持续旋转、玻璃卡片质感、状态卡布局不重叠、按钮悬停尺寸恒定、地址栏/底栏移除、自定义控制器地址正确回显、内置内核启动、面板同源 API 代理返回 200，图标源图 / 多尺寸 ICO / 托盘双态、系统托盘已启用且连接状态随会话更新。`npm run shot` 输出五张真实窗口截图到 `dist-out/preview-*.png`（含深浅两版首页），`npm run icon` 输出 `dist-out/icon-preview.png`。

面板与内核二进制属于第三方资源，未纳入版本控制；换机器后执行两条 `fetch:` 命令即可补齐。

## 仓库内容与隐私

仓库按**公开仓库**标准维护，只提交可重建的源码与小资源：

| 入库 | 不入库（见 `.gitignore`） |
| --- | --- |
| `src/`、`scripts/`、`package.json`、`README.md`、`.gitignore`、`.gitattributes` | `node_modules/`、`dist-out/`、`release/`（安装包、预览截图、打包暂存目录） |
| `resources/icons/`（图标源图与派生 PNG/ICO）、`resources/config/bifrost-default.yaml`（最小模板） | `resources/dashboard/*`（Zashboard dist）、`resources/core/*`（mihomo 内核） |
| `resources/{core,dashboard}/.gitkeep`（占位） | `settings.json`、`*-runtime.yaml`、`*.db`、`core-home/`、`*.log` |
| 测试与构建脚本（只用 Node 内置模块） | `.env*`、`*.pem/key/p12/pfx`、`preview-*.png`、`ring-frame-*.png` |
|  | `.workbuddy/`（本机工作日志，含本机路径与偏好）、编辑器/系统缓存 |

- **本机数据不会入库**：控制器地址、访问密钥、窗口偏好都存放在用户数据目录（`app.getPath('userData')`），密钥由 `safeStorage` 加密；仓库里的示例地址只用 `127.0.0.1` 和 RFC 5737 文档保留地址 `192.0.2.10`。
- **第三方资源不入库**：Zashboard 与 mihomo 有各自的许可证，合计约 60MB，用 `npm run fetch:dashboard` / `npm run fetch:core` 在本地补齐，使用时请遵守上游许可证。
- **推送前自检**：`npm run check:publish` 扫描 `git ls-files`，检查私网地址、本机绝对路径、硬编码凭据、被误跟踪的依赖/产物/用户数据，以及超过 5MB 的大文件；加 `-- --list` 可打印完整发布清单。
