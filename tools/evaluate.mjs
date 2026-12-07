#!/usr/bin/env node
/**
 * Offline scorecard for the task-progress bundle.
 *
 * Nine weighted dimensions, 100 points total. Every check is mechanical — no
 * "looks fine to me" — so the number moves only when the bundle does.
 *
 *   node tools/evaluate.mjs           # score + findings
 *   node tools/evaluate.mjs --json    # machine-readable report
 *   node tools/evaluate.mjs --record  # also append to docs/SCORE.md
 *
 * Dimensions
 *   packaging   15   manifest, exports, installability, test command
 *   behavior    20   slot contract, render states, estimate/todo math
 *   robustness  15   hostile hosts, hostile data, memory bounds
 *   performance 15   tick cadence, timers, compositor-only animation
 *   a11y        10   progressbar semantics, reduced motion
 *   i18n        10   key parity, placeholders, locale metadata
 *   style        5   theme tokens only, geometry matches the built-in dock card
 *   docs         5   README structure and accuracy, preview asset
 *   integration  5   installed profile wiring
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(join(fileURLToPath(import.meta.url), '..', '..'))
const PROFILE = process.env.DSH_PROFILE_DIR ?? `${process.env.HOME}/.dsh/profiles/desktop`
const json = process.argv.includes('--json')

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const has = (rel) => existsSync(join(ROOT, rel))
const readJson = (rel) => JSON.parse(read(rel))

const PKG = readJson('package.json')
const SOURCE = read('client.js')
const CSS = SOURCE.slice(SOURCE.indexOf('const style = `'), SOURCE.indexOf('`\n\n    const inject'))
const README = read('README.md')

const checks = []
const dimension = (name, weight) => {
  const box = { name, weight, checks: [] }
  checks.push(box)
  return (id, value, run) => box.checks.push({ id, weight: value, run })
}

const result = (ok, detail) => ({ ok, detail })

/* ─────────────────────────── harness ─────────────────────────── */

function bundle(doc = undefined, win = {}) {
  const loaded = []
  const window = { __ModuleLoader__: { load: (entry) => loaded.push(entry) }, ...win }
  new Function('window', 'document', SOURCE)(window, doc)
  if (loaded.length !== 1) throw new Error(`expected 1 module registration, got ${loaded.length}`)
  const stubReact = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useEffect: () => {},
    useRef: () => ({}),
    useState: () => [0, () => {}],
  }
  const module = loaded[0].factory(() => stubReact)
  return { entry: loaded[0], module }
}

class Hooks {
  constructor() {
    this.slots = []
    this.index = 0
    this.dirty = false
    this.intervals = 0
    this.cleared = 0
  }

  useState(initial) {
    const i = this.index++
    if (this.slots[i] === undefined) this.slots[i] = { value: initial }
    const slot = this.slots[i]
    return [slot.value, (next) => {
      slot.value = typeof next === 'function' ? next(slot.value) : next
      this.dirty = true
    }]
  }

  useRef(initial) {
    const i = this.index++
    if (this.slots[i] === undefined) this.slots[i] = { current: initial }
    return this.slots[i]
  }

  useEffect(fn, deps) {
    const i = this.index++
    const prev = this.slots[i]
    const changed = prev === undefined || deps === undefined || prev.deps === undefined
      || deps.length !== prev.deps.length
      || deps.some((v, k) => !Object.is(v, prev.deps[k]))
    this.slots[i] = { deps, fn, cleanup: prev?.cleanup, run: changed }
  }

  commit() {
    for (const slot of this.slots) {
      if (slot === undefined || slot.run !== true) continue
      slot.run = false
      if (typeof slot.cleanup === 'function') slot.cleanup()
      slot.cleanup = slot.fn()
    }
  }

  unmount() {
    for (const slot of this.slots) if (typeof slot?.cleanup === 'function') slot.cleanup()
  }
}

function mount(props, doc = undefined) {
  const hooks = new Hooks()
  hooks.ticks = []
  const win = {
    setInterval: (fn) => { hooks.intervals += 1; hooks.ticks.push(fn); return hooks.intervals },
    clearInterval: () => { hooks.cleared += 1 },
  }
  const loaded = []
  const window = { __ModuleLoader__: { load: (entry) => loaded.push(entry) }, ...win }
  new Function('window', 'document', SOURCE)(window, doc)
  const React = {
    createElement: (type, elementProps, ...children) => ({ type, props: { ...elementProps, children } }),
    useState: (initial) => hooks.useState(initial),
    useRef: (initial) => hooks.useRef(initial),
    useEffect: (fn, deps) => hooks.useEffect(fn, deps),
  }
  const module = loaded[0].factory(() => React)
  const registered = []
  const dictionaries = []
  const disposers = []
  module.apply({
    effect: (fn) => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    locale: { register: (ns, dict) => void dictionaries.push({ ns, dict }) },
    slots: {
      inject: (name, fn) => fn(),
      register: (options, component) => void registered.push({ options, component }),
    },
  })
  const runtime = {
    hooks,
    module,
    options: registered[0]?.options,
    dictionaries,
    disposers,
    props,
    render(limit = 4) {
      hooks.dirty = false
      let node
      for (let n = 0; n < limit; n += 1) {
        hooks.index = 0
        node = registered[0].component(runtime.props)
        hooks.commit()
        if (!hooks.dirty) break
      }
      return node
    },
    unmount: () => hooks.unmount(),
    /** Advance one simulated tick (the registered interval callback). */
    tick() {
      const fn = hooks.ticks[hooks.ticks.length - 1]
      if (fn === undefined) throw new Error('no ticker registered')
      fn()
      return runtime.render()
    },
  }
  return runtime
}

const label = (key, params) => (params === undefined ? key : `${key}(${Object.values(params).join(',')})`)
const session = (flags) => (selector) => selector(flags)
const idleProps = { useSession: () => false, useProjection: () => undefined, sessionId: 's1' }

/* ─────────────────────────── packaging (15) ─────────────────────────── */

const packaging = dimension('packaging', 15)

packaging('manifest identity', 3, () => {
  const patch = read('cordis.patch.yml')
  if (PKG.name !== '@local/dsh-task-progress') return result(false, `package name is ${PKG.name}`)
  if (!patch.includes(PKG.name)) return result(false, 'cordis.patch.yml does not name the package')
  if (!/^\d+\.\d+\.\d+$/.test(PKG.version)) return result(false, `version "${PKG.version}" is not semver`)
  if (PKG.type !== 'module') return result(false, 'package must be type=module')
  return result(true, `${PKG.name}@${PKG.version}`)
})

packaging('exports surface', 3, () => {
  const needed = ['.', './client', './cordis.patch.yml', './locale/*.json', './icon']
  const missing = needed.filter((key) => PKG.exports?.[key] === undefined)
  if (missing.length > 0) return result(false, `missing exports: ${missing.join(', ')}`)
  for (const [key, target] of Object.entries(PKG.exports)) {
    const file = target.replace(/^\.\//, '')
    if (file.includes('*')) continue
    if (!has(file)) return result(false, `export ${key} points at missing ${file}`)
  }
  return result(true, `${Object.keys(PKG.exports).length} exports resolve`)
})

packaging('client wiring', 2, () => {
  const client = PKG.dsh?.client
  if (client?.platform !== 'web') return result(false, 'dsh.client.platform must be web')
  if (client?.immediately !== true) return result(false, 'dsh.client.immediately must be true')
  if (!Array.isArray(client?.inject) || client.inject.length === 0) return result(false, 'dsh.client.inject is empty')
  if (PKG.dsh?.bundle?.patch !== './cordis.patch.yml') return result(false, 'dsh.bundle.patch is not wired')
  return result(true, `inject ${client.inject.join(', ')}`)
})

packaging('published file set', 2, () => {
  const required = ['index.js', 'client.js', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md', 'LICENSE', 'docs']
  const files = PKG.files ?? []
  const missing = required.filter((entry) => !files.includes(entry))
  if (missing.length > 0) return result(false, `files[] omits: ${missing.join(', ')}`)
  return result(true, `${files.length} entries`)
})

packaging('dsh version floor', 3, () => {
  const range = PKG.engines?.dsh
  if (typeof range !== 'string' || range.trim() === '') return result(false, 'engines.dsh is missing')
  const installed = readInstalledVersion()
  if (installed === undefined) return result(false, 'cannot determine the installed DSH version')
  return satisfies(installed, range)
    ? result(true, `${installed} satisfies "${range}"`)
    : result(false, `installed ${installed} does not satisfy "${range}"`)
})

packaging('test command works', 2, () => {
  try {
    const out = execFileSync(process.execPath, ['--test', '--test-reporter=tap', 'test/*.test.mjs'], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' })
    const pass = Number(/# pass (\d+)/.exec(out)?.[1] ?? 0)
    const fail = Number(/# fail (\d+)/.exec(out)?.[1] ?? 0)
    if (fail !== 0) return result(false, `suite reports ${fail} failures`)
    if (pass < 12) return result(false, `only ${pass} tests ran`)
    return result(true, `${pass} tests green via node --test`)
  } catch (error) {
    return result(false, `suite failed: ${String(error.message).split('\n')[0]}`)
  }
})

function readInstalledVersion() {
  if (typeof process.env.DSH_VERSION === 'string' && process.env.DSH_VERSION !== '') {
    return process.env.DSH_VERSION
  }
  const candidates = [
    join(PROFILE, 'node_modules/@deepseek-ai/dsh/package.json'),
    '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar.unpacked/dsh/package.json',
  ]
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      const version = JSON.parse(readFileSync(candidate, 'utf8')).version
      if (typeof version === 'string') return version
    } catch {
      // next candidate
    }
  }
  // The desktop runtime records the payload it installed; that is the DSH
  // version this profile actually runs.
  const runtimes = join(process.env.HOME ?? '', '.dsh/dsh-runtimes')
  if (existsSync(runtimes)) {
    for (const entry of readdirSync(runtimes)) {
      const file = join(runtimes, entry, 'runtime.json')
      if (!existsSync(file)) continue
      try {
        const manifest = JSON.parse(readFileSync(file, 'utf8'))
        const version = manifest.desktopVersion ?? manifest.dshVersion ?? manifest.version
        if (typeof version === 'string') return version
      } catch {
        // next runtime
      }
    }
  }
  return undefined
}

/** Minimal semver range support: exact, `>=x.y.z-pre`, `||` unions, `^x.y.z`. */
function satisfies(version, range) {
  const parse = (value) => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(value.trim())
    if (match === null) return null
    return { major: +match[1], minor: +match[2], patch: +match[3], pre: match[4] ?? null }
  }
  const compare = (a, b) => {
    if (a.major !== b.major) return a.major - b.major
    if (a.minor !== b.minor) return a.minor - b.minor
    if (a.patch !== b.patch) return a.patch - b.patch
    if (a.pre === b.pre) return 0
    if (a.pre === null) return 1
    if (b.pre === null) return -1
    const left = a.pre.split('.')
    const right = b.pre.split('.')
    for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
      const x = left[i]
      const y = right[i]
      if (x === undefined) return -1
      if (y === undefined) return 1
      if (x === y) continue
      const nx = Number(x)
      const ny = Number(y)
      if (Number.isFinite(nx) && Number.isFinite(ny)) return nx - ny
      return x < y ? -1 : 1
    }
    return 0
  }
  const current = parse(version)
  if (current === null) return false
  return range.split('||').some((clause) => clause.trim().split(/\s+/).every((token) => {
    const match = /^(>=|<=|>|<|=|\^|~)?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(token)
    if (match === null) return true
    const target = parse(match[2])
    if (target === null) return true
    const cmp = compare(current, target)
    switch (match[1]) {
      case '>': return cmp > 0
      case '>=': return cmp >= 0
      case '<': return cmp < 0
      case '<=': return cmp <= 0
      case '^': return current.major === target.major && cmp >= 0
      case '~': return current.major === target.major && current.minor === target.minor && cmp >= 0
      default: return cmp === 0
    }
  }))
}

/* ─────────────────────────── behavior (20) ─────────────────────────── */

const behavior = dimension('behavior', 20)

behavior('module identity', 2, () => {
  const { entry, module } = bundle()
  if (entry.id !== '@local/dsh-task-progress') return result(false, `module id ${entry.id}`)
  if (!Array.isArray(module.inject) || module.inject.join() !== 'slots,locale') return result(false, 'inject must be slots+locale')
  if (typeof module.apply !== 'function') return result(false, 'apply missing')
  return result(true, 'one module, inject slots+locale')
})

behavior('slot registration', 2, () => {
  const runtime = mount(idleProps)
  const o = runtime.options ?? {}
  if (o.name !== 'conversation.input.dock') return result(false, `slot ${o.name}`)
  if (o.id !== 'request-progress') return result(false, `id ${o.id}`)
  if (o.order !== -1) return result(false, `order ${o.order} is not above the todo card`)
  if (o.locale !== 'task-progress') return result(false, 'locale namespace missing')
  runtime.unmount()
  return result(true, 'conversation.input.dock / order -1')
})

behavior('idle renders nothing', 1, () => {
  const runtime = mount(idleProps)
  const node = runtime.render()
  runtime.unmount()
  return node === null ? result(true, 'null while idle') : result(false, 'renders while idle')
})

behavior('running bar is determinate and bounded', 2, () => {
  const runtime = mount({ ...idleProps, useSession: session({ running: true }), t: label })
  const node = runtime.render()
  runtime.unmount()
  const value = node?.props?.['aria-valuenow']
  if (node?.props?.role !== 'progressbar') return result(false, 'no progressbar role')
  if (typeof value !== 'number' || value < 1 || value > 97) return result(false, `valuenow ${value}`)
  return result(true, `valuenow ${value}`)
})

behavior('waiting is indeterminate', 2, () => {
  const runtime = mount({ ...idleProps, useSession: session({ running: true, awaitingFirstTurn: true }), t: label })
  const node = runtime.render()
  runtime.unmount()
  if (node?.props?.['aria-valuenow'] !== undefined) return result(false, 'indeterminate bar exposes a number')
  if (node?.props?.className !== 'dsh-rp is-waiting') return result(false, `class ${node?.props?.className}`)
  return result(true, 'no valuenow, is-waiting')
})

behavior('todo list drives the number', 3, () => {
  const todos = [
    { status: 'completed' }, { status: 'in_progress' }, { status: 'pending' }, { status: 'pending' },
  ]
  const countLabel = (key, params) => (params === undefined ? key : Object.values(params).join('/'))
  const runtime = mount({ ...idleProps, useSession: session({ running: true }), useProjection: (k) => (k === 'todos' ? todos : undefined), t: countLabel })
  const node = runtime.render()
  runtime.unmount()
  if (!/1\/4/.test(node?.props?.['aria-valuetext'] ?? '')) return result(false, 'count not shown')
  if ((node?.props?.['aria-valuenow'] ?? 0) < 25) return result(false, 'todo signal lost to the clock')
  return result(true, `valuenow ${node.props['aria-valuenow']} with 1/4`)
})

behavior('reload mid-turn resumes the clock', 2, () => {
  const realNow = Date.now
  let now = 20_000_000
  Date.now = () => now
  const store = new Map()
  globalThis.sessionStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => void store.set(key, String(value)),
    removeItem: (key) => void store.delete(key),
  }
  try {
    const props = { ...idleProps, sessionId: 'resume-me', useSession: session({ running: true }), t: label }
    const first = mount(props)
    first.render()
    now += 12_000
    first.unmount()

    const second = mount(props)
    const resumed = second.render()
    second.unmount()
    const value = resumed?.props?.['aria-valuenow'] ?? 0
    if (value < 10) return result(false, `resumed at ${value}% after a 12s reload`)

    now += 10 * 60_000
    const third = mount(props)
    const fresh = third.render()
    third.unmount()
    const stale = fresh?.props?.['aria-valuenow'] ?? 100
    if (stale > 5) return result(false, `stale record resumed at ${stale}%`)
    return result(true, `resumed ~${value}% after reload, stale record ignored`)
  } finally {
    Date.now = realNow
    delete globalThis.sessionStorage
  }
})

behavior('done flash and duration learning', 2, () => {
  const realNow = Date.now
  let now = 5_000_000
  Date.now = () => now
  try {
    const props = { ...idleProps, sessionId: 'learn-me', useSession: session({ running: false }), t: label }
    const runtime = mount(props)
    runtime.render()
    runtime.props = { ...props, useSession: session({ running: true }) }
    runtime.render()
    now += 30_000
    runtime.props = { ...props, useSession: session({ running: false }) }
    const node = runtime.render()
    runtime.unmount()
    if (node?.props?.['aria-valuenow'] !== 100) return result(false, 'no 100% flash')
    const eta = runtime.module.__test.etaOf('learn-me')
    if (eta !== 30_000) return result(false, `duration learned as ${eta}`)
    return result(true, '100% then learned 30s')
  } finally {
    Date.now = realNow
  }
})

behavior('switching Sessions keeps the clock', 2, () => {
  const realNow = Date.now
  let now = 6_000_000
  Date.now = () => now
  try {
    const list = (flags) => (selector) => selector({
      byId: { a: { running: flags.a === true }, b: { running: flags.b === true } },
    })
    const props = {
      ...idleProps,
      sessionId: 'a',
      useSession: session({ running: true }),
      useSessions: list({ a: true, b: true }),
      t: label,
    }
    const runtime = mount(props)
    runtime.render()
    now += 30_000
    // The user clicks Session B: the row remaps. B has been running the whole
    // time, so the bar must continue at ~30s in rather than restart at 1%.
    runtime.props = { ...props, sessionId: 'b' }
    const node = runtime.render()
    runtime.unmount()
    const value = node?.props?.['aria-valuenow'] ?? 0
    if (value < 20) return result(false, `switched at ${value}%, expected the 30s clock to survive`)
    return result(true, `switched to B at ${value}%`)
  } finally {
    Date.now = realNow
  }
})

behavior('progress never walks backwards', 2, () => {
  const realNow = Date.now
  let now = 9_000_000
  Date.now = () => now
  try {
    const done = { status: 'completed' }
    const running = { status: 'in_progress' }
    const pending = { status: 'pending' }
    let list = [done, done, running, pending]
    const props = {
      ...idleProps,
      useSession: session({ running: true }),
      useProjection: (key) => (key === 'todos' ? list : undefined),
      t: label,
    }
    const runtime = mount(props)
    let node = runtime.render()
    let previous = node.props['aria-valuenow']
    for (let i = 0; i < 60; i += 1) {
      now += 1_000
      node = runtime.tick()
      const value = node.props['aria-valuenow']
      if (value < previous) return result(false, `percent dropped ${previous} → ${value} at tick ${i}`)
      if (value < 1 || value > 97) return result(false, `percent left 1..97: ${value}`)
      previous = value
    }
    // The model rewrites the list with more pending items: the bar must hold,
    // not fall back to the new lower ratio.
    list = [done, running, pending, pending, pending, pending]
    node = runtime.render()
    now += 1_000
    node = runtime.tick()
    if (node.props['aria-valuenow'] < previous) {
      return result(false, `rewritten list dropped ${previous} → ${node.props['aria-valuenow']}`)
    }
    runtime.unmount()
    return result(true, `60 ticks monotonic, rewrite held at ${previous}%`)
  } finally {
    Date.now = realNow
  }
})

/* ─────────────────────────── robustness (15) ─────────────────────────── */

const robustness = dimension('robustness', 15)

robustness('hostile todo payloads', 3, () => {
  const { todoProgress } = bundle().module.__test
  const cases = [[],
    null,
    undefined,
    'nope',
    [null, undefined, {}],
    [{ status: 'weird' }],
    [{ status: 'completed' }, { status: 'completed' }],
  ]
  for (const value of cases) {
    const out = todoProgress(value)
    if (out !== null && (!Number.isFinite(out.percent) || out.percent < 0 || out.percent > 100)) {
      return result(false, `bad output for ${JSON.stringify(value)}`)
    }
  }
  return result(true, `${cases.length} odd payloads handled`)
})

robustness('non-finite inputs', 3, () => {
  const { estimate, learn } = bundle().module.__test
  for (const [elapsed, eta] of [[NaN, 45_000], [Infinity, 45_000], [-1, 45_000], [10_000, NaN], [10_000, 0]]) {
    const value = estimate(elapsed, eta)
    if (!Number.isFinite(value) || value < 1 || value > 97) return result(false, `estimate(${elapsed}, ${eta}) = ${value}`)
  }
  learn('x', NaN)
  learn('x', Infinity)
  const eta = bundle().module.__test.etaOf('x')
  if (!Number.isFinite(eta)) return result(false, `etaOf after hostile learn = ${eta}`)
  return result(true, 'finite and bounded')
})

robustness('clock guards', 2, () => {
  const { clock } = bundle().module.__test
  for (const value of [NaN, Infinity, -5, 0]) {
    if (!/^\d+:\d{2}$/.test(clock(value))) return result(false, `clock(${value}) = "${clock(value)}"`)
  }
  return result(true, 'm:ss for every input')
})

robustness('missing host props', 3, () => {
  const runtime = mount({ sessionId: undefined })
  const node = runtime.render()
  runtime.unmount()
  return node === null ? result(true, 'degrades to nothing') : result(false, 'throws or renders without props')
})

robustness('double apply does not leak styles', 2, () => {
  const nodes = []
  const doc = {
    head: { append: (node) => void nodes.push(node) },
    createElement: (tag) => ({ tag, id: '', textContent: '', remove() { const i = nodes.indexOf(this); if (i >= 0) nodes.splice(i, 1) } }),
    getElementById: (id) => nodes.find((node) => node.id === id) ?? null,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const runtime = mount(idleProps, doc)
  if (nodes.length !== 1) return result(false, `expected 1 style node, got ${nodes.length}`)
  for (const dispose of runtime.disposers) dispose()
  if (nodes.length !== 0) return result(false, 'style node survived dispose')
  runtime.unmount()
  return result(true, 'injected once, removed on dispose')
})

robustness('memory stays bounded', 2, () => {
  const { etas, learn } = bundle().module.__test
  for (let i = 0; i < 500; i += 1) learn(`session-${i}`, 10_000 + i)
  if (etas.size > 200) return result(false, `etas leaks: ${etas.size} entries after 500 sessions`)
  return result(true, `${etas.size} entries after 500 sessions`)
})

/* ─────────────────────────── performance (15) ─────────────────────────── */

const performance = dimension('performance', 15)

performance('timers only while running', 4, () => {
  const idle = mount(idleProps)
  idle.render()
  const idleIntervals = idle.hooks.intervals
  idle.unmount()

  const running = mount({ ...idleProps, useSession: session({ running: true }), t: label })
  running.render()
  const runningIntervals = running.hooks.intervals
  running.unmount()

  if (idleIntervals !== 0) return result(false, `idle mounted ${idleIntervals} intervals`)
  if (runningIntervals !== 1) return result(false, `running mounted ${runningIntervals} intervals`)
  if (running.hooks.cleared < 1) return result(false, 'interval never cleared on unmount')
  return result(true, '0 while idle, 1 while running, cleared on unmount')
})

performance('tick cadence', 2, () => {
  const tick = /const TICK_MS = ([\d_]+)/.exec(SOURCE)
  if (tick === null) return result(false, 'TICK_MS not found')
  const ms = Number(tick[1].replaceAll('_', ''))
  if (ms < 500) return result(false, `${ms}ms repaints faster than twice a second`)
  if (ms > 1_500) return result(false, `${ms}ms repaints slower than the eye tracks`)
  return result(true, `${ms}ms`)
})

performance('no layout animation', 3, () => {
  const bad = [/transition:\s*width/, /transition:\s*left/, /transition:\s*margin/, /@keyframes[^{]*\{[^}]*\bwidth\s*:/s]
  for (const pattern of bad) {
    if (pattern.test(CSS)) return result(false, `layout-triggering animation: ${pattern}`)
  }
  if (!/transform:\s*scaleX/.test(SOURCE)) return result(false, 'fill does not use transform: scaleX')
  return result(true, 'compositor-only fill')
})

performance('no redundant renders', 2, () => {
  const guard = /previous\.percent === percent[\s\S]{0,160}?previous\.done === done/.test(SOURCE)
  if (!guard) return result(false, 'setView allocates on every tick')
  return result(true, 'state identity preserved when nothing changed')
})

performance('hidden tab pauses', 2, () => {
  if (!/visibilitychange/.test(SOURCE)) return result(false, 'no visibility listener')
  if (!/document\.hidden/.test(SOURCE)) return result(false, 'never checks document.hidden')
  return result(true, 'stops the ticker while hidden')
})

performance('tick cost stays tiny', 2, () => {
  const realNow = Date.now
  let now = 7_000_000
  Date.now = () => now
  try {
    const todos = Array.from({ length: 12 }, (_, i) => ({ status: i < 3 ? 'completed' : 'pending' }))
    const runtime = mount({
      ...idleProps,
      useSession: session({ running: true }),
      useProjection: (key) => (key === 'todos' ? todos : undefined),
      t: label,
    })
    runtime.render()
    const started = process.hrtime.bigint()
    for (let i = 0; i < 2_000; i += 1) {
      now += 1_000
      runtime.tick()
    }
    const ms = Number(process.hrtime.bigint() - started) / 1e6
    runtime.unmount()
    if (ms > 400) return result(false, `${ms.toFixed(1)}ms for 2000 ticks (${(ms / 2).toFixed(3)}ms/tick)`)
    return result(true, `${(ms / 2).toFixed(3)}ms per tick over 2000 ticks`)
  } finally {
    Date.now = realNow
  }
})

/* ─────────────────────────── a11y (10) ─────────────────────────── */

const a11y = dimension('a11y', 10)

a11y('determinate semantics', 4, () => {
  const node = mount({ ...idleProps, useSession: session({ running: true }), t: label }).render()
  const p = node?.props ?? {}
  if (p.role !== 'progressbar') return result(false, 'role')
  if (p['aria-valuemin'] !== 0 || p['aria-valuemax'] !== 100) return result(false, 'range')
  if (typeof p['aria-valuenow'] !== 'number') return result(false, 'valuenow')
  if (typeof p['aria-valuetext'] !== 'string' || p['aria-valuetext'] === '') return result(false, 'valuetext')
  return result(true, 'role + range + now + text')
})

a11y('indeterminate semantics', 3, () => {
  const node = mount({ ...idleProps, useSession: session({ running: true, awaitingFirstTurn: true }), t: label }).render()
  const p = node?.props ?? {}
  if (p.role !== 'progressbar') return result(false, 'role')
  if (p['aria-valuenow'] !== undefined) return result(false, 'indeterminate exposes valuenow')
  if (typeof p['aria-valuetext'] !== 'string') return result(false, 'valuetext missing')
  return result(true, 'no valuenow, text present')
})

a11y('reduced motion honoured', 3, () => {
  if (!/@media \(prefers-reduced-motion: reduce\)/.test(CSS)) return result(false, 'no reduced-motion block')
  const block = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion'))
  if (!/animation:\s*none/.test(block) || !/transition:\s*none/.test(block)) return result(false, 'motion not fully disabled')
  return result(true, 'animation + transition off')
})

/* ─────────────────────────── i18n (10) ─────────────────────────── */

const i18n = dimension('i18n', 10)

function dictionaries() {
  const runtime = mount(idleProps)
  runtime.unmount()
  return runtime.dictionaries[0]?.dict ?? {}
}

i18n('key parity', 3, () => {
  const { zh, en } = dictionaries()
  const a = Object.keys(zh).sort()
  const b = Object.keys(en).sort()
  if (a.join() !== b.join()) return result(false, 'zh/en key sets differ')
  for (const key of a) {
    const pa = (zh[key].match(/\{[a-z]+\}/g) ?? []).sort().join()
    const pb = (en[key].match(/\{[a-z]+\}/g) ?? []).sort().join()
    if (pa !== pb) return result(false, `placeholder mismatch on ${key}`)
  }
  return result(true, `${a.length} keys, placeholders aligned`)
})

i18n('every used key is defined', 3, () => {
  const { zh } = dictionaries()
  const used = new Set([...SOURCE.matchAll(/\bt(?:Fn)?\('([a-z]+\.[a-z.]+)'/g)].map((m) => m[1]))
  const missing = [...used].filter((key) => zh[key] === undefined)
  if (missing.length > 0) return result(false, `undefined keys: ${missing.join(', ')}`)
  const unused = Object.keys(zh).filter((key) => !used.has(key))
  if (unused.length > 0) return result(false, `unused keys: ${unused.join(', ')}`)
  return result(true, `${used.size} keys used and defined`)
})

i18n('no hardcoded copy', 2, () => {
  const zhStart = SOURCE.indexOf('const zh = {')
  const enStart = SOURCE.indexOf('const en = {')
  const enEnd = SOURCE.indexOf('const ETA_STORE', enStart)
  const code = SOURCE.slice(0, zhStart) + SOURCE.slice(enEnd)
  const stripped = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  const cjk = stripped.match(/[\u4e00-\u9fff]+/g) ?? []
  if (cjk.length > 0) return result(false, `user-visible Chinese outside the dictionaries: ${cjk.slice(0, 3).join(' ')}`)
  const literal = /(?:label|title)\s*[:=]\s*'(?!progress\.)[^']*[A-Za-z]{4,} [A-Za-z]{3,}'/.exec(stripped)
  if (literal !== null) return result(false, `hardcoded label: ${literal[0]}`)
  return result(true, 'every string goes through the dictionaries')
})

i18n('locale metadata', 2, () => {
  for (const locale of ['zh', 'en']) {
    const file = `locale/${locale}.json`
    if (!has(file)) return result(false, `${file} missing`)
    const data = readJson(file)
    if (typeof data.meta?.title !== 'string' || data.meta.title === '') return result(false, `${file} meta.title`)
    if (typeof data.meta?.description !== 'string' || data.meta.description.length < 20) return result(false, `${file} meta.description too short`)
  }
  return result(true, 'zh + en title/description')
})

/* ─────────────────────────── style (5) ─────────────────────────── */

const style = dimension('style', 5)

style('theme tokens only', 3, () => {
  const hex = CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []
  if (hex.length > 0) return result(false, `literal colors in CSS: ${[...new Set(hex)].join(', ')}`)
  const rgba = CSS.match(/rgba?\([^)]*\)/g) ?? []
  if (rgba.length > 0) return result(false, `literal rgb colors in CSS: ${[...new Set(rgba)].join(', ')}`)
  if ((CSS.match(/var\(--dsw-/g) ?? []).length < 4) return result(false, 'fewer than 4 theme tokens used')
  return result(true, 'no literal palette')
})

style('geometry matches the built-in card', 2, () => {
  if (!/--dsh-composer-side-clearance/g.test(CSS)) return result(false, 'composer clearance token unused')
  const insets = (CSS.match(/--dsh-composer-dock-inset/g) ?? []).length
  if (insets < 3) return result(false, `only ${insets} dock-inset references; the built-in card uses 3`)
  if (!/--dsh-composer-card-max-width/.test(CSS)) return result(false, 'max width token unused')
  return result(true, '2 × clearance + 3 × dock inset')
})

/* ─────────────────────────── docs (5) ─────────────────────────── */

const docs = dimension('docs', 5)

docs('readme structure', 2, () => {
  const needed = ['## 它怎么估这个百分比', '## 装 / 卸', '## 改手感', '## 自测', '## 文件']
  const missing = needed.filter((heading) => !README.includes(heading))
  if (missing.length > 0) return result(false, `missing sections: ${missing.join(', ')}`)
  return result(true, 'all sections present')
})

docs('docs match the code', 3, () => {
  const hold = Number(/const HOLD_MS = ([\d_]+)/.exec(SOURCE)?.[1].replaceAll('_', ''))
  const tick = Number(/const TICK_MS = ([\d_]+)/.exec(SOURCE)?.[1].replaceAll('_', ''))
  const preview = read('docs/preview.svg')
  const stated = /(\d+) 秒后自动收起/.exec(README)?.[1]
  if (Number(stated) !== hold / 1000) return result(false, `README says ${stated}s hold, code has ${hold / 1000}s`)
  const previewHold = /(\d+) 秒后自动收起/.exec(preview)?.[1]
  if (Number(previewHold) !== hold / 1000) return result(false, `preview.svg says ${previewHold}s hold, code has ${hold / 1000}s`)
  if (!/(每秒一次|1 ?秒一次|1000 ?毫秒)/.test(README)) return result(false, `README does not state the ${tick}ms cadence`)
  return result(true, 'hold + cadence + preview agree')
})

/* ─────────────────────────── integration (5) ─────────────────────────── */

const integration = dimension('integration', 5)

integration('profile dependency', 2, () => {
  const file = join(PROFILE, 'package.json')
  if (!existsSync(file)) return result(false, `no profile at ${PROFILE}`)
  const profile = JSON.parse(readFileSync(file, 'utf8'))
  const spec = profile.dependencies?.[PKG.name]
  if (typeof spec !== 'string') return result(false, `${PKG.name} is not a profile dependency`)
  if (!spec.startsWith('link:')) return result(false, `installed as ${spec}, expected link:`)
  const target = spec.slice('link:'.length)
  if (resolve(target) !== ROOT) return result(false, `links to ${target}, not this checkout`)
  return result(true, `link:${target}`)
})

integration('bundle enabled', 2, () => {
  const file = join(PROFILE, 'package.json')
  if (!existsSync(file)) return result(false, 'no profile')
  const profile = JSON.parse(readFileSync(file, 'utf8'))
  const bundles = profile.dsh?.profile?.bundles ?? []
  if (!bundles.includes(PKG.name)) return result(false, 'not in dsh.profile.bundles')
  return result(true, `${bundles.length} bundles, ours included`)
})

integration('symlink resolves', 1, () => {
  const link = join(PROFILE, 'node_modules', PKG.name)
  if (!existsSync(link)) return result(false, 'no node_modules entry')
  try {
    if (realpathSync(link) !== ROOT) return result(false, `resolves to ${realpathSync(link)}`)
  } catch (error) {
    return result(false, String(error.message))
  }
  return result(true, 'node_modules/<name> → this checkout')
})

/* ─────────────────────────── run ─────────────────────────── */

let total = 0
let earned = 0
const rows = []
for (const box of checks) {
  let boxEarned = 0
  for (const check of box.checks) {
    let outcome
    try {
      outcome = check.run()
    } catch (error) {
      outcome = result(false, `threw: ${String(error.message ?? error).split('\n')[0]}`)
    }
    if (outcome.ok) boxEarned += check.weight
    total += check.weight
    earned += outcome.ok ? check.weight : 0
    rows.push({ dimension: box.name, id: check.id, weight: check.weight, ok: outcome.ok, detail: outcome.detail })
  }
  if (boxEarned > box.weight) throw new Error(`dimension ${box.name} over-earned`)
}

const score = Math.round((earned / total) * 100)
const byDimension = checks.map((box) => ({
  dimension: box.name,
  earned: rows.filter((row) => row.dimension === box.name && row.ok).reduce((sum, row) => sum + row.weight, 0),
  weight: box.weight,
}))

if (process.argv.includes('--record')) {
  const historyFile = join(ROOT, 'docs/SCORE.md')
  const failures = rows.filter((row) => !row.ok)
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16)
  const line = `| ${stamp} | ${score}/100 | ${failures.length} | ${failures.map((row) => row.id).join('; ') || '—'} |\n`
  if (!existsSync(historyFile)) {
    writeFileSync(historyFile, '| 时间 (UTC) | 分数 | 失败项 | 扣分项 |\n| --- | --- | --- | --- |\n')
  }
  appendFileSync(historyFile, line)
}

if (json) {
  console.log(JSON.stringify({ score, earned, total, byDimension, rows }, null, 2))
} else {
  console.log(`\n  dsh-task-progress · scorecard  ${score}/100  (${earned}/${total} points)\n`)
  for (const dim of byDimension) {
    const failed = rows.filter((row) => row.dimension === dim.dimension && !row.ok)
    const mark = failed.length === 0 ? '✔' : '✖'
    console.log(`  ${mark} ${dim.dimension.padEnd(12)} ${String(dim.earned).padStart(2)}/${String(dim.weight).padEnd(2)}`)
    for (const row of failed) console.log(`      ✖ ${row.id} (−${row.weight}) — ${row.detail}`)
  }
  console.log('')
}
process.exitCode = score >= 85 ? 0 : 1
