// dsh-plugin-bun：把 Bun（github.com/oven-sh/bun）做成 DSH 插件。
//
// 两半共用同一份内容：
//   · lib/core.js    —— 平台无关的检测 / 安装 / 更新逻辑（Android Ubuntu、Linux、macOS、Windows）。
//   · lib/strings.js —— 唯一一份文案来源：状态措辞、面板结构。
//     手机原生半直接 import 它；网页 / 桌面端的浏览器半拿不到宿主文件，
//     所以宿主把这里的内容随状态一起下发（hostPayload），两端读的是同一份东西。
//
//   · 手机端（dsh-go 原生）：状态条 + 面板（lib/index.js 的 dshGo 半）。
//   · 网页 / 桌面端（宿主 + 浏览器半）：宿主注册 /api 路由，浏览器半画胶囊与会话面板分区。
//
// 界面只做一件事：看 Bun 的版本，有新版就一键升级。安装本身在插件加载时自动完成。
import { autoInstall, cachedLatest, job, latestVersion, rawState, snapshot, startJob } from './core.js'
import { derive, hostPayload, panelActions, panelModel, strings } from './strings.js'

export const name = 'dsh-plugin-bun'

/** 宿主路由：状态查询（?refresh=1 强制再查一次最新版本）。 */
export const STATE_PATH = '/api/dsh-plugin-bun.state'
/** 宿主路由：升级到最新版。 */
export const UPGRADE_PATH = '/api/dsh-plugin-bun.upgrade'
/** 宿主路由：未安装 / 装不上时重试安装。 */
export const INSTALL_PATH = '/api/dsh-plugin-bun.install'

function isEn(value) {
  return String(value?.locale ?? '').startsWith('en')
}

const STRIP_INTERVAL = 10_000
/** 最新版本的复查间隔：1 小时。 */
const LATEST_INTERVAL = 60 * 60 * 1000

export function apply(ctx) {
  // 装上插件就自动装 Bun：没装就跑一次官方安装脚本，已装或已在跑就什么都不做。
  try {
    autoInstall()
  } catch {
    /* 自动安装失败不阻塞插件加载，用户仍可手动点升级 */
  }

  // 查一次最新版本放进缓存，界面上就能直接显示「有新版」。
  // 同一时刻只跑一个查询，避免多个面板同时打开时并发打 registry。
  let latestInFlight = null
  let latestInFlightForce = false
  let latestTimer = null
  const ensureLatest = (force = false) => {
    // 已有的查询足够「强」就复用它：非强制查询不能挡掉强制刷新的请求。
    if (latestInFlight !== null && (!force || latestInFlightForce)) return latestInFlight
    const request = latestVersion(force)
      .catch(() => '')
      .finally(() => {
        // 只有自己还是当前那次查询时才清空，否则会把后发的强制查询状态也抹掉。
        if (latestInFlight === request) {
          latestInFlight = null
          latestInFlightForce = false
        }
      })
    latestInFlight = request
    latestInFlightForce = force
    return request
  }
  ensureLatest()
  if (latestTimer === null && typeof setInterval === 'function') {
    latestTimer = setInterval(() => ensureLatest(true), LATEST_INTERVAL)
    if (typeof latestTimer?.unref === 'function') latestTimer.unref()
  }
  // 插件卸载 / 重载时停掉定时器；本机 web 宿主会把 effect 当作清理钩子。
  try {
    ctx.effect(() => () => {
      if (latestTimer !== null) {
        clearInterval(latestTimer)
        latestTimer = null
      }
    })
  } catch {
    /* 测试宿主可能没有 effect，忽略 */
  }

  // 宿主半（网页 / 桌面）：状态与升级都通过 /api 路由暴露给浏览器半。
  ctx.inject(['connection'], (scope) => {
    scope.effect(() => {
      const disposers = []
      disposers.push(scope.connection.fetch.register({
        path: STATE_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const force = /[?&]refresh=1(?:&|$)/.test(String(request?.url ?? ''))
          // 普通轮询不等网络：有缓存就立刻返回当前状态，最新版在后台更新后下一次轮询即可看到。
          if (force) await ensureLatest(true)
          else ensureLatest(false).catch(() => {})
          const payload = hostPayload(rawState())
          return Response.json(payload, { headers: { 'cache-control': 'no-store' } })
        },
      }))
      disposers.push(scope.connection.fetch.register({
        path: UPGRADE_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => {
          const result = startJob('upgrade')
          return Response.json({ result, ...hostPayload(rawState()) }, { headers: { 'cache-control': 'no-store' } })
        },
      }))
      disposers.push(scope.connection.fetch.register({
        path: INSTALL_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => {
          const result = startJob('install')
          return Response.json({ result, ...hostPayload(rawState()) }, { headers: { 'cache-control': 'no-store' } })
        },
      }))
      return () => {
        for (const dispose of disposers) dispose()
      }
    })
  })

  // 手机端半：只在有 dshGo 桥的宿主上生效。Write ['dshGo'], never ['dshGo?'].
  ctx.inject(['dshGo'], (ctx) => {
    ctx.dshGo.strip('bun-status', (scope, emit, caps) => {
      const en = isEn(caps)
      const s = strings(en)
      let lastKey = ''
      const tick = () => {
        ensureLatest(false).catch(() => {})
        const raw = rawState()
        const derived = derive(raw, en)
        const next = {
          text: raw.busy
            ? (raw.job === 'upgrade' ? s.upgrading : s.installing)
            : raw.runnable
              ? `Bun ${raw.version}`
              : raw.installed
                ? s.notRunnable
                : s.notInstalled,
          icon: 'terminal',
          tone: derived.statusTone,
        }
        // 状态没变就不重复下发，省掉手机端的无谓刷新。
        const key = `${next.text}|${next.tone}`
        if (key === lastKey) return
        lastKey = key
        emit(next)
      }
      tick()
      const timer = setInterval(tick, STRIP_INTERVAL)
      return () => clearInterval(timer)
    })

    ctx.dshGo.panel('bun', {
      // 面板结构来自 strings.js 的 panelModel，与网页端同源。
      view: (scope, caps) => {
        const en = isEn(caps)
        const model = panelModel(en)
        return {
          type: 'stack',
          title: model.title,
          children: [
            {
              type: 'metric',
              label: model.statusLabel,
              value: { $: 'data.status' },
              tone: { $: 'data.statusTone' },
              caption: { $: 'data.caption' },
            },
            {
              type: 'keyValue',
              items: model.rows.map((row) => [row.key, { $: `data.${row.field}` }]),
            },
            {
              // 按钮随状态增减：有新版才给「升级」，否则只留「检查更新」。
              type: 'actions',
              items: { $: 'data.actions' },
            },
            { type: 'callout', text: { $: 'data.note' }, tone: 'info' },
            { type: 'text', text: { $: 'data.log' }, tone: 'muted' },
          ],
        }
      },
      data: (scope, emit, caps) => {
        const en = isEn(caps)
        let stopped = false
        let last = ''
        const push = () => {
          if (stopped) return
          // 离线时第一次查询失败后会有退避，这里顺带在有网络时自动恢复最新版信息。
          ensureLatest(false).catch(() => {})
          const next = snapshot(en)
          const key = JSON.stringify(next)
          if (key === last) return
          last = key
          emit(next)
        }
        push()
        const timer = setInterval(push, STRIP_INTERVAL)
        return () => {
          stopped = true
          clearInterval(timer)
        }
      },
      actions: {
        /* 安装与升级的处理逻辑相同，只有文案与 patch 的 job 名不同。 */
        install: (scope, event) => jobAction('install', scope, event),
        upgrade: (scope, event) => jobAction('upgrade', scope, event),
        refresh: (scope, event) => {
          // 先查一次最新版本，查完再让面板数据重新推送（不用等下一次 10s 轮询）
          ensureLatest(true)
            .then(() => {
              try { ctx.dshGo.refresh('bun', scope) } catch {}
            })
            .catch(() => {})
          return { toast: strings(isEn(event)).checking }
        },
      },
    })
  })
}

/** 安装 / 升级共用的面板动作：起后台任务，按结果给提示或状态补丁。 */
function jobAction(kind, _scope, event) {
  const en = isEn(event)
  const s = strings(en)
  const result = startJob(kind)
  if (result === 'running') return { toast: s.busyToast }
  if (result === 'done') return { toast: kind === 'upgrade' ? s.upToDate : s.installed, refresh: true }
  if (result === 'failed') {
    return { toast: kind === 'upgrade' ? s.upgradeFailed : s.installFailed, refresh: true }
  }
  // 任务已开跑：把「忙碌态」连同按钮集合一次补丁下去，避免面板在下一次 10s
  // 轮询前仍挂着旧的「升级到最新版」按钮，和「正在升级」的状态对不上。
  const busyRaw = { ...rawState(), busy: true, job: kind }
  return {
    toast: kind === 'upgrade' ? s.upgradingToast : s.installingToast,
    patch: {
      status: kind === 'upgrade' ? s.upgrading : s.installing,
      statusTone: 'warn',
      busy: true,
      job: kind,
      caption: kind === 'upgrade' ? s.upgradingCaption : s.installingCaption,
      actions: panelActions(busyRaw, en),
    },
  }
}

/** 供调试与自测使用：当前是否有后台任务在跑。 */
export function currentJob() {
  return job()
}

/** 供调试与自测使用：缓存里的最新版本。 */
export function knownLatest() {
  return cachedLatest()
}
