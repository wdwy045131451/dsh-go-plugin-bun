// dsh-plugin-bun：唯一一份文案来源。
//
// 手机原生半（lib/index.js 的 dshGo 部分）直接 import 这里；
// 网页 / 桌面端的浏览器半是经典脚本、无法 import 宿主文件，
// 因此宿主把这里的内容随状态一起发给浏览器（hostPayload 里的 labels / model），
// 两端读的是同一份东西，不会出现措辞不一致。
//
// en=true 表示英文界面。

/** 面板、按钮与提示上的文字。 */
export function strings(en) {
  return {
    panelTitle: en ? 'Bun runtime' : 'Bun 运行时',
    status: en ? 'Status' : '状态',
    version: en ? 'Installed' : '已安装',
    latest: en ? 'Latest' : '最新版',
    path: en ? 'Path' : '路径',
    upgrade: en ? 'Upgrade to latest' : '升级到最新版',
    install: en ? 'Install Bun' : '安装 Bun',
    refresh: en ? 'Check for updates' : '检查更新',
    checking: en ? 'Checking…' : '正在检查…',
    installing: en ? 'Installing Bun…' : '正在安装 Bun…',
    upgrading: en ? 'Upgrading Bun…' : '正在升级 Bun…',
    notInstalled: en ? 'Bun not installed' : 'Bun 未安装',
    notRunnable: en ? 'Bun not runnable' : 'Bun 跑不起来',
    upToDate: en ? 'Bun is up to date' : 'Bun 已是最新版',
    updateAvailable: en ? 'A newer Bun is available' : '有新版 Bun 可安装',
    unknownLatest: en ? 'Latest version unknown (offline?)' : '查不到最新版本（离线？）',
    latestUnknown: en ? 'Latest version unknown' : '查不到最新版本',
    unreachable: en ? 'Host unreachable: ' : '读不到宿主：',
    installingToast: en ? 'Installing Bun in the background' : '正在后台安装 Bun',
    installingCaption: en
      ? 'Installing from bun.sh; this panel refreshes when it finishes'
      : '正在从 bun.sh 安装，装好后这里会自动更新',
    notInstalledCaption: en
      ? 'Bun is not installed — tap "Install Bun" to try again'
      : 'Bun 未安装，点「安装 Bun」重试一下',
    notRunnableCaption: en
      ? 'Bun exists here but will not run — tap "Install Bun" to reinstall'
      : 'Bun 文件在，但在这里跑不起来，点「安装 Bun」重装一下',
    upgradingToast: en ? 'Upgrading Bun in the background' : '正在后台升级 Bun',
    upgradingCaption: en
      ? 'Upgrading to the latest Bun; this panel refreshes when it finishes'
      : '正在升级到最新版 Bun，装好后这里会自动更新',
    busyToast: en ? 'A Bun task is already running' : '已有 Bun 任务在跑',
    installFailed: en ? 'Could not start the installer' : '安装启动失败',
    upgradeFailed: en ? 'Could not start the upgrade' : '升级启动失败',
    hostNote: en
      ? 'Bun comes from github.com/oven-sh/bun. The plugin installs it automatically on first load; this panel shows the version, offers the latest one when an update exists, and lets you retry the install if it did not succeed.'
      : 'Bun 来自 github.com/oven-sh/bun。插件加载时会自动安装；这个面板显示版本，有新版时可一键装上，没装上时也能重试安装。',
  }
}

/**
 * 状态文案：把检测结果翻译成一句状态 + 一句说明。
 * @param raw - core.rawState() 的结果（与语言无关）。
 * @param en - 是否英文。
 */
export function derive(raw, en) {
  const s = strings(en)
  const ok = raw.runnable
  // 老载荷没有 latestKnown 字段时，退回老的 '—' 判断。
  const latestKnown = raw.latestKnown !== undefined ? raw.latestKnown === true : raw.latest !== '—'
  let status
  let tone
  let caption
  if (raw.busy) {
    status = raw.job === 'upgrade' ? s.upgrading : s.installing
    tone = 'warn'
    caption = raw.job === 'upgrade' ? s.upgradingCaption : s.installingCaption
  } else if (!raw.installed) {
    status = s.notInstalled
    tone = 'warn'
    caption = s.notInstalledCaption
  } else if (!ok) {
    status = s.notRunnable
    tone = 'bad'
    caption = s.notRunnableCaption
  } else if (raw.outdated) {
    status = s.updateAvailable
    tone = 'warn'
    caption = `${s.latest} ${raw.latest}`
  } else if (!latestKnown) {
    // 查不到最新版时不能谎称「已是最新版」——离线 / 网络失败都可能走到这里。
    status = s.latestUnknown
    tone = 'warn'
    caption = s.unknownLatest
  } else {
    status = s.upToDate
    tone = 'good'
    caption = `${s.latest} ${raw.latest}`
  }
  return { status, statusTone: tone, caption, note: s.hostNote }
}

/**
 * 面板按钮：有新版给「升级」、没装上或跑不起来给「安装」，其余时候只留「检查更新」。
 * 两端共用这一份，按钮随状态增减而不是永远摆在那儿。
 * @param raw - core.rawState() 的结果。
 * @param en - 是否英文。
 */
export function panelActions(raw, en) {
  const s = strings(en)
  const actions = []
  if (raw?.busy === true) {
    // 正在装 / 升级时只留一个刷新按钮，避免重复触发后台任务
  } else if (raw?.outdated === true) {
    actions.push({ label: s.upgrade, action: 'upgrade', style: 'primary' })
  } else if (!raw?.installed || !raw?.runnable) {
    actions.push({ label: s.install, action: 'install', style: 'primary' })
  }
  actions.push({ label: s.refresh, action: 'refresh', style: 'plain' })
  return actions
}

/**
 * 面板结构：一次定义、两端渲染。
 * rows 里的 field 指 raw 状态里的字段，两端各自绑定到自己的界面。
 * 按钮不在这里：它们随状态变化，由 panelActions() 给出并随数据一起下发。
 * @param en - 是否英文。
 * @param variant - 'phone'（手机原生）还是 'web'（网页 / 桌面端）。
 */
export function panelModel(en, variant = 'phone') {
  const s = strings(en)
  return {
    title: s.panelTitle,
    statusLabel: s.status,
    rows: [
      { key: s.version, field: 'version' },
      { key: s.latest, field: 'latest' },
      { key: s.path, field: 'path' },
    ],
    tools: [],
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
    derived: derive(raw, en),
    model: panelModel(en, 'web'),
    actions: panelActions(raw, en),
  })
  return {
    raw,
    langs: { zh: lang(false), en: lang(true) },
  }
}
