# Bun 运行时插件（dsh-go）

[English](README.en.md) · 中文

> 安装：`dsh plugin --profile web add dsh-plugin-bun`（npm 包，无需构建授权）
> 或：`dsh plugin --profile web add https://github.com/wdwy045131451/dsh-plugin-bun.git`

在 dsh-go 手机 App 与 DSH 网页 / 桌面端里使用 [Bun](https://github.com/oven-sh/bun) 运行时。

**装上插件就自动装 Bun。** 界面只做一件事：告诉你现在跑的是哪个版本，有新版时一键升上去。

## 截图

手机端与网页端面板（中文）：

![面板：已是最新](assets/screenshots/panel-zh.png)

查到有新版时多出「升级到最新版」按钮：

![面板：有新版可装](assets/screenshots/panel-upgrade-zh.png)

输入框上方的常驻胶囊：

![状态条胶囊](assets/screenshots/pill-zh.png)

英文界面：

![Panel (English)](assets/screenshots/panel-en.png)

## 界面

**手机端（dsh-go 原生）**

- **状态条**：输入框上方常驻一行，显示 Bun 版本；正在安装 / 升级时显示进度文案。
- **面板**（对话详情页「插件」页签 / 全部功能 / 输入框上方「插件」胶囊）：状态、已装版本、最新版、路径，以及按钮 —— 平时只留「检查更新」；查到有新版才多出「升级到最新版」；如果自动安装没成功、Bun 仍是未安装状态，这里会显示「安装 Bun」按钮，点一下重新安装。

**网页 / 桌面端**

- 输入框上方的小胶囊：显示 Bun 版本；有新版时变成「有新版 Bun 可安装」，点一下开始升级。
- 安装 / 升级在后台进行时，胶囊也显示进度文案（与手机端一致）。
- 会话面板里的「Bun 运行时」分区：同样的状态、版本、路径与同样的按钮规则。
- 宿主提供三条鉴权路由：`GET /api/dsh-plugin-bun.state`、`POST /api/dsh-plugin-bun.upgrade`、`POST /api/dsh-plugin-bun.install`（未安装时的重试安装）。

## 一份实现，两种界面

| 文件 | 作用 |
| --- | --- |
| `lib/core.js` | 平台无关的检测 / 安装 / 升级逻辑（Android Ubuntu、Linux、macOS、Windows）。 |
| `lib/strings.js` | **所有文案与面板结构的唯一来源**：状态措辞、按钮、说明文字。 |
| `lib/index.js` | 宿主半：加载即自动安装 Bun，为网页 / 桌面端注册三条鉴权 `/api` 路由，并提供手机原生的状态条与面板。 |
| `lib/client.js` | 浏览器半：手写经典脚本，无需构建，画出输入框胶囊与会话面板分区。 |

手机半直接 `import lib/strings.js`；浏览器半拿不到宿主文件，于是宿主把同一份内容随状态一起下发
（`hostPayload()`：原始事实、两种语言的文案、面板模型）。两端读的是同一份东西，不会出现措辞不一致，
界面文字也跟着界面语言走。

## 安装 Bun 的流程

1. 插件加载时自动检测 Bun；没装就在后台跑官方安装脚本（`curl -fsSL https://bun.sh/install | bash`，Windows 用官方 PowerShell 脚本），装到 `~/.bun`。
2. 安装期间状态条显示「正在安装 Bun…」，装好后自动变成版本号。
   如果安装没成功，面板会显示「Bun 未安装，点『安装 Bun』重试一下」，不会一直停在「正在安装」。
3. 最新版本从 npm registry 查（国内镜像优先，官方源兜底），结果缓存 1 小时。

## 安装插件

从 npm 安装（推荐，免去 GitHub 拉取）：

```sh
dsh plugin --profile web add dsh-plugin-bun
```

从 GitHub 安装：

```sh
git clone https://github.com/wdwy045131451/dsh-plugin-bun.git
dsh plugin --profile web add ./dsh-plugin-bun
```

装完即生效，不用重启 App。插件目录不能删（profile 里装的是指向它的链接）。

> 改了 `package.json` 里的清单会自动重读；改了 `lib/` 里的代码要在 App 的「引擎」页重启引擎才生效。

## 卸载

```sh
dsh plugin --profile web remove dsh-plugin-bun
```

插件只负责装 Bun，**卸载插件不会删掉已经装好的 Bun**；要一并清掉就自己删 `~/.bun`。

## 说明

- 插件跑在 App 自带的 Ubuntu（proot）环境里，「安装 Bun」装到那里（`~/.bun`）。
- 目标平台三元组按官方安装脚本推导：linux-aarch64 / linux-x64 / darwin-* / windows-*。
- 网页 / 桌面端（Linux / macOS / Windows）走同一套逻辑。
- 网页端的客户端半是手写脚本，无需构建；`package.json` 里 `dsh.client` 声明入口，`exports["./client"]` 指向 `lib/client.js`。

## 环境要求

- DSH `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0`
- dsh-go App `>= 2.3.3`（需带原生面板与桥接）

## 许可

MIT
