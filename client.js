/**
 * Client half of the request-progress bundle (Harness Web UI).
 *
 * Shows one slim bar above the composer while the agent is working on your
 * request: "约 42%". The number is an estimate, not a measurement — an agent
 * turn has no known total amount of work, so the plugin estimates from elapsed
 * time against the session's own average turn duration and re-learns that
 * average after every turn. Nothing is shown while the agent is idle.
 *
 * Deliberately independent of task lists: no checklist, no item names, no
 * per-item status. Just the request's progress.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-task-progress',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    /** Dictionary namespace; also the `locale` field of the slot registration. */
    const NS = 'task-progress'
    /**
     * Slot that stacks full-width rows above the composer card. A full-width row
     * cannot be squeezed out by the pills in the dock row, so the bar stays
     * visible on a phone as well as on Windows.
     */
    const SLOT = 'conversation.input.dock'
    /** How long the finished state stays on screen after a turn ends. */
    const HOLD_MS = 4_000
    /** First guess for a session with no measured turns yet. */
    const ETA_DEFAULT = 40_000
    const ETA_MIN = 8_000
    const ETA_MAX = 600_000

    const zh = {
      'progress.approx': '约 {percent}%',
      'progress.done': '完成',
    }
    const en = {
      'progress.approx': '~{percent}%',
      'progress.done': 'Done',
    }

    /**
     * Per-session average turn duration in ms. Module memory only: it survives
     * turns but resets with the page, which is exactly the intended lifetime.
     */
    const etas = new Map()

    /**
     * Fold one finished turn into the session's average.
     *
     * @param sessionId - session the turn belonged to.
     * @param durationMs - measured wall-clock duration.
     */
    function learn(sessionId, durationMs) {
      if (!Number.isFinite(durationMs) || durationMs < 500) return
      const previous = etas.get(sessionId)
      const next = previous === undefined ? durationMs : previous * 0.6 + durationMs * 0.4
      etas.set(sessionId, Math.min(ETA_MAX, Math.max(ETA_MIN, next)))
    }

    /**
     * Average turn duration for a session, or the first guess.
     *
     * @param sessionId - session key.
     */
    function etaOf(sessionId) {
      return etas.get(sessionId) ?? ETA_DEFAULT
    }

    /**
     * Estimated completion of a running turn.
     *
     * Linear up to the half-way mark, then decelerating: a turn that runs longer
     * than expected keeps creeping forward instead of freezing on one number.
     * Never returns 100 while running; the finished state is the real signal.
     *
     * @param elapsedMs - time since the turn started.
     * @param etaMs - expected total duration.
     */
    function estimate(elapsedMs, etaMs) {
      const ratio = Math.max(0, elapsedMs) / Math.max(1000, etaMs)
      if (ratio <= 0.5) return Math.max(1, Math.min(97, Math.round(ratio * 100)))
      return Math.min(97, Math.round(50 + 47 * (1 - Math.exp(-(ratio - 0.5) * 1.6))))
    }

    /**
     * One bar + label row.
     *
     * @param percent - 0..100 completion guess.
     * @param label - text beside the bar.
     * @param complete - finished style.
     */
    function bar(percent, label, complete) {
      return h(
        'div',
        {
          className: complete ? 'dsh-rp is-done' : 'dsh-rp',
          role: 'progressbar',
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': percent,
          'aria-valuetext': label,
          title: label,
        },
        h(
          'span',
          { className: 'dsh-rp-track', 'aria-hidden': true },
          h('span', { className: 'dsh-rp-fill', style: { width: `${percent}%` } }),
        ),
        h('span', { className: 'dsh-rp-label' }, label),
      )
    }

    /**
     * The dock entry: one row while the agent works, nothing otherwise.
     *
     * @param props - session-scoped slot props: `{ useSession, sessionId, t }`.
     */
    function RequestProgress({ useSession, sessionId, t }) {
      const running = useSession((snapshot) => snapshot.running === true)
      const [version, setVersion] = useState(0)
      const startRef = useRef(0)
      const doneRef = useRef(0)
      void version // re-render tick: the bar advances while the turn runs

      useEffect(() => {
        if (running) {
          if (startRef.current === 0) startRef.current = Date.now()
          const tick = setInterval(() => setVersion((n) => n + 1), 500)
          return () => clearInterval(tick)
        }
        if (startRef.current !== 0) {
          learn(sessionId, Date.now() - startRef.current)
          startRef.current = 0
          doneRef.current = Date.now()
          setVersion((n) => n + 1)
          const hold = setTimeout(() => setVersion((n) => n + 1), HOLD_MS)
          return () => clearTimeout(hold)
        }
        return undefined
      }, [running, sessionId])

      if (running) {
        const elapsed = startRef.current === 0 ? 0 : Date.now() - startRef.current
        const percent = estimate(elapsed, etaOf(sessionId))
        return bar(percent, t('progress.approx', { percent }), false)
      }
      if (doneRef.current !== 0 && Date.now() - doneRef.current < HOLD_MS) {
        return bar(100, t('progress.done'), true)
      }
      return null
    }

    /**
     * Colors come from theme tokens only: no literal palette, so light/dark and
     * every host accent switch with the app instead of against it.
     */
    const style = `
.dsh-rp {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: calc(100% - 2 * var(--dsh-composer-side-clearance, 0px) - 4 * var(--dsh-composer-dock-inset, 0px));
  max-width: calc(var(--dsh-composer-card-max-width, 720px) - 4 * var(--dsh-composer-dock-inset, 0px));
  margin: 0 auto;
  padding: 0 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
  user-select: none;
}
.dsh-rp-track {
  position: relative;
  flex: none;
  width: 120px;
  height: 4px;
  border-radius: 2px;
  background: var(--dsw-alias-border-l1);
  overflow: hidden;
}
.dsh-rp-fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--dsw-alias-brand-primary);
  transition: width .4s ease;
}
.dsh-rp.is-done .dsh-rp-fill {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-rp-label {
  flex: none;
  font-variant-numeric: tabular-nums;
}
@media (max-width: 420px) {
  .dsh-rp-track { width: 88px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-rp-fill { transition: none; }
}
`

    const inject = ['slots', 'locale']

    /**
     * Register the stylesheet, the dictionaries and the dock entry.
     *
     * @param ctx - Client root context.
     */
    function apply(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {}
        const node = document.createElement('style')
        node.id = 'dsh-task-progress-style'
        node.textContent = style
        document.head.append(node)
        return () => {
          node.remove()
        }
      }, 'task-progress: stylesheet')

      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'task-progress: dictionaries')

      // order -1 keeps the bar above the built-in todo card (order 0) and the
      // goal / queue cards, so it reads as the request's own progress row.
      ctx.slots.inject(SLOT, () =>
        ctx.slots.register(
          { name: SLOT, id: 'request-progress', order: -1, locale: NS },
          RequestProgress,
        ),
      )
    }

    // The loader only reads `inject` and `apply`; the extras exist so the
    // contract test can pin the estimation math without a browser.
    return { inject, apply, __test: { estimate, learn, etaOf, etas } }
  },
})
