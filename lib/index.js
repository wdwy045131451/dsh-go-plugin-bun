// dsh-go-plugin-bun：把 Bun（github.com/oven-sh/bun）做成 dsh-go 手机原生插件。
// 本机是 Android 上的 Ubuntu（proot）：插件在这里检测/安装 Bun（与 Termux 的 bun 包同一上游），
// 并给出在 Termux App 里安装 Bun 的命令。
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

export const name = 'dsh-go-plugin-bun'

const LOCK = join(tmpdir(), 'dsh-go-plugin-bun-install.pid')
const LOG = join(tmpdir(), 'dsh-go-plugin-bun-install.log')

// Termux（termux-app / termux-packages）里的安装方式，点按复制。
const TERMUX_SETUP = 'pkg update -y && pkg install -y bun && bun --version'

// 在 Ubuntu 里用官方安装脚本：先保证有 curl 和 unzip，再下载 Bun 到 ~/.bun。
const UBUNTU_SETUP = [
  'set -e',
  // 只有在缺少前置（curl / unzip）时才刷新索引：两者齐全时刷新失败（离线、源坏）
  // 会让 set -e 中断安装，犯不着为了一次用不上的 install 去联网。
  'if ! command -v curl >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1; then apt-get update -qq; fi',
  'command -v curl >/dev/null 2>&1 || apt-get install -y -qq curl;',
  'command -v unzip >/dev/null 2>&1 || apt-get install -y -qq unzip;',
  'export BUN_INSTALL="$HOME/.bun"',
  'curl -fsSL https://bun.sh/install | bash',
].join('\n')

// 常用命令，点按复制。
const TOOLS = [
  { action: 'copy-run', cmd: 'bun run', zh: '运行 JS / TS 脚本', en: 'Run a JS / TS script' },
  { action: 'copy-install', cmd: 'bun install', zh: '安装 package.json 依赖', en: 'Install dependencies' },
  { action: 'copy-test', cmd: 'bun test', zh: '运行测试', en: 'Run tests' },
  { action: 'copy-x', cmd: 'bunx', zh: '临时运行 npm 包里的命令', en: 'Run a package binary' },
  { action: 'copy-compile', cmd: 'bun build --compile', zh: '打包成单个可执行文件', en: 'Compile to a single executable' },
  { action: 'copy-upgrade', cmd: 'bun upgrade', zh: '升级 Bun', en: 'Upgrade Bun' },
]

function isEn(value) {
  return String(value?.locale ?? '').startsWith('en')
}

/** 官方安装脚本对应的目标三元组。 */
function target() {
  const { platform, arch } = process
  if (platform === 'linux') {
    if (arch === 'arm64') return 'linux-aarch64'
    if (arch === 'x64') return 'linux-x64'
    return `linux-${arch}`
  }
  if (platform === 'darwin') return arch === 'arm64' ? 'darwin-aarch64' : 'darwin-x64'
  if (platform === 'win32') return arch === 'arm64' ? 'windows-aarch64' : 'windows-x64'
  return `${platform}-${arch}`
}

/** 候选路径：~/.bun、PATH、常见目录，以及（如果可见的话）Termux 的前缀。 */
function candidates() {
  const list = []
  if (process.env.BUN_INSTALL) list.push(join(process.env.BUN_INSTALL, 'bin', 'bun'))
  list.push(join(process.env.HOME || homedir(), '.bun', 'bin', 'bun'))
  for (const dir of String(process.env.PATH ?? '').split(delimiter)) {
    if (dir !== '') list.push(join(dir, 'bun'))
  }
  list.push('/usr/local/bin/bun', '/usr/bin/bun')
  if (process.env.TERMUX_PREFIX) list.push(join(process.env.TERMUX_PREFIX, 'bin', 'bun'))
  list.push('/data/data/com.termux/files/usr/bin/bun')
  return list
}

/** 找 bun：能跑起来、报出版本的优先；跑不起来的（比如 proot 里执行不了 Termux 的 bionic 二进制）记为 blocked。 */
function findBun() {
  let blocked = ''
  for (const file of candidates()) {
    let exists = false
    try {
      exists = existsSync(file)
    } catch {}
    if (!exists) continue
    try {
      const run = spawnSync(file, ['--version'], { encoding: 'utf8', timeout: 3000 })
      const version = String(run.stdout ?? '').trim()
      if (run.status === 0 && version !== '') return { installed: true, version, path: file, blocked: false, target: target() }
    } catch {}
    if (blocked === '') blocked = file
  }
  if (blocked !== '') return { installed: true, version: '', path: blocked, blocked: true, target: target() }
  return { installed: false, version: '', path: '', blocked: false, target: target() }
}

/** 安装是否在跑：锁文件里写 pid，查它还在不在。 */
function installing() {
  try {
    const pid = Number(readFileSync(LOCK, 'utf8').trim())
    if (!(pid > 0)) return false
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function tailLog() {
  try {
    return readFileSync(LOG, 'utf8').slice(-400).trim()
  } catch {
    return ''
  }
}

/** 起一个脱离的安装进程；返回 installed / running / started / failed。 */
function startInstall() {
  if (findBun().installed && findBun().version !== '') return 'installed'
  if (installing()) return 'running'
  try {
    const fd = openSync(LOG, 'w')
    const child = spawn('bash', ['-lc', UBUNTU_SETUP], {
      detached: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, BUN_INSTALL: join(process.env.HOME || homedir(), '.bun') },
    })
    child.unref()
    if (child.pid) writeFileSync(LOCK, String(child.pid))
    return 'started'
  } catch {
    return 'failed'
  }
}

function shortPath(file) {
  if (file === '') return ''
  const home = process.env.HOME || homedir()
  return file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file
}

/** 面板数据：状态、版本、平台、路径和提示。 */
function snapshot(en) {
  const found = findBun()
  const busy = installing()
  const ok = found.installed && found.version !== ''
  const status = busy
    ? (en ? 'Installing' : '正在安装')
    : ok
      ? (en ? 'Installed' : '已安装')
      : found.installed
        ? (en ? 'Not runnable' : '无法执行')
        : (en ? 'Not installed' : '未安装')
  const caption = busy
    ? (en ? 'Installing from bun.sh; it refreshes here when done' : '正在从 bun.sh 安装，装好后这里会自动更新')
    : ok
      ? (en ? `Ready on ${found.target}` : `可直接用 · ${found.target}`)
      : found.installed
        ? (en ? 'This file exists but will not run here' : '文件存在，但在这里跑不起来')
        : (en ? 'Tap Install, or use Termux' : '点「安装」或复制 Termux 命令')
  return {
    installed: found.installed,
    busy,
    status,
    statusTone: busy ? 'warn' : ok ? 'good' : found.installed ? 'bad' : 'warn',
    caption,
    version: found.version === '' ? '—' : found.version,
    target: found.target,
    path: shortPath(found.path) === '' ? '—' : shortPath(found.path),
    log: tailLog() === '' ? '—' : tailLog(),
    note: en
      ? 'Bun comes from github.com/oven-sh/bun (the same upstream as Termux\'s bun package). This plugin runs in the app\'s Ubuntu, so Install puts Bun there. To use Bun inside Termux itself, tap Copy Termux command and run it in Termux.'
      : 'Bun 来自 github.com/oven-sh/bun（和 Termux 的 bun 包是同一上游）。插件跑在 App 自带的 Ubuntu 里，点「安装」会装在这里；想在 Termux 里本身用 Bun，就复制 Termux 命令到 Termux 里执行。',
  }
}

const STRIP_INTERVAL = 10_000

export function apply(ctx) {
  // Runs only on hosts with the dsh-go bridge. Write ['dshGo'], never ['dshGo?'].
  ctx.inject(['dshGo'], (ctx) => {
    ctx.dshGo.strip('bun-status', (scope, emit, caps) => {
      const en = isEn(caps)
      const tick = () => {
        const found = findBun()
        const busy = installing()
        const ok = found.installed && found.version !== ''
        emit({
          text: busy
            ? (en ? 'Installing Bun…' : '正在安装 Bun…')
            : ok
              ? `Bun ${found.version}`
              : found.installed
                ? (en ? 'Bun not runnable' : 'Bun 跑不起来')
                : (en ? 'Bun not installed' : 'Bun 未安装'),
          icon: 'terminal',
          tone: busy ? 'warn' : ok ? 'good' : 'warn',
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
        emit(snapshot(isEn(caps)))
        let stopped = false
        const timer = setInterval(() => {
          if (!stopped) emit(snapshot(isEn(caps)))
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
            ? 'Please install Bun on this host (Ubuntu on Android, aarch64) from github.com/oven-sh/bun: run apt-get update && apt-get install -y curl unzip, then curl -fsSL https://bun.sh/install | bash, then check bun --version.'
            : '请在本机（Android 上的 Ubuntu，aarch64）从 github.com/oven-sh/bun 装 Bun：先运行 apt-get update && apt-get install -y curl unzip，再运行 curl -fsSL https://bun.sh/install | bash，最后用 bun --version 验证。',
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
