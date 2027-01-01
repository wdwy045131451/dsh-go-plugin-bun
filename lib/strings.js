// dsh-go-plugin-bun：唯一一份文案与命令来源。
//
// 手机原生半（lib/index.js 的 dshGo 部分）直接 import 这里；
// 网页 / 桌面端的浏览器半是经典脚本、无法 import 宿主文件，
// 因此宿主把这里的内容随状态一起发给浏览器（statePayload 里的 labels / model），
// 两端读的是同一份东西，不会出现措辞不一致。
//
// en=true 表示英文界面。

/** Termux（termux-app / termux-packages）里的安装方式，点按复制。 */
export const TERMUX_SETUP = 'pkg update -y && pkg install -y bun && bun --version'

/** 常用命令：cmd 是命令本身，id 是动作 id。 */
export const TOOLS = [
  { id: 'copy-run', cmd: 'bun run', zh: '运行 JS / TS 脚本', en: 'Run a JS / TS script' },
  { id: 'copy-install', cmd: 'bun install', zh: '安装 package.json 依赖', en: 'Install dependencies' },
  { id: 'copy-test', cmd: 'bun test', zh: '运行测试', en: 'Run tests' },
  { id: 'copy-x', cmd: 'bunx', zh: '临时运行 npm 包里的命令', en: 'Run a package binary' },
  { id: 'copy-compile', cmd: 'bun build --compile', zh: '打包成单个可执行文件', en: 'Compile to a single executable' },
  { id: 'copy-upgrade', cmd: 'bun upgrade', zh: '升级 Bun', en: 'Upgrade Bun' },
]

/** 让助手去装 Bun 时插入输入框的话。 */
export const ASK_INSTALL = {
  zh: '请在本机从 github.com/oven-sh/bun 装 Bun：先运行 apt-get update && apt-get install -y curl unzip，再运行 curl -fsSL https://bun.sh/install | bash，最后用 bun --version 验证。',
  en: 'Please install Bun on this host from github.com/oven-sh/bun: run apt-get update && apt-get install -y curl unzip, then curl -fsSL https://bun.sh/install | bash, then check bun --version.',
}

/** 面板、按钮与提示上的文字。 */
export function strings(en) {
  return {
    panelTitle: en ? 'Bun runtime' : 'Bun 运行时',
    phonePanelTitle: en ? 'Bun on this phone' : '本机 Bun',
    status: en ? 'Status' : '状态',
    version: en ? 'Version' : '版本',
    target: en ? 'Target' : '平台',
    path: en ? 'Path' : '路径',
    install: en ? 'Install Bun' : '安装 Bun',
    refresh: en ? 'Refresh' : '刷新',
    copyTermux: en ? 'Copy Termux cmd' : '复制 Termux 命令',
    askAssistant: en ? 'Ask assistant' : '让助手装',
    installing: en ? 'Installing Bun…' : '正在安装 Bun…',
    notRunnable: en ? 'Bun not runnable' : 'Bun 跑不起来',
    notInstalled: en ? 'Bun not installed' : 'Bun 未安装',
    reading: en ? 'Reading…' : '读取中…',
    unreachable: en ? 'Host unreachable: ' : '读不到宿主：',
    termuxCopied: en ? 'Termux command copied' : '已复制 Termux 安装命令',
    installed: en ? 'Bun is already installed' : 'Bun 已安装',
    stillInstalling: en ? 'Still installing, wait a bit' : '正在安装，稍等一下',
    installFailed: en ? 'Could not start the installer' : '安装启动失败，点「让助手装」看看',
    installingToast: en ? 'Installing Bun in the background' : '正在后台安装 Bun',
    installingTitle: en ? 'Installing' : '正在安装',
    installingCaption: en
      ? 'Installing from bun.sh; it refreshes here when done'
      : '正在从 bun.sh 安装，装好后这里会自动更新',
    copied: en ? 'Copied ' : '已复制 ',
    termuxNote: en
      ? 'Bun comes from github.com/oven-sh/bun (the same upstream as Termux\'s bun package). This plugin runs in the app\'s Ubuntu, so Install puts Bun there. To use Bun inside Termux itself, tap Copy Termux command and run it in Termux.'
      : 'Bun 来自 github.com/oven-sh/bun（和 Termux 的 bun 包是同一上游）。插件跑在 App 自带的 Ubuntu 里，点「安装」会装在这里；想在 Termux 里本身用 Bun，就复制 Termux 命令到 Termux 里执行。',
    hostNote: en
      ? 'Bun comes from github.com/oven-sh/bun. Install runs the official bun.sh script for this host, so Bun lands in the default location for this platform.'
      : 'Bun 来自 github.com/oven-sh/bun。点「安装」会跑该平台的官方 bun.sh 安装脚本，Bun 会装到本平台的默认位置。',
  }
}

/** 某个常用命令的文字。 */
export function toolLabel(tool, en) {
  return en ? tool.en : tool.zh
}

/**
 * 状态文案：把检测结果翻译成一句状态 + 一句说明。
 * @param raw - core.rawState() 的结果（与语言无关）。
 * @param en - 是否英文。
 * @param termux - 是否 Android 上的 Ubuntu（额外给 Termux 命令）。
 */
export function derive(raw, en, termux = false) {
  const s = strings(en)
  const ok = raw.installed && raw.version !== ''
  const status = raw.busy
    ? s.installingTitle
    : ok
      ? (en ? 'Installed' : '已安装')
      : raw.installed
        ? s.notRunnable
        : s.notInstalled
  const caption = raw.busy
    ? s.installingCaption
    : ok
      ? (en ? `Ready on ${raw.target}` : `可直接用 · ${raw.target}`)
      : raw.installed
        ? (en ? 'This file exists but will not run here' : '文件存在，但在这里跑不起来')
        : (en ? 'Tap Install, or use Termux' : '点「安装」或复制 Termux 命令')
  const note = termux ? s.termuxNote : s.hostNote
  return {
    status,
    statusTone: raw.busy ? 'warn' : ok ? 'good' : raw.installed ? 'bad' : 'warn',
    caption,
    note,
  }
}

/**
 * 面板结构：一次定义、两端渲染。
 * rows 里的 field 指 raw 状态里的字段，两端各自绑定到自己的界面。
 * @param en - 是否英文。
 * @param variant - 'phone'（手机原生）还是 'web'（网页 / 桌面端）。
 */
export function panelModel(en, variant = 'phone') {
  const s = strings(en)
  return {
    title: variant === 'web' ? s.panelTitle : s.phonePanelTitle,
    statusLabel: s.status,
    rows: [
      { key: s.version, field: 'version' },
      { key: s.target, field: 'target' },
      { key: s.path, field: 'path' },
    ],
    actions: variant === 'web'
      // 网页 / 桌面端没有 Termux，浏览器半也没有输入框插入能力，只有装 / 刷新。
      ? [
          { id: 'install', label: s.install, style: 'primary' },
          { id: 'refresh', label: s.refresh },
        ]
      : [
          { id: 'install', label: s.install, style: 'primary' },
          { id: 'refresh', label: s.refresh },
          { id: 'copy-termux', label: s.copyTermux },
          { id: 'ask-install', label: s.askAssistant },
        ],
    tools: TOOLS.map((tool) => ({ id: tool.id, cmd: tool.cmd, label: toolLabel(tool, en) })),
  }
}

/** 供网页 / 桌面端浏览器半使用的文案包。 */
export function labelsPayload(en) {
  const s = strings(en)
  return {
    ...s,
    tools: TOOLS.map((tool) => ({ id: tool.id, cmd: tool.cmd, label: toolLabel(tool, en) })),
    termuxSetup: TERMUX_SETUP,
    askInstall: ASK_INSTALL[en ? 'en' : 'zh'],
  }
}

/**
 * 宿主下发给网页 / 桌面端的一整包内容：事实 + 两种语言的文案 + 面板结构。
 * 浏览器半按自己的界面语言挑一份；内容全部来自本文件，两端因此同源。
 * @param raw - core.rawState() 的结果。
 */
export function hostPayload(raw) {
  const lang = (en) => ({
    labels: strings(en),
    derived: derive(raw, en, false),
    model: panelModel(en, 'web'),
  })
  return {
    raw,
    langs: { zh: lang(false), en: lang(true) },
    tools: TOOLS.map((tool) => ({ id: tool.id, cmd: tool.cmd, zh: tool.zh, en: tool.en })),
    termuxSetup: TERMUX_SETUP,
    askInstall: ASK_INSTALL,
  }
}
