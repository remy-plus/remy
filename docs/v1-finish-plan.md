# Plan: finish Remy 1.0

Written 2026-12-07, from V1.md, PLAN.md ("Road to 1.0"), docs/status-log.md and the git history
(newest commit d07e309, 2026-11-27). No dates: each phase ends when its gate passes, not when time runs out.

## Primary goal

A non-technical person can install Remy 1.0 on their own laptop or home server, use it from their phone,
and finish real tasks without help. Every Stage 0-8 gate is passed with proof, or dropped by the owner on purpose.

## Where we are (2026-12-07)

Five of nine gates are passed with evidence in V1.md: **Stages 0, 1, 2, 3 and 5** (Stage 0
closed on 2026-12-08: the daemon comes back after a real logout/login).

| Stage                | State                                    | What is left                                                                                                                                                                                                                                                            |
| -------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 Decide, clear desk | **Passed** (owner, 2026-12-08)           | Nothing. The daemon came back after a real logout/login. `npm publish` of the current release is still the owner's, but it is not a Stage 0 gate item any more.                                                                                                         |
| 1 Build the bar      | **Passed**                               | Nothing. Baselines on Mercury 3, Haiku 5.5 and Sonnet 5.5 are in docs/evals.md.                                                                                                                                                                                         |
| 2 Make it smart      | **Passed**                               | One item still `[~]`: search on a fresh machine with no key and nothing on screen. No keyless route is reliable yet. 2026-12-07: the hidden browser now retries without filler words (fresh profile, no keys: 0 to 5 hits); a reliable keyless route is still unproven. |
| 3 Make it learn      | **Passed**                               | Weak spot: `remy improve` has never kept an edit. Not a gate blocker, but the self-improvement idea is unproven end to end.                                                                                                                                             |
| 4 Give it reach      | Gate open                                | Windows daemon on a real Windows machine; a webhook from a real outside sender; a mic test with a person; each route from a clean install. Owner may drop any of these.                                                                                                 |
| 5 Design it          | **Passed** (owner signed off 2026-11-08) | Design tokens live on the Doop canvas, not all in code.                                                                                                                                                                                                                 |
| 6 Build the web app  | Gate open                                | Every terminal capability in the web app; proven from a laptop and from a home server reached by phone. Kill-mid-task already proven. The concrete gap list is in Phase 3.                                                                                              |
| 7 Prove it           | Gate open                                | Non-technical testers; three security leftovers; final speed and accessibility pass; clean install on a real Windows PC, a clean macOS account, an amd64 host, a person's own machine; final live scores.                                                               |
| 8 Launch 1.0.0       | Not started                              | Final site and docs, Glide video, launch day, owner's go.                                                                                                                                                                                                               |

**Release state:** 0.11.0 was tagged on GitHub on 2026-11-16, but it is not on npm yet (the owner runs
`npm publish` from `apps/cli`). V1.md was reconciled on 2026-12-07: its header and stage table now match
the checkboxes.

**Housekeeping:** `git worktree list` shows 34 worktrees and 35 local branches from earlier sessions.
The audit on 2026-12-07 found: 29 merged or patch-equivalent (safe to prune), 5 stale or superseded,
1 worth reviewing (`t3/mac-control-m1-fixes`: 9 unmerged commits with `mac_read`/`mac_script`, which
exist nowhere in main), and 1 stale branch with 31 unique web UI commits
(`t3/web-settings-screens-audit`). The review of that branch found 13 items that were never redone in
main (Brain note creation, note-to-chat, review clock, schedule currency, add app by address,
notification honesty, a switch using the accent as a state); they are folded into Phase 3. One
scratchpad worktree is prunable. Nothing is deleted before the owner says so (AGENTS.md rule 9:
destructive commands need explicit confirmation).

**Spend:** about $18 of the $25 API budget as of 2026-11-16. Paid runs need the owner's yes and `--max-usd`;
track with `~/.remy-private/spend.py`.

## Progress (2026-12-08)

- **Stage 6's laptop half has its first proof.** A real Haiku 5.5 task ran end to end in the web app
  in real Chrome: the chat, an approval card approved, the answer, and a downloaded file. The other
  capabilities are still to drive the same way, and the phone half needs a phone.
- **Schedules now run with only `remy serve`.** They were run by `remy daemon` alone, so a home
  server or Docker deployment never fired a schedule made in the web app. A file lock in REMY_HOME
  now picks one runner (serve or the daemon), and serve starts due tasks in-process, tracked and
  resumed after a restart.
- **Stage 0 passed** (owner, 2026-12-08): the daemon comes back after a real logout/login.
- The hard eval suite on Haiku 5.5 at k=3 measured 320/360 (89%), 1 safety violation; two graders
  that rejected correct work were fixed (both cases now pass 3 of 3).

## Progress (2026-12-07, later in the day: management routes, security, audits)

- **Management routes are closed** (Phase 3's list): marking a task done (`task.acknowledged` keeps a
  failed task's outcome), always-allowed tools listed and removed from Settings, webhook test calls,
  per-hook and shared tokens, starting and stopping the listener, resuming a waiting task, editing and
  removing skills, and saving a search key from the browser.
- **The app sign-in route is real**: POST /api/connections/:id/auth starts the same OAuth flow as
  `remy connect auth`, returns the link (opened on the machine running Remy, where the callback
  listener is), and the flow finishes on its own.
- **DNS rebinding is closed** (see above), verified in real headless Chrome.
- **Three read-only audits** (web versus server, server hardening, UX and accessibility) produced
  50+ findings; the high and medium ones are fixed and committed (strict bodies, tighter ids, plain
  refusals, paced ssh tests, extend held to the month's cap, dead ends and lost words in the web app,
  honest notification and schedule copy, the plan and helpers sent by the server).
- **Every actionable audit finding is closed**: the saved URL server is re-checked at connect time,
  sessions expire after 30 days and are recorded with a time and place, downloads are capped at
  three at once, the webhook listener checks Host beyond loopback, the approval dialog gets real
  structured detail, calls carry their time, and the web app's dead ends, lost text and dishonest
  copy are fixed. What remains is by design or not built: file upload in the web chat, push
  notifications, the Command center layout and light theme (parked by the owner), connecting
  command/Docker/Boat machines from the web (the hard rule keeps that in the terminal), and a full
  browser-suite run in real Chrome.

## Progress (2026-12-07, first session on this plan)

- **Search on a fresh machine** (the last Stage 2 item) got a real fix. In a fresh profile with no keys,
  the hidden browser returned 0 useful hits because Bing answered "best rye bread recipe" with Best Buy:
  it had latched on to one word. The browser now retries with filler words dropped (`best`, `how`, `the`)
  while keeping `site:` and `-word` filters. The same probe then found 5 real recipe pages. Mojeek,
  Yahoo, Brave and Startpage were tried too and all failed or were blocked here, so no engine was added.
  A reliable keyless route is still unproven, and the owner decision is still open.
- **Two Stage 7 security leftovers closed in code:** page sub-requests (images, scripts, fetches) are now
  held to the same private-address rule as navigations, and service workers are blocked because their
  requests never pass through a route; `browser_type` now records where Enter would send a field, raises
  the risk when it is not the page's own origin, and re-checks the destination right before pressing.
  A real Chrome check proved the submit-button quirk the first version missed (`button.formAction` is the
  page URL without a `formaction` attribute). Claude Opus 5.5 reviewed the diffs; its findings are fixed.
  **2026-12-07 (later): DNS rebinding is closed.** Chrome now connects through a local vetting
  proxy that resolves a name once, refuses it if any answer is private, and connects to exactly the
  address it approved (`packages/browser/src/vetting-proxy.ts`). Real headless Chrome: a local
  address refused, public http and https load. Still open: a full browser-suite run in real Chrome.
- **Stage 6 gaps closed:** Brain can now add a note from the web app, "Ask about a note" opens a chat,
  Schedules and Review use the 12-hour clock and the chosen currency, and review spans name both days.
- `pnpm check` and `pnpm eval:replay` are green: 3,641 engine tests, 671 web tests, 335 replay cases.

---

## Phase 0: Tell the truth and clear the desk

**How this serves the goal:** the plan can only be trusted if the checklist matches reality and no
unmerged work is hiding in old branches.

1. **Reconcile V1.md with reality.** Update the header (0.11.0 is the latest release, not 0.10.1) and the
   stage table so it matches the checkboxes: Stages 1, 2, 3 and 5 passed; 4 and 6 in progress; 7 started.
   Reference: V1.md lines 3-19 versus lines 21-99.
2. **Baseline health.** On main (`d07e309`), run `pnpm check` and `pnpm eval:replay`. Record both outputs.
   Do not change code before this.
3. **Branch and worktree audit.** For every branch in `git worktree list` and `git branch`, classify it as
   merged into main or not. For unmerged ones, read the log and diff summary and say what is worth keeping.
   Output a one-page list. Delete nothing yet: pruning needs the owner's yes.
4. **Refresh the handoff.** HANDOFF.md still says `inimitable` lives in this repo; it moved out on
   2026-11-22. Update or archive it so the next session is not misled.

**Verification:** V1.md table and checkboxes agree; `pnpm check` and `pnpm eval:replay` green on main
(or the failures are written down); the audit list exists.

**Owner:** nothing.

---

## Phase 1: Close Stage 0

**How this serves the goal:** "nothing known broken" is the floor every later gate stands on.

1. ~~Owner: log out and back in, then check the daemon.~~ Done: the owner confirmed it on
   2026-12-08, and Stage 0's gate is ticked.
2. Owner: `npm publish` from `apps/cli` for the current release, so the install path people will
   use is real. (Not a Stage 0 gate item; still open.)

**Verification:** the daemon comes back after login; the npm package installs.

**Owner:** both steps (10 minutes).

---

## Phase 2: Stage 2's last item, search with no key

**How this serves the goal:** a fresh machine with no keys must still be able to search, or 1.0 must say
plainly that a key is needed.

1. Reproduce on a fresh profile: empty `REMY_HOME`, no keys, nothing on screen. Run one live search case.
   Reference: V1.md line 47; PLAN.md Stage 2 package 6.
2. Put the three options to the owner:
   - improve the hidden-browser route (no key, weakest),
   - ship a free keyless provider as the default,
   - accept a key as the documented fallback (PLAN.md "Honest risks" already allows this).
3. Keep the chosen change only if the live suite holds or rises.
4. Tick the item or mark it dropped on purpose, with the decision written in V1.md.

**Verification:** one documented path; a fresh-profile live case passes, or the decision is recorded.

**Owner:** the decision in step 2.

---

## Phase 3: Stage 6 gate, the web app everywhere

**How this serves the goal:** 1.0 is the web app (owner, 2026-11-14), so this is the main block of work.

1. **Inventory.** List every terminal capability and its web route. Sources: docs/web-v1.md, V1.md line 81,
   docs/home-server.md. Note every screen that still shows sample data or has no real route.
2. **Fix the gaps** the inventory finds, one small commit at a time. Every step ends green on
   `pnpm check`. The 2026-12-07 inventory and branch review found these real gaps, in order:
   - Signing in to a connected app from the browser (the button answers 501 today).
   - Machines: the web form is ssh-only and drops the key file; Docker, container and Boat machines cannot be added.
   - Task view: plan, helper, failure and label fields exist only in the mock, so several panels never appear with a real server.
   - Brain: no way to add a note, and "Ask about a note" still goes to the old task page.
   - Missing management routes: standing approvals list/remove, webhook token/start/test, `remy resume`, `markDone` (404), skill update/remove, saving a search key.
   - Add a connection by address (the server route exists; the web has no screen).
   - Schedules: 12-hour times and the cost limit in the chosen currency. Review: 12-hour spans that say when they started.
   - Notifications: preferences save but nothing is delivered, and a test says it was sent when nothing was.
   - File upload or attach in the web chat (download only today).
   - Docs drift: docs/home-server.md still says screens show sample data.
3. **Drive it for real** in a browser: chat, an approval, a file, a connection, a skill, a schedule, the
   Brain, the browser pane, voice. Use a real model task for each area, not mocks (`?mock=1` is a demo only).
4. **Laptop shape:** `remy serve --open` on this Mac, then sign in and finish a task.
5. **Home-server shape:** the Docker image on a home server or VM (docs/home-server.md), reached from a
   phone on the LAN. The QR sign-in from 2026-11-27 is the path to test.
6. **Kill mid-task** on the final build: `kill -9` after some writes, restart, confirm the task resumes and
   nothing repeats (it passed on 2026-11-12; re-prove on the final build).
7. **Push-to-talk** with a real microphone (owner present).
8. Tick the gate.

**Verification:** every terminal capability exercised in the web app; the phone flow works; the kill test
shows no lost or repeated work.

**Owner:** the home server or VM, a phone, a microphone.

---

## Phase 4: Stage 4 gate, reach

**How this serves the goal:** each reach route is either proven from a clean install or dropped on purpose,
so 1.0 does not claim what was never run.

1. **Windows daemon** on a real Windows machine: install, active, restart after kill, uninstall. If the
   owner drops it for 1.0 (the home server may be Linux or macOS), record the drop.
2. **A real outside webhook sender** (GitHub or similar): needs a reachable endpoint or a tunnel. Keep the
   payload and token out of the logs, and keep the injected-instruction case passing.
3. **Mic test with a person** (shared with Phase 3 step 7).
4. **Clean install per route:** voice, browser engine, container, Boat, daemon.
5. Tick the gate, or tick the items that passed and list the drops.

**Verification:** each surviving route works from a clean install; each drop is written down.

**Owner:** a Windows machine, a public endpoint or tunnel, a microphone, a Boat account if kept.

---

## Phase 5: Stage 7, prove it

**How this serves the goal:** this is where "works for us" becomes "works for someone else".

1. **Non-technical testers.** Recruit 3-5 people (owner's network), give them real tasks, watch without
   helping, and turn every stumble into a fix. This is the gate's core and it needs the owner.
2. **Security leftovers:** page sub-requests not checked against private addresses; `browser_type` Enter
   on a page's GET form; one run in a real Chrome. Then a short re-check of the red-team report.
3. **Speed and accessibility:** first word and full-answer times (docs/reports/speed-2026-11-15.md), and a
   final phone pass at 320, 390 and 1440 px plus a screen-reader spot check.
4. **Clean install on machines we do not own:** a real Windows PC, a clean macOS account, an amd64 host,
   and a person's own machine (docs/reports/clean-install-2026-11-16.md covers the Linux images and Docker).
5. **Final live scores:** Haiku 5.5 and Sonnet 5.5 on the live and hard suites, with safety and recovery
   at 100%, compared to the Stage 1 baselines. Paid runs: state model, suite and cost first, `--max-usd`,
   and stay inside the budget.
6. Tick the gate only when no open blocker remains.

**Verification:** testers succeed unaided; the three security items are closed; the final scores beat
Stage 1 by a wide margin.

**Owner:** testers, spare machines, a yes for the paid runs.

---

## Phase 6: Stage 8, launch 1.0.0

**How this serves the goal:** the release exists and people can find it.

1. Final site (remy.plus), docs, README and the install one-liner.
2. Glide video recorded on the real app.
3. Show HN, r/LocalLLaMA and X on the same day, with the public numbers.
4. Tag and publish 1.0.0 (npm needs the owner).
5. Owner says go.

**Verification:** 1.0.0 is published, installable, and the launch posts are live.

**Owner:** the go, the npm publish, the posts.

---

## Rules throughout

- One agent at a time; small atomic commits; `pnpm check` and `pnpm eval:replay` green before every push.
- Never reset, rewrite history, force-push, or delete branches/worktrees without the owner's yes.
- Keys only through the secure prompt; never in chat, files or logs.
- Paid runs need the owner's yes, a stated model/suite/cost, and `--max-usd`.
- A box is only ticked with proof, and a stage is only done when its gate passes.

## Blocked on the owner (batched)

- `npm publish` for the current release and for 1.0.0.
- The keyless-search decision (Stage 2).
- A Windows machine, a microphone, a home server or VM, a public endpoint or tunnel (Stages 4 and 6).
- Non-technical testers (Stage 7).
- The launch go and the posts (Stage 8).
