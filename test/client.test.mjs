// Offline contract test for the Client half: mimics the browser module loader,
// a minimal React with the three hooks the component uses, and the two Client
// services the plugin injects, then renders the row for the running/idle cases.
//
// Run: node --test test/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Load the client module the way the page does, then expose its factory. */
function loadModule() {
  const loaded = []
  const window = { __ModuleLoader__: { load: (entry) => loaded.push(entry) } }
  // Same realm on purpose: the module is a plain script that only touches
  // `window`, so it can run through Function without a separate realm.
  new Function('window', 'document', SOURCE)(window, undefined)
  assert.equal(loaded.length, 1, 'client.js must register exactly one module')
  return loaded[0]
}

/** Minimal React: createElement plus the hooks the component calls. */
function makeReact() {
  const cleanups = []
  return {
    cleanups,
    createElement(type, props, ...children) {
      const kept = children.filter((c) => c != null)
      const kids = kept.length === 0 ? undefined : kept.length === 1 ? kept[0] : kept
      return { type, props: { ...(props ?? {}), children: kids } }
    },
    useState(init) {
      return [typeof init === 'function' ? init() : init, () => {}]
    },
    useRef(value) {
      return { current: value }
    },
    useEffect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
  }
}

/** A ctx that records effects, dictionaries and slot registrations. */
function makeCtx() {
  const registered = []
  const dictionaries = []
  const ctx = {
    effect(fn) {
      fn()
    },
    locale: { register: (ns, dict) => void dictionaries.push({ ns, dict }) },
    slots: {
      inject: (name, fn) => fn(),
      register: (options, component) => {
        registered.push({ options, component })
        return () => {}
      },
    },
  }
  return { ctx, registered, dictionaries }
}

const moduleEntry = loadModule()
const react = makeReact()
const exported = moduleEntry.factory((id) => {
  assert.equal(id, 'react', 'the client only requires react')
  return react
})

/** Render the row once with the given session running state. */
function render({ running, sessionId = 's1' }) {
  const { ctx, registered } = makeCtx()
  exported.apply(ctx)
  const View = registered[0].component
  const t = (key, params) =>
    params === undefined ? key : `${key}(${Object.values(params).join(',')})`
  const node = View({
    useSession: (selector) => selector({ running }),
    sessionId,
    t,
  })
  // The effect starts a real interval; run its cleanup so the test process exits.
  for (const cleanup of react.cleanups.splice(0)) cleanup()
  return node
}

test('module id matches the package name and exports apply + inject', () => {
  assert.equal(moduleEntry.id, '@local/dsh-task-progress')
  assert.deepEqual(exported.inject, ['slots', 'locale'])
  assert.equal(typeof exported.apply, 'function')
})

test('apply registers dictionaries and the full-width row above the composer', () => {
  const { ctx, registered, dictionaries } = makeCtx()
  exported.apply(ctx)
  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].ns, 'task-progress')
  assert.deepEqual(registered[0].options, {
    name: 'conversation.input.dock',
    id: 'request-progress',
    order: -1,
    locale: 'task-progress',
  })
})

test('idle session renders nothing at all', () => {
  assert.equal(render({ running: false }), null)
})

test('running session renders one bar with a labelled estimate', () => {
  const node = render({ running: true })
  assert.equal(node.type, 'div')
  assert.equal(node.props.role, 'progressbar')
  assert.equal(node.props['aria-valuemin'], 0)
  assert.equal(node.props['aria-valuemax'], 100)
  assert.ok(node.props['aria-valuenow'] >= 1 && node.props['aria-valuenow'] <= 97)
  assert.match(node.props['aria-valuetext'], /^progress\.approx\(\d+\)$/)
  const track = node.props.children[0]
  assert.equal(track.type, 'span')
  assert.match(track.props.children.props.style.width, /^\d+%$/)
  assert.equal(node.props.children[1].props.children, node.props['aria-valuetext'])
})

test('estimate starts low, reaches the half-way mark on time, never shows 100 while running', () => {
  const { estimate } = exported.__test
  assert.equal(estimate(0, 40_000), 1, 'a just-started turn shows a small number, not 0')
  assert.equal(estimate(20_000, 40_000), 50, 'half the expected duration is 50%')
  const atEta = estimate(40_000, 40_000)
  assert.ok(atEta > 70 && atEta < 90, `expected ~76% at the expected duration, got ${atEta}`)
  assert.ok(estimate(120_000, 40_000) <= 97)
  assert.equal(estimate(10_000_000, 40_000), 97, 'a long turn keeps creeping but stops at 97')
  // Monotonic over a long run of samples.
  let previous = 0
  for (let ms = 0; ms <= 600_000; ms += 5_000) {
    const value = estimate(ms, 40_000)
    assert.ok(value >= previous, `estimate went backwards at ${ms}ms`)
    previous = value
  }
})

test('learn folds measured turns into a bounded per-session average', () => {
  const { learn, etaOf, etas } = exported.__test
  etas.clear()
  assert.equal(etaOf('fresh'), 40_000, 'unknown session uses the first guess')
  learn('a', 20_000)
  assert.equal(etaOf('a'), 20_000, 'first measured turn becomes the average')
  learn('a', 40_000)
  assert.equal(etaOf('a'), 28_000, '0.6 * 20000 + 0.4 * 40000')
  learn('d', 1_000)
  assert.equal(etaOf('d'), 8_000, 'very quick turns clamp to the floor')
  learn('b', 50)
  assert.equal(etaOf('b'), 40_000, 'too-short turns are ignored')
  learn('c', 999_999)
  assert.equal(etaOf('c'), 600_000, 'the average is clamped')
})
