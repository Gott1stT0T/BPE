# BPE — Better Phigros Editor

> 像做动效一样做谱面：BAE 式多面板工作区 × RPE 风格谱面与判定线动画引擎。

BPE 是一个本地运行的 Phigros 谱面 / 判定线动画编辑器。它从 [BetterEffects](https://github.com/FELIXDAD/BetterEffects)（BAE）借鉴了整体工作区和操作方式，并参考 [RPE Next](https://github.com/kclg-YSJ/rpe-next) 的谱面格式、事件模型与运行时语义，用原生 ES Modules、Canvas 2D 和 Web Audio 从零实现。

项目不依赖任何服务端数据库或在线服务；谱面、音频、曲绘和版本保存在浏览器的 IndexedDB 中，也可以通过 RPE JSON / PEZ 导出。

![BPE 主界面](docs/screenshot.png)

## 快速开始

需要 Node.js 22 或更高版本。应用本身没有运行时依赖。

```powershell
# Windows 推荐：双击 start.cmd
.\start.cmd

# 或者
npm start
```

终端会打印实际访问地址（默认 `http://127.0.0.1:4173`，端口被占用时会自动尝试下一个空闲端口），`start.cmd` / `npm start` 会同时打开默认浏览器。

只启动服务、不自动打开浏览器：

```powershell
npm run serve
```

> Windows PowerShell 可能禁止运行 `npm.ps1`（ExecutionPolicy 限制）。此时请直接使用 `start.cmd`，或运行 `npm.cmd start` / `npm.cmd test`；也可以直接执行 `node server.mjs --open`、`node --test tests/core.test.mjs`。

首次启动会创建一个名为 **Starlight Circuit** 的演示项目：3 条判定线、224 个音符、32 秒原创程序化音乐、原创 SVG 曲绘，可直接播放和编辑。

浏览器测试和截图工具需要额外安装 Playwright 的浏览器驱动包：

```powershell
npm install
```

## 功能概览

### 工作区

- **项目面板**：项目树、谱面/音乐/曲绘素材、项目搜索、素材替换、谱面库标签页、可拖拽调整宽度。
- **合成查看器**：实时可视化谱面、判定线、命中特效、背景/曲绘、游戏 UI 预览、框选、拖动音符、放置音符、平移与缩放。
- **属性面板**：属性 / 效果 / 检查三个标签页，用于编辑判定线、音符、事件、动画预设和查看谱面诊断。
- **时间轴**：节拍与秒标尺、工作区、音频波形、判定线图层、事件轨道、音符标记、关键帧、拖拽、吸附、横向滚动、自适应缩放。
- **图表编辑器**：对选中的事件编辑数值曲线，可拖动起点、终点和 Bézier 控制柄；打开时自动给时间轴让出空间。
- **面板布局**：四个区域均可调整或隐藏；支持 8 套皮肤和重置布局。布局和高亮设置保存在本机。

### 谱面与编辑

- RPE 风格谱面模型：`judgeLineList`、`eventLayers`、基础事件与扩展事件、`BPMList`、`META`、父判定线 `father`、`bpmfactor`、`zOrder`、`size`、锁定/隐藏状态。
- 音符：Tap / Drag / Flick / Hold；支持 `above` 上下侧；音符时间使用 RPE 拍数组 `[整数, 分子, 分母]`。
- 事件：`moveXEvents`、`moveYEvents`、`rotateEvents`、`alphaEvents`、`speedEvents`，以及可扩展的 `scaleXEvents` / `scaleYEvents` 编辑轨道。
- 多事件层：可以给判定线增加/删除事件层，基础事件层保持为第 0 层。
- 音符与事件：多选、框选、复制、粘贴、剪切、复制一份、删除、拖动时间、拖动数值、在查看器中拖动音符 X 位置。
- 快捷放置：`Q / W / E / R` 切换 Tap / Drag / Flick / Hold，在查看器中点击放置；双击时间轴音符区域可按当前工具放置。
- 编辑历史：撤销 / 重做、局部拖拽预览、修改后自动保存。
- 动效预设：滑入、淡入、浮入、脉冲、摇摆、缩放聚焦、弹跳、旋转一周等，写入普通 RPE 事件，之后可以继续细调。
- 缓动：29 种 RPE 缓动类型、左右边界、自定义 Bézier 和曲线预览；`F9` / `Shift+F9` / `Ctrl+Shift+F9` 快捷调整。
- 检查面板：缺少基线事件、音符与判定线范围、Hold 重叠、时间/数值异常等提示，并支持定位到问题对象。
- 合成设置：谱面名称、曲师、谱师、难度、音乐偏移、音乐/曲绘/背景文件名、BPM 列表。
- 谱面库：新建谱面、打开/切换、删除项目、搜索项目、打开演示、导入谱面。
- 素材：导入音频（解码为波形和可播放缓冲区）、导入曲绘（生成缩略图）。
- 版本：为当前项目保存编号快照，并恢复/删除指定版本。
- 试玩模式：隐藏编辑辅助，显示分数、连击、进度和命中特效；`Esc` 或 `F5` 返回。
- 音频：播放/暂停、工作区循环、倍速、音频偏移、实时波形、时间/拍数同步。
- 导出：RPE JSON、PEZ（含音频与曲绘）、当前帧 PNG（独立画布以 1350×900 逻辑尺寸渲染，不包含界面元素）。
- 导入：RPE JSON、Phigros 官方 v3 JSON、PEZ / ZIP（含压缩与存储条目）。导入官方 v3 时会自动转换为可编辑的 RPE 模型。
- 项目持久化：IndexedDB 项目库与媒体存储、localStorage 偏好设置、自动保存、最近项目记忆。
- 浏览器内工具：项目搜索、快捷键面板、截图友好界面、中文工具提示。

![图表编辑器](docs/graph.png)

### 与 BAE / RPE 的对应关系

| BetterEffects 概念 | BPE |
| --- | --- |
| Composition | 一个 Phigros 谱面项目 |
| Project panel | 项目面板 + 谱面库 |
| Composition viewer | 合成查看器 + 试玩预览 |
| Properties panel | 属性 / 效果 / 检查 |
| Timeline | 时间轴 + 判定线事件轨道 |
| Graph editor | 事件数值图表编辑器 |
| Layer | 判定线 / 事件层 |
| Keyframe | RPE 事件 |
| Work area | 工作区范围（`B` / `N`） |
| Undo history | 撤销 / 重做 + 自动保存 + 命名版本 |
| Skins | 8 套编辑器皮肤 |

| RPE 概念 | BPE 实现 |
| --- | --- |
| `judgeLineList` | 判定线模型与渲染 |
| `moveX/Y`、`rotate`、`alpha`、`speed` 事件 | 运行时采样和可视化 |
| `eventLayers` | 多事件层叠加与分层编辑 |
| 事件缓动与自定义 Bézier | 29 种缓动 + Bezier 曲线评估 |
| 流速积分 | `SpeedIntegral` / `distance` 语义 |
| 父判定线旋转 | 场景运行时的父子变换 |
| `BPMList` / `bpmfactor` | 拍数↔秒映射与不同判定线的时间因子 |
| 音符 Tap/Drag/Flick/Hold | 查看器与时间轴中的音符 |
| PEZ | ZIP 结构、`info.txt`、JSON、音频、曲绘 |
| 官方 v3 谱面 | 导入并转换到 RPE 模型 |

## 操作速查

| 操作 | 快捷键 / 方式 |
| --- | --- |
| 播放 / 暂停 | `Space` |
| 放置 Tap / Drag / Flick / Hold | `Q` / `W` / `E` / `R`，然后在查看器中点击 |
| 选择 / 平移 / 缩放工具 | `V` / `H` / `Z` |
| 在时间轴中放置当前工具音符 | 双击音符区域 |
| 上一帧 / 下一帧 | `PageUp` / `PageDown` |
| 回到开头 / 结尾 | `Home` / `End` |
| 跳到工作区起点 / 终点 | `B` / `N` |
| 循环工作区 | 播放栏循环按钮或设置 |
| 适合窗口 / 时间轴缩放 | `Shift+/` / `=`、`-` |
| 前一 / 后一关键帧 | `J` / `K` |
| 在播放头新建关键帧 | `I` |
| 调整选中对象 | 方向键：事件值 / 音符 X 偏移，`Shift` 加速 |
| 取消选择 | `F2` |
| 删除 | `Delete` / `Backspace` |
| 复制 / 剪切 / 粘贴 / 复制一份 | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` / `Ctrl+D` |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Y` 或 `Ctrl+Shift+Z` |
| 保存并写入项目库 | `Ctrl+S` |
| 保存命名版本 | `Ctrl+Shift+S` |
| 图表编辑器 | `Shift+F3` |
| 缓动快捷调整 | `F9`、`Shift+F9`、`Ctrl+Shift+F9` |
| 谱面检查 | 点击属性面板的 `检查` 标签 |
| 打开谱面库 / 导入文件 | `Ctrl+O` / `Ctrl+I` |
| 合成设置 / 首选项 / 快捷键面板 | `Ctrl+K` / `Ctrl+,` / `F1` |
| 新建谱面 | `Ctrl+Alt+N` |
| 试玩模式 | `F5`，`Esc` 返回 |
| 关闭模态框 / 取消当前操作 | `Esc` |

具体快捷键以应用内 `窗口 → 快捷键` 面板为准。

## 导入与导出

### 导入

- **RPE JSON**：原生 RPE 结构；未知字段在往返时尽量保留。
- **Phigros 官方 v3 JSON**：自动转换判定线、音符、事件、BPM 和元数据。只支持导入，不导出官方 v3。
- **PEZ / ZIP**：读取 `info.txt`、谱面 JSON、音频和曲绘；支持未压缩与 Deflate 条目。
- **音频 / 曲绘**：在项目面板或 `文件` 菜单中导入；项目库会保存 Blob。

### 导出

- **RPE JSON**：移除编辑器内部字段，保留谱面数据，并写入 `numOfNotes`。
- **PEZ**：包含 `Chart`、`Song`、`Picture` 对应的内容。
- **PNG**：当前播放头处的谱面画面；使用独立离屏画布，按 1350×900 逻辑画幅和当前舞台纵横比渲染，并随设备像素比输出，不包含编辑器界面（1x 下：3:2 为 1350×900，4:3 为 1200×900，16:9 为 1350×759）。

> 说明：BPE 是本机编辑器，不自带账号体系或云同步。需要长期保存时请导出 PEZ/JSON；浏览器清理站点数据会删除 IndexedDB 中的项目库。

## 图表编辑器

![图表编辑器](docs/graph.png)

1. 在时间轴或查看器中选择一个事件。
2. 点击 `属性` 旁的曲线图标，或按 `Shift+F3`，打开图表编辑器。
3. 直接拖动曲线起点、终点或 Bézier 控制柄；图表与查看器、属性面板实时同步。
4. 可以用 `线性` / `缓动` / `转为 Bézier` 简化或展开曲线；`F9` 系列快捷键用于快速切换标准缓动。
5. 曲线时间区间的左右边界由事件起止拍决定，图表会显示当前时间线。

## 试玩模式

![试玩模式](docs/preview.png)

`F5` 或顶栏的“试玩”按钮进入试玩模式：隐藏编辑辅助线与选择框，以游戏视角显示判定线、音符、命中特效和分数/连击/进度。仍可通过底部时间轴定位和查看属性；`Esc` 或 `F5` 返回编辑。

## 谱面库与版本

![谱面库](docs/library.png)

- 打开谱面库（标题栏项目库按钮或 `窗口 → 谱面库`）。
- 每个项目保存谱面、音频/曲绘 Blob、统计信息、最后播放位置、工作区和自动生成的缩略图。
- 项目库支持搜索、打开、删除和新建；删除当前项目时会自动切换。
- `Ctrl+Shift+S` 为当前项目创建命名版本；在 `文件 → 版本历史` 中可恢复或删除。
- 恢复版本前会先确认；恢复后可作为一次普通编辑继续撤销/重做。

## 设置

![设置](docs/preferences.png)

- 8 套皮肤（BAE、Adobe 暗色、VS Code 深色、Codex、Claude Code、One Dark、Dracula、Nord）。
- 背景、参考网格、判定线标签、游戏 UI、命中特效、循环工作区、舞台纵横比（4:3 / 3:2 / 16:9）等开关。
- 项目/属性/时间轴面板的可见性与大小、自动保存、重置面板布局。
- 偏好设置写入 localStorage；谱面/素材/版本写入 IndexedDB。

## 实现要点

### 数据模型

`src/core/model.js` 使用 RPE 谱面的基本结构：

- 事件时间为三元素拍数组；`TempoMap` 将拍映射到秒，并支持每条判定线的 `bpmfactor`。
- 基础事件类型追加在各判定线的 `eventLayers` 中；`scaleXEvents` / `scaleYEvents` 位于 `line.extended`。
- 事件拥有唯一运行期 `_id`；导出前统一移除 `_` 开头的编辑器字段。
- 音符 `type` 使用 RPE 编码：`1 Tap`、`2 Hold`、`3 Flick`、`4 Drag`；`above` 表示上下侧。
- 官方 v3 导入时，官方音符类型 `1/2/3/4` 映射为 RPE 的 `Tap/Hold/Flick/Drag`；官方时间以 tick 转换为拍。

### 缓动与采样

- `src/core/easing.js` 实现 29 种 RPE 缓动和自定义 Bézier 曲线。
- `src/core/runtime.js` 的 `EventTrack` 在事件区间内求值，支持数值型与数组型值；`eventValueAt` 保证图表编辑器和运行时使用同一套插值。
- `SpeedIntegral` 使用 RPE 的流速积分语义（`rawSpeed - speedZero` 对时间积分，再乘以 120），判定线位置/音符位置由该积分的正负决定。
- `LineRuntime` 采样位置、旋转、不透明度、缩放、颜色等；`SceneRuntime` 应用父判定线旋转，并防止父链环路导致崩溃。

### 查看器

- Canvas 2D 手写渲染，不依赖第三方动画库。
- 音符在判定线局部坐标系中根据流速度积分定位；支持 Tap / Drag / Flick / Hold、命中光环与粒子式命中特效。
- 变换、透明度、缩放和背景按时间实时计算；选择框、标签、吸附与拖动提示属于编辑覆盖层。
- 查看器在 1350×900 逻辑画布内根据当前舞台纵横比适配，支持缩放/平移。

### 时间轴

- 自绘时间标尺、节拍网格、音频波形、音符标记、事件条与关键帧。
- 时间轴像素与秒/拍相互映射；事件和音符拖拽会做吸附、局部重算并进入历史记录。
- 打开图表编辑器时自动调整时间轴高度，关闭时恢复原高度。

### 项目库

- IndexedDB 存储项目记录、音视频 Blob、缩略图和命名版本。
- 自动保存延迟触发；播放、切换项目、导入/导出不影响项目库记录。
- 媒体 Blob 与项目记录分离存储，打开项目时按需重建 AudioBuffer / 图形解码结果。

## 项目结构

```text
index.html                 界面结构
src/
  styles.css               BAE 风格深色工作区与皮肤
  app/
    main.js                应用状态、菜单/工具栏、历史、播放、导入导出、模态框
    viewer.js              Canvas 查看器与交互
    timeline.js            标尺、轨道、音符/事件拖拽
    graph.js               图表编辑器
    inspector.js           属性、效果预设、检查
    project-store.js       IndexedDB 项目库/媒体/版本
    icons.js               手绘 SVG 图标
  core/
    model.js               RPE 数据模型、导入导出、事件覆盖/切分
    tempo.js               BPM 与拍/秒映射
    easing.js              29 种缓动与 Bézier
    runtime.js             事件采样、速度积分、场景父子变换
    zip.js                 ZIP / PEZ 读写
    diagnostics.js         谱面检查
    presets.js             动效预设
  demo/
    demo-chart.js          演示项目
assets/
  demo/                    演示音频、曲绘和 Logo
tools/
  generate-demo-audio.mjs  重新生成演示音频
  screenshot.mjs           主界面截图
  capture-readme.mjs       重新生成 README 截图
  smoke.mjs                可选浏览器冒烟测试
tests/
  core.test.mjs            核心数据/运行时/导入导出/ZIP 测试
docs/                      截图与文档
```

## 验证

```powershell
npm test                            # 核心单元测试
npm run smoke                       # 可选：浏览器冒烟测试（需要先启动服务）
npm run capture                     # 可选：重新生成 README 截图
```

`npm test` 覆盖：BPM/拍映射、缓动、速度积分、事件采样、父子变换、事件覆盖与切分、官方 v3 转换、检查器、ZIP 压缩/存储条目、序列化幂等性、演示谱面完整性。

浏览器工具使用系统中已安装的 Chrome 或 Edge；若自动探测失败，可以设置 `CHROME_PATH`：

```powershell
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run smoke
```

## 已知边界

当前版本聚焦于“谱面与判定线动画编辑”的核心闭环，不包含以下 RPE Next 的高级工作台功能：

- 噪域（noise）/ 背景噪声生成与编辑。
- 自定义 Shader、事件着色器与任意特效编辑器。
- 内置 AI 助手。
- 协作 / 多人 / 云端同步。
- 视频导出与渲染队列。
- 完整自定义判定线贴图、GIF、文本和绘图笔刷。
- 自定义缓动曲线的完整可视化类型编辑（标准缓动、左右边界与 Bézier 已支持）。
- `colorEvents` / `textEvents` / `inclineEvents` / `paintEvents` / `gifEvents` 的完整可视化编辑；导入时会尽量保留这些字段，运行时对 缩放、颜色 等进行了部分采样，时间轴当前只新增了缩放 X/Y 轨道。
- 官方 v3 的导出（当前 v3 只用于导入转换）。
- 音高修正 / 音频变速拉伸；倍速播放改变音频 playbackRate。
- 内置音频录制与实时频谱。
- 完全的移动端触控布局和屏幕阅读器支持。

这些能力可以在现有模型与运行时之上继续扩展；当前版本不会伪造“已完成”的入口。

## 参考项目

- [RPE Next](https://github.com/kclg-YSJ/rpe-next)：RPE 谱面模型、事件/缓动/速度积分、PEZ 与编辑器语义参考。
- [BetterEffects](https://github.com/FELIXDAD/BetterEffects)：BAE 工作区、时间轴、属性面板、图表编辑器、项目库与皮肤风格参考。

两个参考项目仅用于研究其数据模型、界面组织与交互方式。BPE 的代码、演示音乐、Logo 与曲绘均为本仓库独立实现/生成。

## 许可

BPE 使用 MIT License，详见 [LICENSE](LICENSE)；参考项目与第三方依赖的声明见 [NOTICE.md](NOTICE.md)。

更详细的技术摘要与范围说明见 [docs/REFERENCE-NOTES.md](docs/REFERENCE-NOTES.md)。
