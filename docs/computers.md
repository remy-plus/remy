# Remy's own computer

A computer is a machine Remy may run shell commands on, through the `computer_run` tool. Every
command asks for approval and is never retried. Output is untrusted. Machines live in
`remy.config.json` under `computers`; manage them with `remy computer list|add|test|rm`.

| Kind     | Add it                                                                                                                | Good for                                                                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Docker   | `remy computer add box --docker debian:stable-slim [--network none]`, or `--container <name>` for one already running | A throwaway Linux on a machine with Docker. Remy keeps one container (`remy-computer-<name>`), no home folder, not privileged. |
| ssh      | `remy computer add home --ssh user@host[:port] [--key <path>]`                                                        | A server you already run. Host key checking stays on, so add the host to `known_hosts` first.                                  |
| Boat     | `remy computer add cloud --boat [--size small\|default\|large\|xlarge]`                                               | A cloud Linux with nothing running on your laptop. Your own Boat account.                                                      |
| InstaBox | `remy computer add cloud --instabox [--machine <name or id>]`                                                         | A cloud Linux on your own InstaBox account, free plan included.                                                                |

`remy computer test <name>` runs `uname -a` there, with no model and no card.

## Boat (optional, your own key)

[Boat](https://boat.dev) rents long-lived Linux machines to agents. Remy has no Boat account and
adds nothing to its own bill: you bring your own key and Boat bills you.

- **Cost.** A 7-day trial (card needed, 25 compute hours), then plans from $20 a month; machines
  bill per second only while running. See https://docs.boat.dev/pricing.
- **Region.** Germany, Finland and France only. There is no region setting, so `--region` is
  refused.
- **Key.** Create one with `boat api-key create` (it starts with `boat_`). Save it with
  `remy search key boat` (macOS Keychain, service `remy`, account `boat`) or set `BOAT_API_KEY`.
  The key is read when the first command runs, sent only to `boat.dev`, and removed from every
  error and output.
- **One machine, reused.** On first use Remy looks for a machine labelled `remy-computer=remy-<name>`
  and makes one (named `remy-<name>`) if there is none. A stopped machine is resumed. Remy
  sets Boat's idle stop (`idleStopSeconds`, default 600, ten minutes, since a running machine bills about $0.036 an hour even when idle; the trial allows at most 7200), after
  which Boat stops it and keeps its disk for at least 14 days.
- **Checked live (2026-11-14).** `remy computer test cloud` made one machine and reused it on
  the second run (the label filter on `GET /sandboxes` works; an unknown label returns none);
  `ttlSeconds` 3600 was set; the machine went idle after the command. A Haiku 5.5 task asked,
  was approved and read the cores and memory (4 cores, 7.8 GiB) for $0.0018.
- **Removing it.** `remy computer rm` only forgets the entry. Delete the machine at boat.dev to stop
  all charges.
- **Errors.** 401 means the key was refused. 402 means billing is needed (live, a trial account
  answers "Start the $20/month Boat plan to create sandboxes." even before its first machine; Remy
  passes Boat's words on). Listing machines works without billing. 429 means a start or concurrency limit (Remy says how long to wait). 5xx
  means Boat had a problem. A command Boat cannot confirm finished is reported as possibly still
  running and is never resent. A 409 (machine not ready, so the command never began) is resent once.

Config entry:

```json
{ "kind": "boat", "name": "cloud", "size": "default", "idleStopSeconds": 600 }
```

### Not verified against a real account

Built from Boat's public docs and tested only with a fake server. Not yet confirmed live: the
exact create and resume behaviour, the label filter on `GET /sandboxes`, the state names a fresh
machine passes through, the trial's 2-hour idle-stop limit, and how long a cold start takes.

## InstaBox (optional, your own key)

[InstaBox](https://instabox.sh) rents Linux machines to agents. The free plan allows one machine
(https://instabox.sh/docs/limits.md), so point Remy at the one you have with `--machine`.

- **Key.** Make one in the InstaBox dashboard under API keys. Save it with
  `remy search key instabox` or set `INSTABOX_API_KEY`. On macOS it goes in the Keychain;
  elsewhere in a file only you can read (`mcp-secrets.json` in `REMY_HOME`). Boat keys are
  kept the same way.
- **Which machine.** With `--machine`, Remy uses that one and never makes another. Without it,
  Remy finds or makes `remy-<name>`. Remy never deletes a machine.
- **Sleeping.** Remy starts a paused or stopped machine before using it (a command alone does
  not wake a paused one, checked live).
- **Removing it.** `remy computer rm` only forgets the entry.

## A browser on a cloud machine

Add `--browser` to an InstaBox or Boat machine and Remy opens web pages there:

```
remy computer add cloud --instabox --machine my-box --browser
```

`REMY_BROWSER=local` goes back to the browser on your computer; `REMY_BROWSER=instabox` or
`boat` picks that service's machine.

- Remy starts Chrome on the machine with its own profile (`~/.remy-browser`). **Sign-ins are
  kept there between tasks.** Anything else running on the machine, including other agents,
  can read them. Do not sign in to anything you would not trust that machine with.
- Chrome's control port never leaves the machine. A small relay accepts only the connection
  to the browser's own unguessable address, refuses web pages, and is reached through the
  service's private, token-protected address. The token is new each session on InstaBox, and
  the address is closed when the browser closes.
- The same approvals apply. The service can see the pages and what is typed into them.
- Blocking of local addresses is decided on your computer, so it cannot see how a name
  resolves on the machine.
- When a step needs you (a password, a CAPTCHA), Remy points you to the machine's screen.

**Checked live on InstaBox (2026-12-28)**, on a free-plan `t3os` machine: it was resumed, ran a
command, opened a page, kept a cookie between two browser sessions, and answered 401 without the
token. Not yet run with a model task or from the web app. **Boat's browser has not been run
against a real account**; it is tested with a fake.
