# Changelog

## 0.2.2 — 2026-12-07

Hardening release after an external review of the 0.2.1 bundle.

### Fixed

- A completion flash no longer follows the user into another Session: the “完成” row is
  bound to the Session that produced it, and a Session switch during the 3 second hold
  clears it.
- A guessed turn start (a turn already running at page load) is no longer promoted to an
  exact sample when the user switches into that Session. `exact` is now persisted and read
  back, so a guess can never teach the average.
- Running Sessions are heartbeated from the plugin instead of from the mounted row, so a
  turn that starts in a background Session can still be resumed after a reload.
- The stale “all done” todo list is detected by content fingerprint, not by array identity;
  projection rebuilds no longer make a leftover list look like this turn's progress.
- Failed turns (an agent error) are no longer learned into the average turn duration.
- First paint no longer shows a stale percentage from the previous Session; it shows the
  honest indeterminate state until the first tick.
- Mounting in a hidden tab no longer starts the one-second repaint timer.
- A missing `t` function now falls back to the built-in dictionary with interpolation
  instead of rendering raw `progress.*` keys.
- The row width and padding now use the same two dock insets as the built-in composer card.
- RTL layouts grow the bar from the right edge and mirror the sweep animation.

### Changed

- `engines.dsh` raised to `>=0.2.2-rc.5`, the version the client contract was verified on.
- `files` now ships `test`; package metadata gained `author`, `repository`, `homepage`,
  `bugs` and a `./package.json` export.
- The scorecard was rewritten as a hermetic, behaviour-driven check suite: it executes the
  real `client.js` through the shared test harness and no longer reads local profile state.
  Mutation testing is recorded in `docs/SCORE.md`.
- Added `ci/verify.sh`, a one-command CI entry that runs the tests and the scorecard.
- Added user-facing detail documents and localized `meta.detail` links.

## 0.2.1 — 2026-12-07

- Fix the cross-Session progress reset: turn accounting is per Session, fed by the global
  `sessions` snapshot, with a 30 second heartbeat and `pagehide` persistence.
- Fix the stale leftover todo list, width alignment, and the 4s/3s preview text.

## 0.2.0 — 2026-12-07

- Rebuild for DeepSeek Harness 0.2.2-rc.5: todo-aware progress, reload resume, session
  average learning, 100-point scorecard.

## 0.1.0 — 2026-12-05

- First release: a time-based progress row above the composer.
