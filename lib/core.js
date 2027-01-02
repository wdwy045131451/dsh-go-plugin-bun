// dsh-plugin-bun 平台无关核心：检测 / 安装 / 更新 Bun 的纯逻辑。
// 手机端（dsh-go 原生）与网页 / 桌面端（宿主 + 浏览器半）共用这一份，
// 差别只在宿主环境：Android Ubuntu、Linux 桌面、macOS、Windows。
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { derive, panelActions } from './strings.js'

/** 后台任务锁：记录正在跑的进程与任务种类。 */
const LOCK = join(tmpdir(), 'dsh-plugin-bun-job.pid')
/** 后台任务日志。 */
const LOG = join(tmpdir(), 'dsh-plugin-bun-job.log')
/** 最新版本缓存（避免每次开面板都打网络）。 */
const LATEST = join(tmpdir(), 'dsh-plugin-bun-latest.json')
/** 最新版本缓存有效期：1 小时。 */
const LATEST_TTL = 60 * 60 * 1000
/** 查询最新版本失败后的退避时间：离线时别再让每一次轮询都去打网络。 */
const LATEST_RETRY_MS = 60 * 1000
let latestFailedAt = 0

/** 查询最新版本的地址：国内镜像优先，官方源兜底。 */
const REGISTRIES = [
  'https://registry.npmmirror.com/bun/latest',
  'https://registry.npmjs.org/bun/latest',
]

/** 在 Ubuntu 里用官方安装脚本：先保证有 curl 和 unzip，再下载 Bun 到 ~/.bun。 */
export const UBUNTU_SETUP = [
  'set -e',
  // 只有在缺少前置（curl / unzip）时才刷新索引：两者齐全时刷新失败（离线、源坏）
  // 会让 set -e 中断安装，犯不着为了一次用不上的 install 去联网。
  'if ! command -v curl >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1; then',
  '  if command -v apt-get >/dev/null 2>&1; then',
  '    if [ "$(id -u)" = "0" ]; then SUDO=""; elif command -v sudo >/dev/null 2>&1; then SUDO="sudo"; else echo "dsh-plugin-bun: need root or sudo to install curl/unzip" >&2; exit 1; fi',
  '    $SUDO apt-get update -qq',
  '    command -v curl >/dev/null 2>&1 || $SUDO apt-get install -y -qq curl',
  '    command -v unzip >/dev/null 2>&1 || $SUDO apt-get install -y -qq unzip',
  '  fi',
  'fi',
  'export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"',
  'curl -fsSL https://bun.sh/install | bash',
].join('\n')

/** macOS 等自带 curl / unzip 的 POSIX 系统：不需要 apt-get。 */
const POSIX_SETUP = [
  'set -e',
  'export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"',
  'curl -fsSL https://bun.sh/install | bash',
].join('\n')

/** 是否 Windows 宿主。 */
export function isWindows() {
  return process.platform === 'win32'
}

/** 宿主上 bun 可执行文件的名字。 */
function exeName() {
  return isWindows() ? 'bun.exe' : 'bun'
}

/** 宿主家目录：环境变量优先，再退回 os.homedir()（Windows 下常用 USERPROFILE）。 */
export function homeDir() {
  return process.env.HOME || process.env.USERPROFILE || homedir()
}

/** 候选路径：~/.bun、PATH、常见目录；Windows 还看 %USERPROFILE%\.bun\bin。 */
export function candidates() {
  const list = new Set()
  const exe = exeName()
  const add = (file) => list.add(file)
  if (process.env.BUN_INSTALL) add(join(process.env.BUN_INSTALL, 'bin', exe))
  const home = homeDir()
  add(join(home, '.bun', 'bin', exe))
  if (isWindows()) {
    // Windows 上官方脚本装到 %USERPROFILE%\.bun\bin；LOCALAPPDATA 下也可能有副本。
    const local = process.env.LOCALAPPDATA
    if (local) add(join(local, '.bun', 'bin', exe))
  }
  for (const dir of String(process.env.PATH ?? '').split(delimiter)) {
    if (dir !== '') add(join(dir, exe))
  }
  if (!isWindows()) {
    add('/usr/local/bin/bun')
    add('/usr/bin/bun')
    if (process.platform === 'darwin') add('/opt/homebrew/bin/bun')
    if (process.env.TERMUX_PREFIX) add(join(process.env.TERMUX_PREFIX, 'bin', 'bun'))
    add('/data/data/com.termux/files/usr/bin/bun')
  }
  return [...list]
}

/** 查找结果的短期缓存：状态条、面板与网页端各自轮询，不必每次都重新起进程问版本。 */
let bunCache = { at: 0, value: null }
const BUN_TTL = 2000
/** 单个可执行文件的探测缓存：以文件大小 + 修改时间做键，文件被替换就重新探测。 */
const probeCache = new Map()
/** 探测缓存最长复用时间：兜底万一 mtime 没变（极少数文件系统）。 */
const PROBE_TTL = 5 * 60 * 1000
/** 后台任务锁超过这个时长就当作过期（进程号可能已被系统复用）。 */
const JOB_STALE_MS = 30 * 60 * 1000

/**
 * 同一进程内「正在起任务」的标记。
 * 面板动作与宿主 /api 路由可能几乎同时触发：仅靠写锁文件不够——锁是在
 * spawn 之后才写的，两个调用都能在写锁前通过 job() 检查，双双起进程。
 * 这里用一个同步置位的进程内标记把它们串起来。
 */
let activeKind = ''

/** 找 bun：能跑起来、报出版本的优先；跑不起来的（比如 proot 里执行不了 Termux 的 bionic 二进制）记为 blocked。 */
export function findBun(force = false) {
  if (!force && bunCache.value !== null && Date.now() - bunCache.at < BUN_TTL) return bunCache.value
  const value = scanBun()
  bunCache = { at: Date.now(), value }
  return value
}

function scanBun() {
  let blocked = ''
  for (const file of candidates()) {
    const probe = probeBun(file)
    if (probe === null) continue
    if (probe.ok) return { installed: true, version: probe.version, path: file, blocked: false }
    if (blocked === '') blocked = file
  }
  if (blocked !== '') return { installed: true, version: '', path: blocked, blocked: true }
  return { installed: false, version: '', path: '', blocked: false }
}

/**
 * 探测一个候选路径能不能跑、版本是多少。
 * 结果按「文件大小 + mtime」缓存：轮询每次起一个 bun 子进程没必要，
 * 而升级 / 重装之后文件变了，键也就变了，会自动重新探测。
 * @returns null 表示文件不存在；否则 { ok, version }
 */
function probeBun(file) {
  let stat
  try {
    stat = statSync(file)
  } catch {
    return null
  }
  if (!stat.isFile()) return null
  // 没有可执行位的文件直接跳过：spawn 它只会得到 EACCES，白等一次超时。
  // Windows 不看执行位，只按扩展名 / 存在性判断。
  if (!isWindows() && !(stat.mode & 0o111)) return null
  // ctime + mode 一起进键：chmod 让文件变得可执行时也会重新探测，不必靠 force 清空整个缓存。
  const stamp = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.mode}`
  const cached = probeCache.get(file)
  if (cached && cached.stamp === stamp && Date.now() - cached.at < PROBE_TTL) return cached.result
  const result = { ok: false, version: '' }
  try {
    const run = spawnSync(file, ['--version'], { encoding: 'utf8', timeout: 3000 })
    const version = String(run.stdout ?? '').trim()
    if (run.status === 0 && version !== '') {
      result.ok = true
      result.version = version
    }
  } catch {}
  // Map 按插入顺序迭代：超限时逐条淘汰最旧的一项，而不是整表清空——
  // 清空会让下一次轮询把已探测过的路径全部重来一遍，产生缓存抖动。
  if (probeCache.size > 128) {
    const oldest = probeCache.keys().next().value
    if (oldest !== undefined) probeCache.delete(oldest)
  }
  probeCache.set(file, { stamp, at: Date.now(), result })
  return result
}

/**
 * 正在跑的后台任务：{ pid, kind }，其中 kind 是 'install' 或 'upgrade'。
 * 锁文件里的进程已经不在了就算没在跑。
 */
export function job() {
  try {
    const data = JSON.parse(readFileSync(LOCK, 'utf8'))
    const pid = Number(data?.pid)
    if (!(pid > 0)) return null
    try {
      process.kill(pid, 0)
    } catch (error) {
      // EPERM 说明进程存在、只是不属于当前用户；ESRCH 才是真的没了。
      if (error?.code !== 'EPERM') return null
    }
    // 锁太旧基本可以断定是残留：进程号被系统复用后，kill(pid, 0) 仍会成功。
    const at = Number(data?.at ?? 0)
    if (Number.isFinite(at) && at > 0 && Date.now() - at > JOB_STALE_MS) return null
    // Linux 上还能读到命令行时，核对它确实是安装 / 升级进程（/proc 不存在就跳过）。
    if (!isWindows()) {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
        // stat 的第二个字段是进程状态；Z 表示已退出但还没被回收。
        const state = stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3)
        if (state === 'Z') return null
        const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
        if (
          cmd !== '' &&
          !/(?:^|\0|\/)(?:bun(?:\.exe)?|bash|sh|zsh|dash|powershell(?:\.exe)?)(?:\0|\s|$)/i.test(cmd)
        ) {
          return null
        }
      } catch {}
    }
    return { pid, kind: data?.kind === 'upgrade' ? 'upgrade' : 'install' }
  } catch {
    return null
  }
}

/** 后台任务日志尾部。 */
export function tailLog() {
  const MAX = 400
  let fd
  try {
    fd = openSync(LOG, 'r')
    const size = fstatSync(fd).size
    if (size <= 0) return ''
    const length = Math.min(size, MAX * 4)
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, size - length)
    // 按字节截断可能切在多字节字符中间，用 toString 的替换规则不会抛错。
    return buffer.toString('utf8').trim().slice(-MAX)
  } catch {
    return ''
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
  }
}

/** 把绝对路径缩成 ~ 开头。 */
export function shortPath(file) {
  if (file === '') return ''
  const home = homeDir()
  const prefix = `${home}/`
  const prefixWin = `${home}\\`
  if (file.startsWith(prefix)) return `~/${file.slice(prefix.length)}`
  if (file.startsWith(prefixWin)) return `~\\${file.slice(prefixWin.length)}`
  return file
}

/** 比较两个版本号：a < b 返回负数，相等返回 0。 */
export function compareVersions(a, b) {
  const parse = (value) => {
    const clean = String(value).trim().replace(/^v/i, '')
    const noBuild = clean.split('+')[0]
    const [main, ...preParts] = noBuild.split('-')
    return {
      nums: main.split('.').map((n) => Number.parseInt(n, 10) || 0),
      pre: preParts.join('-'),
    }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0)
    if (diff !== 0) return diff
  }
  // 正式版比同号的预发布版新（1.2.3 > 1.2.3-rc.1）。
  return comparePre(pa.pre, pb.pre)
}

/**
 * 比较预发布号（1.2.3 后面那段）。按 semver 语义逐段比较：
 * 纯数字段按数值比较（rc.10 > rc.2），数字段永远低于字母段（1 < beta）。
 */
function comparePre(a, b) {
  if (a === b) return 0
  if (a === '') return 1
  if (b === '') return -1
  // semver 的预发布段可用「.」或「-」分隔（如 alpha.1 / alpha-1）：两种都切开，
  // 否则带连字符的段会被当成一整段，比较结果错。
  const left = a.split(/[.-]/)
  const right = b.split(/[.-]/)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i]
    const y = right[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) {
      const diff = Number(x) - Number(y)
      if (diff !== 0) return diff
    } else if (nx !== ny) {
      return nx ? -1 : 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

/* ------------------------------------------------------------------ *
 * 最新版本查询
 * ------------------------------------------------------------------ */

/** 读缓存的最新版本；过期或没有就返回空串。 */
export function cachedLatest() {
  try {
    const data = JSON.parse(readFileSync(LATEST, 'utf8'))
    const version = typeof data?.version === 'string' ? data.version : ''
    const at = Number(data?.at ?? 0)
    if (version === '' || !Number.isFinite(at) || Date.now() - at > LATEST_TTL) return ''
    return version
  } catch {
    return ''
  }
}

/** 写缓存。 */
function cacheLatest(version) {
  try {
    writeFileSync(LATEST, JSON.stringify({ version, at: Date.now() }))
  } catch {
    /* 缓存写不进去不影响功能 */
  }
}

/**
 * 查 Bun 最新版本：先用缓存（1 小时内），否则打网络。
 * 国内镜像优先、官方源兜底；两个都失败就返回空串——
 * 不能拿过期缓存冒充「最新版」，否则离线时会误报「已是最新版」。
 * @param force - 忽略缓存，重新查一次。
 */
export async function latestVersion(force = false) {
  if (!force) {
    const cached = cachedLatest()
    if (cached !== '') return cached
    if (Date.now() - latestFailedAt < LATEST_RETRY_MS) return ''
  }
  for (const url of REGISTRIES) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
      if (!response.ok) continue
      const data = await response.json()
      const version = typeof data?.version === 'string' ? data.version.trim() : ''
      if (version !== '') {
        latestFailedAt = 0
        cacheLatest(version)
        return version
      }
    } catch {
      /* 换下一个源 */
    }
  }
  latestFailedAt = Date.now()
  return ''
}

/* ------------------------------------------------------------------ *
 * 安装与更新
 * ------------------------------------------------------------------ */

/** 装 Bun 的命令（未安装时用）。 */
export function installCommand() {
  if (isWindows()) {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm bun.sh/install.ps1|iex'],
      env: { BUN_INSTALL: join(homeDir(), '.bun') },
    }
  }
  const env = { BUN_INSTALL: join(homeDir(), '.bun') }
  if (process.platform === 'linux') {
    return { command: 'bash', args: ['-lc', UBUNTU_SETUP], env }
  }
  return {
    command: 'bash',
    args: ['-lc', POSIX_SETUP],
    env,
  }
}

/** 升 Bun 的命令（已安装时用）：bun upgrade 会装到最新版。 */
export function upgradeCommand() {
  const found = findBun()
  return { command: found.path !== '' ? found.path : exeName(), args: ['upgrade'], env: {} }
}

/**
 * 起一个脱离的后台任务。
 * @param kind - 'install'（装 Bun）或 'upgrade'（升级到最新版）。
 * @returns 'done'（已经装好 / 已是最新）、'running'（已有任务在跑）、'started'、'failed'
 */
export function startJob(kind) {
  if (activeKind !== '') return 'running'
  if (job()) return 'running'
  const found = findBun(true)
  if (kind === 'upgrade') {
    if (!found.installed || found.version === '') return 'failed'
  } else if (found.installed && found.version !== '') {
    return 'done'
  }
  // 同步置位：从置位到 spawn 之间没有 await，并发调用无法插进来。
  activeKind = kind
  const { command, args, env } = kind === 'upgrade' ? upgradeCommand() : installCommand()
  let fd
  try {
    fd = openSync(LOG, 'w')
    const child = spawn(command, args, {
      detached: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, ...env },
    })
    // 子进程已 dup 了这份文件描述符，父进程这边要关掉，否则每起一次任务泄漏一个 fd。
    try { closeSync(fd) } catch {}
    fd = undefined
    const pid = child.pid
    const release = () => {
      try {
        const current = JSON.parse(readFileSync(LOCK, 'utf8'))
        if (Number(current?.pid) === pid) unlinkSync(LOCK)
      } catch {
        /* 锁已不在或已换新，不用管 */
      }
    }
    // spawn 找不到命令时会在下一个 tick 触发 'error'；没有监听器会让宿主进程直接崩掉。
    // 先挂监听再判断 pid，否则找不到命令时（pid 为空）的 error 无人处理。
    child.on('error', release)
    child.on('exit', release)
    child.unref()
    if (!pid) return 'failed'
    writeFileSync(LOCK, JSON.stringify({ pid, kind, at: Date.now() }))
    return 'started'
  } catch {
    try { if (fd !== undefined) closeSync(fd) } catch {}
    try { unlinkSync(LOCK) } catch {}
    return 'failed'
  } finally {
    activeKind = ''
  }
}

/**
 * 插件加载后自动装 Bun：没装就跑一次官方安装脚本。
 * 已经在跑或已经装好时什么都不做；失败也不重试，等用户点按钮。
 */
export function autoInstall() {
  const found = findBun()
  if (found.installed && found.version !== '') return 'done'
  if (job()) return 'running'
  return startJob('install')
}

/* ------------------------------------------------------------------ *
 * 状态
 * ------------------------------------------------------------------ */

/**
 * 原始状态：只描述事实，不含任何语言。
 * 状态文字、说明文字由 strings.js 的 derive() 按界面语言生成。
 */
export function rawState() {
  const found = findBun()
  const current = job()
  const latest = cachedLatest()
  const runnable = found.installed && found.version !== ''
  const latestKnown = latest !== ''
  const short = shortPath(found.path)
  const logTail = tailLog()
  return {
    installed: found.installed,
    runnable,
    busy: current !== null,
    job: current?.kind ?? '',
    version: found.version === '' ? '—' : found.version,
    latest: latest === '' ? '—' : latest,
    latestKnown,
    outdated: !!(runnable && latestKnown && compareVersions(found.version, latest) < 0),
    path: short === '' ? '—' : short,
    log: logTail === '' ? '—' : logTail,
    platform: process.platform,
  }
}

/**
 * 面板数据：状态、版本、说明文字，以及随状态增减的按钮。
 * @param en - 是否英文界面。
 */
export function snapshot(en) {
  const raw = rawState()
  const derived = derive(raw, en)
  return {
    ...raw,
    ...derived,
    actions: panelActions(raw, en),
  }
}
