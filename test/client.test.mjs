// Offline contract test for the Client half: mimics the browser module loader,
// a minimal React with the hooks the component uses, and the two Client
// services the plugin injects, then renders the row for the idle / running /
// waiting / todo / done cases and pins the estimation math.
//
// Run: node --test test/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/**
 * Minimal hook runtime: one slot per hook position, dependencies compared
 * shallowly, cleanups run before the next commit — the subset of React's
 * effect/state contract this component needs.
 */
class Hooks {
  constructor() {
    this.slots = []
    this.index = 0
    this.dirty = false
  }

  useState(initial) {
    const i = this.index++
    if (this.slots[i] === undefined) this.slots[i] = { value: initial }
    const slot = this.slots[i]
    return [
      slot.value,
      (next) => {
        slot.value = typeof next === 'function' ? next(slot.value) : next
        this.dirty = true
      },
    ]
  }

  useRef(initial) {
    const i = this.index++
    if (this.slots[i] === undefined) this.slots[i] = { current: initial }
    return this.slots[i]
  }

  useEffect(fn, deps) {
    const i = this.index++
    const previous = this.slots[i]
    const changed = previous === undefined
      || deps === undefined
      || previous.deps === undefined
      || deps.length !== previous.deps.length
      || deps.some((value, k) => !Object.is(value, previous.deps[k]))
    this.slots[i] = { deps, fn, cleanup: previous?.cleanup, run: changed }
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
    for (const slot of this.slots) {
      if (typeof slot?.cleanup === 'function') slot.cleanup()
    }
  }
}

/** Load client.js the way the page does and hand back the module entry. */
function loadModule(doc = undefined) {
  const loaded = []
  const window = { __ModuleLoader__: { load: (entry) => loaded.push(entry) } }
  new Function('window', 'document', SOURCE)(window, doc)
  assert.equal(loaded.length, 1, 'client.js must register exactly one module')
  return loaded[0]
}

/** Evaluate the bundle with a stub React and return its exported internals. */
function pure() {
  const stub = { createElement: () => null, useEffect: () => {}, useRef: () => ({}), useState: () => [0, () => {}] }
  return loadModule().factory((name) => {
    assert.equal(name, 'react', 'the bundle may only require react')
    return stub
  }).__test
}

/** Render the entry under test with a fresh hook runtime. */
function mount(props, doc) {
  const entry = loadModule(doc)
  const hooks = new Hooks()
  const React = {
    createElement: (type, elementProps, ...children) => ({ type, props: { ...elementProps, children } }),
    useState: (initial) => hooks.useState(initial),
    useRef: (initial) => hooks.useRef(initial),
    useEffect: (fn, deps) => hooks.useEffect(fn, deps),
  }
  const module = entry.factory((name) => {
    assert.equal(name, 'react', 'the bundle may only require react')
    return React
  })

  const registered = []
  const dictionaries = []
  const disposers = []
  const ctx = {
    effect: (fn) => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    locale: { register: (ns, dict) => void dictionaries.push({ ns, dict }) },
    slots: {
      inject: (name, fn) => fn(),
      register: (options, component) => void registered.push({ options, component }),
    },
  }
  module.apply(ctx)

  return {
    module,
    options: registered[0].options,
    dictionaries,
    disposers,
    props,
    /** Render, run the effects the render scheduled, and settle the result. */
    settle(limit = 4) {
      hooks.dirty = false
      let node
      for (let n = 0; n < limit; n += 1) {
        hooks.index = 0
        node = registered[0].component(this.props)
        hooks.commit()
        if (!hooks.dirty) break
      }
      return node
    },
    unmount() {
      hooks.unmount()
    },
  }
}

const idle = { useSession: () => false, useProjection: () => undefined, sessionId: 's1' }
const label = (key, params) => (params === undefined ? key : `${key}(${Object.values(params).join(',')})`)
const session = (flags) => (selector) => selector(flags)

test('the bundle registers one module with the expected id, inject and exports', () => {
  const entry = loadModule()
  assert.equal(entry.id, '@local/dsh-task-progress')
  const module = entry.factory(pureReact())
  assert.deepEqual(module.inject, ['slots', 'locale'])
  assert.equal(typeof module.apply, 'function')
  assert.equal(typeof module.__test.estimate, 'function')
})

function pureReact() {
  return () => ({ createElement: () => null, useEffect: () => {}, useRef: () => ({}), useState: () => [0, () => {}] })
}

test('the slot registration carries the dock name, order and namespace', () => {
  const runtime = mount(idle)
  assert.equal(runtime.options.name, 'conversation.input.dock')
  assert.equal(runtime.options.id, 'request-progress')
  assert.equal(runtime.options.order, -1, 'above the built-in todo card (order 0)')
  assert.equal(runtime.options.locale, 'task-progress')
  assert.equal(runtime.dictionaries.length, 1)
  const { zh, en } = runtime.dictionaries[0].dict
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), 'both dictionaries cover the same keys')
  runtime.unmount()
})

test('the stylesheet is injected once and removed on dispose', () => {
  const nodes = []
  const doc = {
    head: { append: (node) => void nodes.push(node) },
    createElement: (tag) => ({
      tag,
      id: '',
      textContent: '',
      remove() {
        const index = nodes.indexOf(this)
        if (index >= 0) nodes.splice(index, 1)
      },
    }),
    getElementById: (id) => nodes.find((node) => node.id === id) ?? null,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const runtime = mount(idle, doc)
  assert.equal(nodes.length, 1, 'exactly one <style> element')
  assert.equal(nodes[0].id, 'dsh-task-progress-style')
  assert.match(nodes[0].textContent, /\.dsh-rp\b/)
  for (const dispose of runtime.disposers) dispose()
  assert.equal(nodes.length, 0, 'dispose removes the sheet')
  runtime.unmount()
})

test('an idle session renders nothing at all', () => {
  const runtime = mount(idle)
  assert.equal(runtime.settle(), null)
  runtime.unmount()
})

test('a running turn renders one determinate progressbar with a label', () => {
  const runtime = mount({ ...idle, useSession: session({ running: true }), t: label })
  const node = runtime.settle()
  assert.equal(node.props.role, 'progressbar')
  assert.equal(node.props.className, 'dsh-rp is-running')
  assert.equal(typeof node.props['aria-valuenow'], 'number')
  assert.ok(node.props['aria-valuenow'] >= 1 && node.props['aria-valuenow'] <= 97)
  assert.match(node.props['aria-valuetext'], /^progress\.approx\(\d+\)$/)
  runtime.unmount()
})

test('a waiting turn is indeterminate: no aria-valuenow, preparing label', () => {
  const runtime = mount({
    ...idle,
    useSession: session({ running: true, awaitingFirstTurn: true }),
    t: label,
  })
  const node = runtime.settle()
  assert.equal(node.props.className, 'dsh-rp is-waiting')
  assert.equal(node.props['aria-valuenow'], undefined)
  assert.equal(node.props['aria-valuetext'], 'progress.preparing')
  runtime.unmount()
})

test('a todo list drives the number and adds the done/total count', () => {
  const runtime = mount({
    ...idle,
    useSession: session({ running: true }),
    useProjection: (key) => (key === 'todos'
      ? [
        { content: 'a', status: 'completed' },
        { content: 'b', status: 'in_progress' },
        { content: 'c', status: 'pending' },
        { content: 'd', status: 'pending' },
      ]
      : undefined),
    t: (key, params) => (params === undefined ? key : Object.values(params).join('/')),
  })
  const node = runtime.settle()
  assert.match(node.props['aria-valuetext'], /1\/4$/, 'the count reads done/total')
  assert.equal(node.props['aria-valuenow'], 29, '75% list (38%) + 25% clock (1%)')
  runtime.unmount()
})

test('a finished list left over from the last turn is not trusted', () => {
  const stale = [
    { content: 'a', status: 'completed' },
    { content: 'b', status: 'completed' },
  ]
  const runtime = mount({
    ...idle,
    useSession: session({ running: true }),
    useProjection: (key) => (key === 'todos' ? stale : undefined),
    t: (key, params) => (params === undefined ? key : Object.values(params).join('/')),
  })
  const node = runtime.settle()
  assert.equal(node.props['aria-valuenow'], 1, 'falls back to the clock, not 97%')
  assert.doesNotMatch(node.props['aria-valuetext'], /\//, 'no stale 2/2 count')
  runtime.unmount()
})

test('a finished turn flashes 100 and learns its duration', () => {
  const realNow = Date.now
  let now = 1_000_000
  Date.now = () => now
  try {
    // A real turn: idle, then running, then finished.
    const props = { ...idle, useSession: session({ running: false }), t: label }
    const runtime = mount(props)
    assert.equal(runtime.settle(), null, 'idle first')

    runtime.props = { ...props, useSession: session({ running: true }) }
    const running = runtime.settle()
    assert.ok(running.props['aria-valuenow'] >= 1)

    now += 20_000
    runtime.props = { ...props, useSession: session({ running: false }) }
    const node = runtime.settle()
    assert.equal(node.props.className, 'dsh-rp is-done')
    assert.equal(node.props['aria-valuenow'], 100)
    assert.equal(node.props['aria-valuetext'], 'progress.done')
    assert.equal(runtime.module.__test.etaOf('s1'), 20_000, 'the turn duration is learned')
    runtime.unmount()
  } finally {
    Date.now = realNow
  }
})

test('switching Sessions keeps the clock of a turn that started elsewhere', () => {
  const realNow = Date.now
  let now = 2_000_000
  Date.now = () => now
  try {
    const sessions = (flags) => (selector) => selector({
      byId: {
        a: { running: flags.a === true },
        b: { running: flags.b === true },
      },
    })
    // Watching Session A, while B is already running in the background.
    const props = {
      ...idle,
      sessionId: 'a',
      useSession: session({ running: true }),
      useSessions: sessions({ a: true, b: true }),
      t: label,
    }
    const runtime = mount(props)
    assert.ok(runtime.settle() !== null)

    now += 30_000
    // Switch to B: the row remaps, but the tracker has been counting B since
    // the first snapshot, so the bar picks up 30s in, not at 1%.
    runtime.props = { ...props, sessionId: 'b' }
    const node = runtime.settle()
    const value = node?.props?.['aria-valuenow'] ?? 0
    assert.ok(value > 20, `B resumed at ${value}% after a 30s switch`)
    runtime.unmount()
  } finally {
    Date.now = realNow
  }
})

test('the time curve rises monotonically and never claims completion', () => {
  const { estimate } = pure()
  let previous = 0
  for (const elapsed of [0, 5_000, 22_500, 45_000, 90_000, 300_000, 3_600_000]) {
    const value = estimate(elapsed, 45_000)
    assert.ok(value >= previous, `monotonic at ${elapsed}`)
    assert.ok(value >= 1 && value <= 97, `bounds at ${elapsed}`)
    previous = value
  }
  assert.ok(estimate(22_500, 45_000) >= 50, 'half the ETA is already past half')
  assert.ok(estimate(45_000, 45_000) >= 75, 'the ETA reads as most of the way')
})

test('todos count completed fully and the running item half', () => {
  const { todoProgress, blend } = pure()
  assert.equal(todoProgress(null), null)
  assert.equal(todoProgress([]), null)
  const state = todoProgress([
    { status: 'completed' }, { status: 'in_progress' }, { status: 'pending' }, { status: 'pending' },
  ])
  assert.deepEqual(state, { percent: 38, done: 1, active: 1, total: 4 })
  assert.equal(blend(10, null), 10, 'no list, the clock alone decides')
  assert.equal(blend(10, { percent: 100 }), 78, '75% list + 25% clock')
})

test('the clock is locale-neutral m:ss and guards bad input', () => {
  const { clock } = pure()
  assert.equal(clock(0), '0:00')
  assert.equal(clock(9_400), '0:09')
  assert.equal(clock(65_000), '1:05')
  assert.equal(clock(600_000), '10:00')
  for (const value of [NaN, Infinity, -Infinity, -1_000]) {
    assert.match(clock(value), /^\d+:\d{2}$/, `clock(${value}) must stay renderable`)
  }
})

test('the parked turn start survives a switch and a reload, but not a crash', () => {
  const realNow = Date.now
  let now = 30_000_000
  Date.now = () => now
  const store = new Map()
  globalThis.sessionStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => void store.set(key, String(value)),
    removeItem: (key) => void store.delete(key),
  }
  const KEY = 'dsh-task-progress.turn.v2'
  try {
    const { saveTurn, readTurn, clearTurn } = pure()
    assert.equal(readTurn('s1'), 0, 'nothing parked yet')

    // Same page load: a parked turn stays trustworthy — this is the Session
    // switch case, where the row may be gone for minutes.
    saveTurn('s1', now)
    assert.equal(readTurn('s1'), now, 'fresh record resumes')
    assert.equal(readTurn('s2'), 0, 'another session does not resume')
    now += 10 * 60_000
    assert.equal(readTurn('s1'), now - 10 * 60_000, 'same page keeps the clock')

    // Another page load: only a fresh heartbeat vouches for the turn.
    const other = (updatedAt) => JSON.stringify({
      s3: { startedAt: now - 60_000, updatedAt, pageId: 'previous-page' },
    })
    store.set(KEY, other(now - 10 * 60_000))
    assert.equal(readTurn('s3'), 0, 'a record without a heartbeat is ignored')
    store.set(KEY, other(now - 5_000))
    assert.equal(readTurn('s3'), now - 60_000, 'a fresh heartbeat resumes the turn')

    saveTurn('s1', now)
    clearTurn('s1')
    assert.equal(readTurn('s1'), 0, 'clearing forgets that session only')
    saveTurn('s1', now)
    saveTurn('s4', now)
    clearTurn()
    assert.equal(readTurn('s1') + readTurn('s4'), 0, 'clearing without a key forgets all')
  } finally {
    Date.now = realNow
    delete globalThis.sessionStorage
  }
})

test('learning clamps averages and ignores noise', () => {
  const { learn, etaOf } = pure()
  assert.equal(etaOf('fresh'), 45_000, 'first guess')
  learn('a', 20_000)
  learn('a', 40_000)
  assert.equal(etaOf('a'), 30_000, '0.5 * 20000 + 0.5 * 40000')
  learn('d', 1_000)
  assert.equal(etaOf('d'), 6_000, 'very quick turns clamp to the floor')
  learn('b', 50)
  assert.equal(etaOf('b'), 45_000, 'too-short turns are ignored')
  learn('c', 9_999_999)
  assert.equal(etaOf('c'), 900_000, 'the average is clamped')
})
