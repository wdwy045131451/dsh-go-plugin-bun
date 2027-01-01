// dsh-go-plugin-bun：把 Bun（github.com/oven-sh/bun）做成 DSH 插件。
// 两半：
//   · 手机端（dsh-go 原生）：状态条 + 面板，见下面的 dshGo 半。
//   · 网页 / 桌面端（宿主 + 浏览器半）：宿主注册 /api 路由，浏览器半画状态条与会话面板分区。
// 检测与安装逻辑共用 lib/core.js（平台无关：Android Ubuntu、Linux、macOS、Windows）。
import { snapshot, startInstall, TOOLS, TERMUX_SETUP, installCommand } from './core.js'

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
          const state = snapshot(false, false)
          return Response.json(state, { headers: { 'cache-control': 'no-store' } })
        },
      }))
      disposers.push(scope.connection.fetch.register({
        path: INSTALL_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => {
          const result = startInstall()
          return Response.json({ result, state: snapshot(false, false) }, { headers: { 'cache-control': 'no-store' } })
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
      const tick = () => {
        const state = snapshot(en, true)
        emit({
          text: state.busy
            ? (en ? 'Installing Bun…' : '正在安装 Bun…')
            : state.installed && state.version !== '—'
              ? `Bun ${state.version}`
              : state.installed
                ? (en ? 'Bun not runnable' : 'Bun 跑不起来')
                : (en ? 'Bun not installed' : 'Bun 未安装'),
          icon: 'terminal',
          tone: state.statusTone,
        })
      }
      tick()
      const timer = setInterval(tick, STRIP_INTERVAL)
      return () => clearInterval(timer)
    })

    ctx.dshGo.panel('bun', {
      view: (scope, caps) => {
        const en = isEn(caps)
        return {
          type: 'stack',
          title: en ? 'Bun on this phone' : '本机 Bun',
          children: [
            {
              type: 'metric',
              label: en ? 'Status' : '状态',
              value: { $: 'data.status' },
              tone: { $: 'data.statusTone' },
              caption: { $: 'data.caption' },
            },
            {
              type: 'keyValue',
              items: [
                [en ? 'Version' : '版本', { $: 'data.version' }],
                [en ? 'Target' : '平台', { $: 'data.target' }],
                [en ? 'Path' : '路径', { $: 'data.path' }],
              ],
            },
            { type: 'callout', text: { $: 'data.note' }, tone: 'info' },
            {
              type: 'actions',
              items: [
                { label: en ? 'Install Bun' : '安装 Bun', action: 'install', style: 'primary' },
                { label: en ? 'Refresh' : '刷新', action: 'refresh' },
                { label: en ? 'Copy Termux cmd' : '复制 Termux 命令', action: 'copy-termux' },
                { label: en ? 'Ask assistant' : '让助手装', action: 'ask-install' },
              ],
            },
            {
              type: 'list',
              items: TOOLS.map((tool) => ({ title: tool.cmd, subtitle: en ? tool.en : tool.zh, action: tool.action })),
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
          const result = startInstall()
          if (result === 'installed') return { toast: en ? 'Bun is already installed' : 'Bun 已安装', refresh: true }
          if (result === 'running') return { toast: en ? 'Still installing, wait a bit' : '正在安装，稍等一下' }
          if (result === 'failed') return { toast: en ? 'Could not start the installer' : '安装启动失败，点「让助手装」看看', refresh: true }
          return {
            toast: en ? 'Installing Bun in the background' : '正在后台安装 Bun',
            patch: {
              status: en ? 'Installing' : '正在安装',
              statusTone: 'warn',
              busy: true,
              caption: en ? 'Installing from bun.sh; it refreshes here when done' : '正在从 bun.sh 安装，装好后这里会自动更新',
            },
          }
        },
        'copy-termux': (scope, event) => ({
          copy: TERMUX_SETUP,
          toast: isEn(event) ? 'Termux command copied' : '已复制 Termux 安装命令',
        }),
        'ask-install': (scope, event) => ({
          insert: isEn(event)
            ? 'Please install Bun on this host from github.com/oven-sh/bun: run apt-get update && apt-get install -y curl unzip, then curl -fsSL https://bun.sh/install | bash, then check bun --version.'
            : '请在本机从 github.com/oven-sh/bun 装 Bun：先运行 apt-get update && apt-get install -y curl unzip，再运行 curl -fsSL https://bun.sh/install | bash，最后用 bun --version 验证。',
        }),
        ...Object.fromEntries(
          TOOLS.map((tool) => [
            tool.action,
            (scope, event) => ({
              copy: tool.cmd,
              toast: isEn(event) ? `Copied ${tool.cmd}` : `已复制 ${tool.cmd}`,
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
