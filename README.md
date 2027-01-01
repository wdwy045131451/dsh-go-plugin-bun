# Bun 运行时插件（dsh-go）

[English](README.en.md) · 中文

> 安装：`dsh plugin --profile web add dsh-go-plugin-bun`（npm 包，无需构建授权）
> 或：`dsh plugin --profile web add https://github.com/wdwy045131451/dsh-go-plugin-bun.git`

在 dsh-go 手机 App 与 DSH 网页 / 桌面端里检测、安装并使用 [Bun](https://github.com/oven-sh/bun) 运行时。

## 一份实现，两种界面

| 文件 | 作用 |
| --- | --- |
| `lib/core.js` | 平台无关的检测 / 安装逻辑（Android Ubuntu、Linux、macOS、Windows）。 |
| `lib/strings.js` | **所有文案与命令的唯一来源**：状态措辞、面板结构、常用命令、Termux 命令、给助手的提示。 |
| `lib/index.js` | 宿主半：为网页 / 桌面端注册两条鉴权 `/api` 路由，并提供手机原生的状态条与面板。 |
| `lib/client.js` | 浏览器半：手写经典脚本，无需构建，画出输入框胶囊与会话面板分区。 |

手机半直接 `import lib/strings.js`；浏览器半拿不到宿主文件，于是宿主把同一份内容随状态一起下发
（`hostPayload()`：原始事实、两种语言的文案、面板模型）。两端读的是同一份东西，不会出现措辞不一致，
界面文字也跟着界面语言走。

## 界面

**手机端（dsh-go 原生）**

- **状态条**：输入框上方常驻一行，显示 Bun 版本；没装就显示「未安装」。
- **面板**（对话详情页「插件」页签 / 全部功能 / 输入框上方「插件」胶囊）：
  - 状态、版本、目标平台、可执行文件路径
  - 一键安装 Bun（后台执行，装好自动刷新）
  - 一键复制 Termux 安装命令
  - 一键把安装任务交给助手
  - 常用命令（`bun run` / `bun install` / `bun test` / `bunx` / `bun build --compile` / `bun upgrade`）点一下即复制

**网页 / 桌面端**

- 输入框上方的小胶囊：显示 Bun 版本；没装时点一下就在后台开始安装。
- 会话面板里的「Bun 运行时」分区：状态、版本、平台、路径、安装 / 刷新按钮与常用命令。
- 宿主提供两条鉴权路由：`GET /api/dsh-go-plugin-bun.state`、`POST /api/dsh-go-plugin-bun.install`。

## 安装

从 npm 安装（推荐，免去 GitHub 拉取）：

```sh
dsh plugin --profile web add dsh-go-plugin-bun
```

从 GitHub 安装：

```sh
git clone https://github.com/wdwy045131451/dsh-go-plugin-bun.git
dsh plugin --profile web add ./dsh-go-plugin-bun
```

装完即生效，不用重启 App。插件目录不能删（profile 里装的是指向它的链接）。

> 改了 `package.json` 里的清单会自动重读；改了 `lib/` 里的代码要在 App 的「引擎」页重启引擎才生效。

## 说明

- 插件跑在 App 自带的 Ubuntu（proot）环境里，「安装 Bun」装到那里（`~/.bun`）。
- Termux 里的 bun 包和本插件是同一上游。想在 Termux 里本身用 Bun，就用面板里的「复制 Termux 命令」。
- 目标平台三元组按官方安装脚本推导：linux-aarch64 / linux-x64 / darwin-* / windows-*。
- 网页 / 桌面端（Linux / macOS / Windows）走同一套逻辑：Windows 用官方 `irm bun.sh/install.ps1|iex` 脚本，其它平台用 `curl -fsSL https://bun.sh/install | bash`。
- 网页端的客户端半是手写脚本，无需构建；`package.json` 里 `dsh.client` 声明入口，`exports["./client"]` 指向 `lib/client.js`。

## 环境要求

- DSH `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0`
- dsh-go App 需带原生面板与桥接

## 许可

MIT
