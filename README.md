# 弗洛洛桌面陪伴

个人自用的桌面陪伴程序：鸣潮角色弗洛洛站在桌面上，之后会加入对话和语音。

**模型不在仓库里。** 鸣潮官方模型规约禁止二次配布，请自己从 [模之屋](https://www.aplaybox.com/details/model/QPLrrL40lJPL) 下载并解压，程序只读取你本机的文件。

## 第一阶段已有的功能

- 透明、无边框、置顶的桌宠窗口；鼠标在她身上才能点到，空白处点击会穿透到下面的软件
- 加载 PMX 模型（MMD 材质、轮廓线、头发和裙摆物理）
- 眨眼、呼吸、轻微摇摆；没有待机动作时自动把手臂从 T 字放下
- 头和眼睛跟着鼠标转
- 拖动她换位置（位置会记住）；单击她会歪头、微笑、说一句话
- 右键菜单：添加模型、衣柜（切换已添加的模型）、待机动作（VMD）、物理开关、大小、开发者工具、退出

## 在 Mac 上运行

需要 Node.js 22 或更新版本（`brew install node`）。

```bash
git clone https://github.com/KFChitken/phrolova-companion.git
cd phrolova-companion
npm install
npm run dev
```

第一次运行 `npm run dev` 会先下载 Electron 本体（约 100 MB），之后就不用了。

启动成功后，屏幕右下角会出现一个深色提示框（窗口本身是透明的，没有标题栏）：点它，选择解压后的弗洛洛 `.pmx` 文件。终端窗口要保持开着，关掉终端程序就退出了。

## 如果看起来不对

- **启动报 `Error: Electron uninstall`**：Electron 本体没下载。先 `git pull` 拿到最新代码，再 `npm run dev`（会自动下载）；或手动运行 `npx install-electron`。

- **手臂姿势不自然**：见下面「调手臂姿势」。
- **胸部、头发、裙摆的物理很怪**：先右键关掉「物理」对比一下；如果关掉就正常，告诉我是一直抖、往一边飘，还是被手臂顶开。
- **不眨眼 / 不转头**：右键 →「开发者工具」，Console 里会打印这个模型所有的骨骼名和表情名，以及哪些没找到。把名字告诉我，我加进 `src/renderer/src/behavior.ts`。
- **模型是灰色的**：压缩包没有完整解压，贴图和 `.pmx` 要在同一个文件夹结构里。

## 调手臂姿势

没有加载待机动作时，手臂姿势由程序摆好：

1. **最快**：右键 →「手臂姿势」→ 选「自然下垂 / 贴近身体 / 稍微张开」。
2. **细调**：右键 →「手臂姿势」→「打开配置文件微调…」，改 `armPose` 里的数字并保存，她会马上刷新：

| 字段 | 含义 | 默认 |
| --- | --- | --- |
| `down` | 上臂和水平线的夹角，0 = 平举，90 = 垂直贴身 | 74 |
| `forward` | 上臂往身前摆的角度 | 8 |
| `elbow` | 手肘弯曲 | 18 |
| `fingers` | 手指弯曲（大拇指不动） | 24 |

配置文件在 `~/Library/Application Support/phrolova-companion/config.json`（右键菜单里也有「在访达中显示配置文件」）。

3. **最自然**：加一个 MMD 待机动作（VMD 文件）。右键 →「选择待机动作（VMD）」。在模之屋的「动作」分类搜「待机」，或在 BowlRoll 搜「待機モーション」，下载前看作者规约。有待机动作时手臂由动作决定，视线跟随和眨眼仍然叠加在上面；动作会无缝循环。

## 结构

| 文件 | 作用 |
| --- | --- |
| `src/main/index.ts` | 主进程：窗口、鼠标穿透、拖动、右键菜单、配置、本地文件协议 |
| `src/preload/index.ts` | 渲染进程能调用的接口 |
| `src/renderer/src/stage.ts` | 场景、相机、灯光、加载 PMX/VMD、物理 |
| `src/renderer/src/behavior.ts` | 眨眼、呼吸、视线、点击反应、口型（给语音预留） |
| `src/renderer/src/armPose.ts` | 没有待机动作时的手臂、手肘、手指姿势 |
| `src/renderer/src/main.ts` | 启动、鼠标命中检测、对话气泡 |

调试：`PHROLOVA_DEBUG=1 npm run dev` 会把渲染进程日志打到终端；没有显卡的环境加 `PHROLOVA_SOFTWARE_GL=1`。
