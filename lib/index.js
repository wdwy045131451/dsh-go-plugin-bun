// dsh-go-plugin-bun：把 Bun（github.com/oven-sh/bun）做成 DSH 插件。
//
// 两半共用同一份内容：
//   · lib/core.js   —— 平台无关的检测 / 安装逻辑（Android Ubuntu、Linux、macOS、Windows）。
//   · lib/strings.js —— 唯一一份文案与命令来源：状态措辞、面板结构、常用命令。
//     手机原生半直接 import 它；网页 / 桌面端的浏览器半拿不到宿主文件，
//     所以宿主把这里的内容随状态一起下发（hostPayload），两端读的是同一份东西。
//
//   · 手机端（dsh-go 原生）：状态条 + 面板（lib/index.js 的 dshGo 半）。
//   · 网页 / 桌面端（宿主 + 浏览器半）：宿主注册 /api 路由，浏览器半画状态条与会话面板分区。
import { rawState, snapshot, startInstall, installCommand } from './core.js'
import { strings, derive, panelModel, hostPayload, TOOLS, TERMUX_SETUP, ASK_INSTALL } from './strings.js'

export const name = 'dsh-go-plugin-bun'

/** 宿主路由：状态查询。 */
export const STATE_PATH = '/api/dsh-go-plugin-bun.state'
/** 宿主路由：安装。 */
export const INSTALL_PATH = '/api/dsh-go-plugin-bun.install'

function isEn(value) {
  return String(value?.locale ?? '').startsWith('en')
}

const STRIP_INTERVAL = 10_000

export function apply(ctx) {
  // 宿主半（网页 / 桌面）：状态与安装都通过 /api 路由暴露给浏览器半。
  ctx.inject(['connection'], (scope) => {
    scope.effect(() => {
      const disposers = []
      disposers.push(scope.connection.fetch.register({
        path: STATE_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async () => {
          const payload = hostPayload(rawState())
          return Response.json(payload, { headers: { 'cache-control': 'no-store' } })
        },
      }))
      disposers.push(scope.connection.fetch.register({
        path: INSTALL_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => {
          const result = startInstall()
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
      const tick = () => {
        const raw = rawState()
        const derived = derive(raw, en, true)
        emit({
          text: raw.busy
            ? s.installing
            : raw.runnable
              ? `Bun ${raw.version}`
              : raw.installed
                ? s.notRunnable
                : s.notInstalled,
          icon: 'terminal',
          tone: derived.statusTone,
        })
      }
      tick()
      const timer = setInterval(tick, STRIP_INTERVAL)
      return () => clearInterval(timer)
    })

    ctx.dshGo.panel('bun', {
      // 面板结构来自 strings.js 的 panelModel，与网页端同源。
      view: (scope, caps) => {
        const en = isEn(caps)
        const model = panelModel(en, 'phone')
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
            { type: 'callout', text: { $: 'data.note' }, tone: 'info' },
            {
              type: 'actions',
              items: model.actions.map((action) => ({ label: action.label, action: action.id, style: action.style })),
            },
            {
              type: 'list',
              items: model.tools.map((tool) => ({ title: tool.cmd, subtitle: tool.label, action: tool.id })),
            },
            { type: 'text', text: { $: 'data.log' }, tone: 'muted' },
          ],
        }
      },
      data: (scope, emit, caps) => {
        const en = isEn(caps)
        emit(snapshot(en, true))
        let stopped = false
        const timer = setInterval(() => {
          if (!stopped) emit(snapshot(en, true))
        }, STRIP_INTERVAL)
        return () => {
          stopped = true
          clearInterval(timer)
        }
      },
      actions: {
        refresh: () => ({ refresh: true }),
        install: (scope, event) => {
          const en = isEn(event)
          const s = strings(en)
          const result = startInstall()
          if (result === 'installed') return { toast: s.installed, refresh: true }
          if (result === 'running') return { toast: s.stillInstalling }
          if (result === 'failed') return { toast: s.installFailed, refresh: true }
          return {
            toast: s.installingToast,
            patch: {
              status: s.installingTitle,
              statusTone: 'warn',
              busy: true,
              caption: s.installingCaption,
            },
          }
        },
        'copy-termux': (scope, event) => ({
          copy: TERMUX_SETUP,
          toast: strings(isEn(event)).termuxCopied,
        }),
        'ask-install': (scope, event) => ({
          insert: isEn(event) ? ASK_INSTALL.en : ASK_INSTALL.zh,
        }),
        ...Object.fromEntries(
          TOOLS.map((tool) => [
            tool.id,
            (scope, event) => ({
              copy: tool.cmd,
              toast: `${strings(isEn(event)).copied}${tool.cmd}`,
            }),
          ]),
        ),
      },
    })
  })
}

/** 供浏览器半复用的安装命令描述（调试用）。 */
export function describeInstall() {
  return installCommand()
}
