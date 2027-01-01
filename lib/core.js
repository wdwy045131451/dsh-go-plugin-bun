// dsh-go-plugin-bun 平台无关核心：检测 / 安装 Bun 的纯逻辑。
// 手机端（dsh-go 原生）与网页 / 桌面端（宿主 + 浏览器半）共用这一份，
// 差别只在宿主环境：Android Ubuntu、Linux 桌面、macOS、Windows。
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const LOCK = join(tmpdir(), 'dsh-go-plugin-bun-install.pid')
const LOG = join(tmpdir(), 'dsh-go-plugin-bun-install.log')

/** Termux（termux-app / termux-packages）里的安装方式，点按复制。 */
export const TERMUX_SETUP = 'pkg update -y && pkg install -y bun && bun --version'

/** 在 Ubuntu 里用官方安装脚本：先保证有 curl 和 unzip，再下载 Bun 到 ~/.bun。 */
export const UBUNTU_SETUP = [
  'set -e',
  // 只有在缺少前置（curl / unzip）时才刷新索引：两者齐全时刷新失败（离线、源坏）
  // 会让 set -e 中断安装，犯不着为了一次用不上的 install 去联网。
  'if ! command -v curl >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1; then apt-get update -qq; fi',
  'command -v curl >/dev/null 2>&1 || apt-get install -y -qq curl;',
  'command -v unzip >/dev/null 2>&1 || apt-get install -y -qq unzip;',
  'export BUN_INSTALL="$HOME/.bun"',
  'curl -fsSL https://bun.sh/install | bash',
].join('\n')

/** 常用命令，点按复制。 */
export const TOOLS = [
  { action: 'copy-run', cmd: 'bun run', zh: '运行 JS / TS 脚本', en: 'Run a JS / TS script' },
  { action: 'copy-install', cmd: 'bun install', zh: '安装 package.json 依赖', en: 'Install dependencies' },
  { action: 'copy-test', cmd: 'bun test', zh: '运行测试', en: 'Run tests' },
  { action: 'copy-x', cmd: 'bunx', zh: '临时运行 npm 包里的命令', en: 'Run a package binary' },
  { action: 'copy-compile', cmd: 'bun build --compile', zh: '打包成单个可执行文件', en: 'Compile to a single executable' },
  { action: 'copy-upgrade', cmd: 'bun upgrade', zh: '升级 Bun', en: 'Upgrade Bun' },
]

/** 官方安装脚本对应的目标三元组。 */
export function target() {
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

/** 是否 Windows 宿主。 */
export function isWindows() {
  return process.platform === 'win32'
}

/** 宿主上 bun 可执行文件的名字。 */
function exeName() {
  return isWindows() ? 'bun.exe' : 'bun'
}

/** 候选路径：~/.bun、PATH、常见目录；Windows 还看 %USERPROFILE%\.bun\bin。 */
export function candidates() {
  const list = []
  const exe = exeName()
  if (process.env.BUN_INSTALL) list.push(join(process.env.BUN_INSTALL, 'bin', exe))
  const home = process.env.HOME || process.env.USERPROFILE || homedir()
  list.push(join(home, '.bun', 'bin', exe))
  if (isWindows()) {
    // Windows 上官方脚本装到 %USERPROFILE%\.bun\bin；LOCALAPPDATA 下也可能有副本。
    const local = process.env.LOCALAPPDATA
    if (local) list.push(join(local, '.bun', 'bin', exe))
  }
  for (const dir of String(process.env.PATH ?? '').split(delimiter)) {
    if (dir !== '') list.push(join(dir, exe))
  }
  list.push('/usr/local/bin/bun', '/usr/bin/bun')
  if (process.env.TERMUX_PREFIX) list.push(join(process.env.TERMUX_PREFIX, 'bin', 'bun'))
  list.push('/data/data/com.termux/files/usr/bin/bun')
  return list
}

/** 找 bun：能跑起来、报出版本的优先；跑不起来的（比如 proot 里执行不了 Termux 的 bionic 二进制）记为 blocked。 */
export function findBun() {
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
export function installing() {
  try {
    const pid = Number(readFileSync(LOCK, 'utf8').trim())
    if (!(pid > 0)) return false
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** 安装日志尾部。 */
export function tailLog() {
  try {
    return readFileSync(LOG, 'utf8').slice(-400).trim()
  } catch {
    return ''
  }
}

/** 本机安装命令：Windows 走 PowerShell，其余走 curl | bash。 */
export function installCommand() {
  if (isWindows()) {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm bun.sh/install.ps1|iex'],
      env: {},
    }
  }
  return {
    command: 'bash',
    args: ['-lc', UBUNTU_SETUP],
    env: { BUN_INSTALL: join(process.env.HOME || homedir(), '.bun') },
  }
}

/** 起一个脱离的安装进程；返回 installed / running / started / failed。 */
export function startInstall() {
  const found = findBun()
  if (found.installed && found.version !== '') return 'installed'
  if (installing()) return 'running'
  const { command, args, env } = installCommand()
  try {
    const fd = openSync(LOG, 'w')
    const child = spawn(command, args, {
      detached: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, ...env },
    })
    child.unref()
    if (child.pid) writeFileSync(LOCK, String(child.pid))
    return 'started'
  } catch {
    return 'failed'
  }
}

/** 把绝对路径缩成 ~ 开头。 */
export function shortPath(file) {
  if (file === '') return ''
  const home = process.env.HOME || process.env.USERPROFILE || homedir()
  const prefix = `${home}/`
  const prefixWin = `${home}\\`
  if (file.startsWith(prefix)) return `~${file.slice(prefix.length)}`
  if (file.startsWith(prefixWin)) return `~${file.slice(prefixWin.length)}`
  return file
}

/**
 * 面板数据：状态、版本、平台、路径和提示。
 * @param en - 是否英文界面。
 * @param termux - 是否 Android 上的 Ubuntu（额外给 Termux 命令）。
 */
export function snapshot(en, termux = false) {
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
  let note
  if (termux) {
    note = en
      ? 'Bun comes from github.com/oven-sh/bun (the same upstream as Termux\'s bun package). This plugin runs in the app\'s Ubuntu, so Install puts Bun there. To use Bun inside Termux itself, tap Copy Termux command and run it in Termux.'
      : 'Bun 来自 github.com/oven-sh/bun（和 Termux 的 bun 包是同一上游）。插件跑在 App 自带的 Ubuntu 里，点「安装」会装在这里；想在 Termux 里本身用 Bun，就复制 Termux 命令到 Termux 里执行。'
  } else {
    note = en
      ? 'Bun comes from github.com/oven-sh/bun. Install runs the official bun.sh script for this host, so Bun lands in the default location for this platform.'
      : 'Bun 来自 github.com/oven-sh/bun。点「安装」会跑该平台的官方 bun.sh 安装脚本，Bun 会装到本平台的默认位置。'
  }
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
    note,
    platform: process.platform,
  }
}
