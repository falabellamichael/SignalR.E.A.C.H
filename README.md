# SignalR.E.A.C.H

[![GitHub Downloads (all releases)](https://img.shields.io/github/downloads/falabellamichael/SignalR.E.A.C.H/total?style=flat-square&logo=github&label=Downloads&color=2ea44f)](https://github.com/falabellamichael/SignalR.E.A.C.H/releases)
[![GitHub Downloads (latest release)](https://img.shields.io/github/downloads/falabellamichael/SignalR.E.A.C.H/latest/total?style=flat-square&logo=github&label=Latest%20Release&color=0969da)](https://github.com/falabellamichael/SignalR.E.A.C.H/releases/latest)
[![GitHub Release](https://img.shields.io/github/v/release/falabellamichael/SignalR.E.A.C.H?style=flat-square&logo=github&color=blue)](https://github.com/falabellamichael/SignalR.E.A.C.H/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg?style=flat-square)](LICENSE)

**REACH** = **R**AG **E**ndpoint & **A**I **C**hat **H**ost

<p align="center">
  <img src="assets/reach-studio-themes.webp" alt="REACH Studio Theme Switching — Tokyo Night, Emerald Dark, and Solarized Light" width="100%" />
</p>

<details>
  <summary align="center"><b>🎨 View individual theme screenshots side-by-side (Click to expand)</b></summary>
  <br/>
  <table>
    <tr>
      <td align="center" width="33%">
        <b>🌙 Tokyo Night</b><br/>
        <a href="assets/studio-theme-tokyo-night.png">
          <img src="assets/studio-theme-tokyo-night.png" alt="Tokyo Night Theme" />
        </a>
      </td>
      <td align="center" width="33%">
        <b>🌲 Emerald Dark</b><br/>
        <a href="assets/studio-theme-dark.png">
          <img src="assets/studio-theme-dark.png" alt="Emerald Dark Theme" />
        </a>
      </td>
      <td align="center" width="33%">
        <b>☀️ Solarized Light</b><br/>
        <a href="assets/studio-theme-light.png">
          <img src="assets/studio-theme-light.png" alt="Solarized Light Theme" />
        </a>
      </td>
    </tr>
  </table>
</details>

## Why SignalREACH

**REACH Studio** is a desktop agent workspace for Windows, macOS, and Linux:

- **Agent teams** - create custom personas (each with its own `SOUL.md` and
  `MEMORY.md`) and dispatch teams for parallel reviews or sequential handoffs.
- **Built-in browser** - tabs, bookmarks, and find; agents can browse, search,
  read, click, and type using your conversation's approval setting.
- **Budgets and telemetry** - per-agent budget controls, live activity, and a
  telemetry dashboard that can read loaded models from Ollama, LM Studio, or
  Lemonade.
- **Files and editing** - project-bound conversations, branching, and file edits
  you can review before they are written.

Plus a **VS Code extension** for chat and agent tools inside your editor.

**Bring your own key (BYOK).** SignalREACH does not resell model access. Connect
your own OpenAI, Gemini, or DeepSeek API key, or a local Ollama, LM Studio, or
Lemonade server, through any OpenAI-compatible endpoint. Your provider's pricing
and limits apply.

**Supporting the project:** the code is MIT-licensed. Optional paid options are
REACH Subscription Plus (hosted models), GitHub Sponsors, and the Microsoft Store
build. A Pro tier may come later.

## Workspace overview

SignalREACH is a multi-product repository for OpenAI-compatible AI access and
agent workspaces. It combines a standalone Electron desktop app, editor and
SimpleRAG integrations, Python hosting and terminal tools, and a local desktop
bridge. Supporting projects provide the public website, account and credit
services, and a Reach smart-contract example.

### At a glance

- **Clients:** Electron/JavaScript Studio, a VS Code extension, SimpleRAG panels,
  and a Python terminal chat/coding agent.
- **Hosting:** a Python relay with an OpenAI-compatible API, plus an Electron
  tray bridge for supported local provider sessions.
- **Accounts and credits:** Node.js services, Solidity contracts, and Supabase
  migrations under separate deployment and security boundaries.
- **Supporting projects:** the static SignalREACH website and an independent
  Reach-language DApp example. Reach the smart-contract language is distinct from
  REACH the AI workspace.

Use the repository map to find source, the development and validation sections to
run a component, and [Choose your workspace](#choose-your-workspace) for setup
instructions. Local worktrees, virtual environments, browser profiles, caches,
and build output are development artifacts, not additional product components.

### Repository map

| Path | Responsibility |
| --- | --- |
| [`studio/`](studio/README.md) | Electron desktop workspace: project editing, AI conversations, agent teams, browser tools, and optional Reach compiler integration. |
| `server/reachd/` | Python relay: model routing, access controls, rate limits, caching, usage analytics, and account-service integration. `server/reachd.py` is the entry point. |
| `server/browser-engine/` | Interactive browser process used by the relay-backed research browser. |
| `src/` | SimpleRAG operator panel and shared frontend assets; `src/public/` contains the public provider-connection edition. |
| `vscode/` | VS Code chat and coding-agent extension, workspace context, edit tools, and browser integration. |
| `copilot/` | Electron tray and local provider bridge in `copilot/tray/`, plus the optional Python Copilot shim. |
| `tools/reach/` | Operator CLI implementation for installation, runtime management, keys, tunnels, publishing, and integrations; launched through `tools/reach.py`. |
| `tools/reach_cli/` | Interactive terminal chat and coding-agent implementation; launched through `tools/reach-cli.py`. |
| [`SignalREACH-website/`](SignalREACH-website/README.md) | Static product website, local demo chat, page generators, and website tests; not a running Studio instance. |
| [`RCH/`](RCH/README.md) | Solidity REACH Credits contracts, Node.js account and payment services, wallet tools, and contract/service tests. |
| `supabase/migrations/` | Database migrations for shared accounts, prepaid credit, request billing, payments, and email sign-in. |
| [`SimpleDAPP/`](SimpleDAPP/README.md) | Separate Reach-language agreement example with a Node.js frontend; it does not mint RCH or transfer funds. |
| `tests/` | Root Python and Node.js regression suites for the relay, CLIs, extensions, and tray integrations. |
| `docker/`, `installer/` | Container definitions and platform-specific installation helpers. |
| [`docs/`](docs/README.md), `specs/`, `.github/workflows/` | Technical guides, implementation plans, and CI/release automation. |

### How the pieces fit

- Studio, VS Code, and terminal clients connect to a configured AI endpoint; they
  do not all require a locally hosted relay.
- The public SimpleRAG edition uses the user's provider settings. The Admin
  edition manages an operator's relay. Installing the public frontend is distinct
  from installing the hosting runtime.
- The relay exposes an OpenAI-compatible API and routes configured model aliases
  to upstream providers or the local tray bridge. Hosting and credentials remain
  operator responsibilities.
- RCH account, payment, and redemption services are a separate integration with
  their own deployment and security requirements. Building the repository does
  not activate paid access or on-chain redemption; consult the RCH guide before
  using live funds. The contracts have not been independently audited.

### Development entry points

Dependencies and commands are component-specific. The root `package.json` is not
an npm workspace or a unified build/test runner; installing its dependencies does
not install Studio, the tray, or RCH.

For Studio, use Node.js 24 LTS and run from the repository root:

```bash
npm --prefix studio ci
npm --prefix studio start
```

### Validation by component

Run these commands from the repository root. Install each component's dependencies
before running its checks; there is no root `npm test` command.

| Scope | Command | Notes |
| --- | --- | --- |
| Relay and terminal CLI smoke tests | `python -m unittest tests.test_reachd tests.test_reach_cli -v` | Focused Python checks. |
| Full root Python suite | `python -m unittest discover -s tests -v` | Relay, installation, CLI, and integration regressions. |
| Root JavaScript suite | `node --test tests/*.test.cjs` | Tray, VS Code, browser, and shared integration regressions. |
| JavaScript syntax | `node tools/check-javascript.cjs` | Repository JavaScript parse checks used by CI. |
| Studio | `npm --prefix studio test` | Syntax checks and Node.js tests; requires Node.js 24+. |
| Website | `npm --prefix SignalREACH-website test` | Static-site and demo chat-engine tests; requires Node.js 18+. |
| RCH | `npm --prefix RCH test` | Separate contract/service suite; install with `npm --prefix RCH ci` and use Node.js 22.13+. |

Studio's GUI smoke check is separate: `npm --prefix studio run smoke` builds the
editor and launches Electron, so it needs a graphical environment. The commands
above describe available checks, not a claim that every suite passes in a given
working tree.

See the [Studio contributor guide](studio/CONTRIBUTING.md) for broader desktop
checks, the [website guide](SignalREACH-website/README.md) for its dependency-free
local preview, and the [RCH guide](RCH/README.md) for its separate prerequisites
and local-chain tests. The terminal chat CLI is documented in
[The chat CLI](#the-chat-cli-toolsreach-clipy); relay setup and operational commands
remain in the sections below.

## Choose your workspace

This repository ships these user-facing products:

| Product | Start here |
| --- | --- |
| REACH Studio — standalone macOS, Windows and Linux agent workspace | [Run and build Studio](studio/README.md), [contribute](studio/CONTRIBUTING.md) |
| SignalREACH public SimpleRAG extension — use your own provider and model settings | [Extension editions](docs/EXTENSION_EDITIONS.md); `python tools/reach.py install` |
| REACH Admin panel + Python relay — private operator controls | [Extension editions](docs/EXTENSION_EDITIONS.md); operator runtime reference below |
| VS Code extension — chat and coding inside your editor | [Extension guide](#vs-code); `cd vscode && npm test` |
| Desktop tray + Copilot bridge — local endpoint access | [Tray guide](#desktop-tray-macos-windows-and-linux); `cd copilot/tray && npm test` |

See the [documentation index](docs/README.md) for the improvement backlog and
[security policy](SECURITY.md) for credential storage and vulnerability reporting.

## SimpleRAG extension: Public and Admin

The public edition starts with an empty connection. Users enter their own
OpenAI-compatible provider URL and API key, or connect a model running locally.
Settings includes a default-model dropdown and collapsed per-model controls for
playground temperature and output length. Sending a playground prompt uses that
user's configured provider; no workspace documents are included.

```powershell
python tools/reach.py install
```

This command installs only the public frontend. It does not discover accounts,
install a relay or VS Code extension, start a tray or tunnel, or publish a URL.
Reload SimpleRAG's Advanced page and open **SignalREACH**. The separate public
repository is [SignalREACH-Extension](https://github.com/falabellamichael/SignalREACH-Extension).

The private [SignalREACH-Admin](https://github.com/falabellamichael/SignalREACH-Admin)
repository contains the operator frontend and maintained runtime source. Install
its frontend with `python tools/reach.py install --edition admin`; it uses an
already-configured local relay. Model editors open as compact dropdowns, with
their existing tuning and save behavior preserved. New repos use reviewed source
snapshots without the existing repository's Git history or local credentials.

After installing Admin, open **Advanced → REACH Admin → Settings**. Each model
starts collapsed; expand one, change a tuning value, save, and reload the page to
check that the value persists and the default-model selection is unchanged.

See [edition build, installation, exports, and trust boundaries](docs/EXTENSION_EDITIONS.md).
The remaining endpoint/hosting instructions describe the operator runtime.
The full runtime installer now requires `python tools/reach.py install-runtime`.

A plugin for SimpleRAG — installable straight from this GitHub URL — that adds a hosted OpenAI-compatible endpoint serving **gpt-4o**, rate-limited per client by default. Access is by **API key** (`sk-reach-…`): the host decides who gets one, and nobody else can use the relay — see [Security](#security). Requests are relayed through a local [OmniRoute](https://github.com/diegosouzapw/OmniRoute) instance's `codegpt` provider.

The plugin installs a full **control panel** into SimpleRAG's app bar — a menu panel with eight pages: **Dashboard, Browser, Endpoint, Models, Usage, Logs, Settings, About** — plus a dependency-free relay server, hosting tunnel, and a pointer URL that always resolves the live endpoint.

| | |
|---|---|
| **Endpoint pointer (always current URL)** | <https://gist.githubusercontent.com/falabellamichael/e261e0c31ad08c373bcd667b6982847a/raw/simple-reach-endpoint.txt> |
| **Models** | `gpt-4o`, `gpt-4o-mini` (aliases → `codegpt/codegpt-gpt-4o[-mini]`), plus `gemini-2.5-flash` and `gemini-3.7-flash` — all fully tunable per alias |
| **CodeGPT economy models** | `deepseek-v4.1-flash`, `ox-alpha`, `gemini-3.8-flash`, `gpt-5.6-luna`, `glm-5.2`, `MiniMax-M3` — see [CodeGPT economy models](#codegpt-economy-models) |
| **Auth** | API key required by default (`sk-reach-…`), constant-time check, failed-attempt lockout, optional IP allow/block lists — see [Security](#security) |
| **Streaming** | SSE, OpenAI wire format |
| **Caching** | optional response cache (LRU, TTL, temperature-aware keys) |
| **Version** | 26.11.0 <!-- x-release-please-version --> |

## Standalone REACH Studio desktop app

The macOS, Windows, and Linux desktop app is in [`studio/`](studio/README.md). It provides project
files and editing, AI conversations, custom personas, collaborating agent teams,
and a dedicated Budgeting settings page with global defaults, conversation
overrides, and unrestricted testing controls. It connects to an OpenAI-compatible
endpoint, including SignalREACH. See the [Studio guide](studio/README.md) for setup,
tests, Windows builds, and the optional WSL Reach CLI integration.

## Optional Jev context selection and Auto mode

REACH Studio and the VS Code extension can use [TypeSafe Jev](https://docs.typesafe.ai/)
to make small context decisions before calling your selected answer model. The
features are off by default and require a TypeSafe API key.

- **VS Code:** run **REACH: Set TypeSafe (Jev) API Key**, then enable
  `simplereach.typesafeFileSelection` in Settings. The key is stored in VS Code's
  SecretStorage; **REACH: Clear TypeSafe (Jev) API Key** removes it. Jev selects
  from a bounded source-file catalog in place of the separate file-selection
  request to your answer provider.
- **REACH Studio:** configure Jev in **Settings → Connection**.
  It judges whether automatically retrieved code context is useful before that
  context is sent to the answer model. See the [Studio guide](studio/README.md)
  for key storage and setup.

For prompt-based routing as well as context selection, enable **Auto**:

- **Studio:** use the **Auto** switch beside the composer, or enable its default
  in **Settings → Connection**. Jev can choose an enabled connection's configured
  model, a saved team, and a smaller set of permitted features for one prompt.
  The selected route is shown above the composer and in Activity. Saved model,
  connection, tool permissions, and Teams selections stay unchanged. Explicit
  `@` routes, slash commands, and manually selected teams take priority.
- **VS Code:** enable `simplereach.typesafeAutoMode` in extension or panel Settings.
  Jev chooses among models discovered on the selected provider, direct answer or
  Agent mode, and permitted tools/context. The extension has no Studio team runner.
  Auto also enables the existing Jev file-selection path.

Auto uses short self-contained prompts. Long or context-dependent follow-ups,
missing keys, uncertainty, and service failures retain the current setup.
Cached choices avoid repeated routing calls. Studio supports up to 32 configured
route choices per decision; larger pools use the current setup.

Only bounded request text, file or symbol metadata, and configured model/team/tool
metadata are sent to TypeSafe for these decisions; source-file contents, endpoint
credentials, and private persona instructions are excluded.
The normal answer provider still receives the context it needs. Missing keys,
uncertain judgments and service failures use the existing context path, and Stop
cancels pending selection. Auto can narrow the allowed tools for a prompt;
disabled tools, trust, approval settings, and edit reviews continue to apply.

Jev uses its own API tokens. Activity reports its usage when available; it does
not claim a token-saving percentage. Compare total model usage, retries and
answer quality before deciding whether the feature saves cost for your workload.
The relay and desktop tray have no Jev routing changes.

## CodeGPT economy models (personal local bridge)

> This is an optional bridge to *your own* signed-in CodeGPT session on your own
> machine. It is not a hosted or shared service, and SignalREACH does not offer
> or resell access to any provider's models. Follow your provider's terms.

CodeGPT's paid plans include an **economy tier** that costs no credits. The list is
**discovered live**, never hardcoded: the CodeGPT extension keeps a local sidecar
(`127.0.0.1:54112`) whose `/api/fetch-data/catalog` serves the same credits menu its
own model picker renders, and every entry carries a `pro` flag — the whole
economy/premium split is `pro ? 'premium' : 'economy'`. At the time of writing that
menu answers with:

| id | model | badge |
|---|---|---|
| `deepseek-v4.1-flash` | DeepSeek V4.1 Flash | New! |
| `ox-alpha` | GLM 5.3 Flash | Economy |
| `gemini-3.8-flash` | Gemini 3.8 Flash | Economy |
| `gpt-5.6-luna` | GPT 5.6 Luna | Economy |
| `glm-5.2` | GLM 5.2 | Economy |
| `MiniMax-M3` | MiniMax M3 | Economy |

`copilot/tray/economy-models.js` reads that menu every five minutes (falling back to
the last known good list when the sidecar is down) and exposes one bridge model per
entry as `codegpt-eco-<id>`. A bundled catalog also ships inside the extension, but
it drifts — it still flags `deepseek-v4-flash` and `gemini-3.6/3.7-flash` as economy
while the live menu offers `gpt-5.6-luna`, `glm-5.2` and `MiniMax-M3` instead, which
is why the sidecar wins whenever it answers.

They are served **through the local tray bridge**, not OmniRoute: an alias whose
upstream is prefixed `bridge/` (e.g. `bridge/codegpt-eco-ox-alpha`) is posted to
`bridge_url` (default `http://127.0.0.1:21302/v1`) without the OmniRoute bearer
token, because the bridge answers them from the host's own signed-in CodeGPT
session — the only place the economy tier exists. `server/reachd/settings.py`
(`CODEGPT_ECONOMY_MODELS`) owns the public aliases and mirrors that live menu; an
alias that is **already routed keeps its own upstream**, so the economy defaults
never steal a name that main already points somewhere else.

### Why not through CodeGPT's API

Verified against the live API, so this does not get re-litigated:

- `POST /api/v1/chat/completions` is **agent-bound**. A `model` field is accepted
  and ignored; the agent's own model answers.
- `POST /api/v1/agent` and `PATCH /api/v1/agent/{id}` both reject economy ids with
  `invalid_enum_value`; their enum is legacy-only (`gpt-4o`, `gpt-4o-mini`,
  `gpt-4-turbo`, `claude-3.5-sonnet[-google]`, `gemini-1.5-flash`,
  `gemini-1.5-pro-latest`, `claude-3-haiku`, `mistral-large-2`). Agents bound to
  newer models exist, but only the web app can create them.
- `/api/v1/chat/completion` (the extension's own commit-message route) is legacy
  too — `gpt-3.5-turbo`…`gpt-4o`, and even those now answer
  `OpenAI completion via Azure not available: Azure provider removed`.
- `/api/v1/chat/playground` answers `404 {"code":"plan_not_found"}` for both the API
  key and the sidecar's session token, whose signed identity carries
  `planName: "Free"`.
- The agent page's own model menu lists **premium models only** ("… – pro model"),
  so economy models are not selectable there.

### Working local route (REACH and SignalREACH)

Keep VS Code with CodeGPT running and signed in. In REACH or the SignalREACH tray,
choose **CodeGPT economy models** and select a model. The tray serves them at
`http://127.0.0.1:21302/v1` using `codegpt-eco-<id>` model IDs. The bare
`codegpt-eco` (and legacy `codegpt-eco-gpt-4o-mini`) selects the first economy
entry rather than an arbitrary page default.

The tray opens `http://localhost:54112/<driver>/`: **54112 is the Next web
server; `<driver>` in the path is the CodeGPT extension's API port**. The
extension re-allocates that port on every activation (it moved 54113 → 54114
across reloads), so the tray **discovers it live** by probing each candidate's
`/version` — the driver answers with its version string, the sidecar answers
HTML and is ignored. That is why the port is never pinned: opening `/54112/`
(or a stale driver port) renders the UI but sends chat to the wrong backend,
producing HTML instead of JSON — or no reply at all.
The tray confirms the requested model in the local picker, submits once, and
captures `/api/runs` NDJSON. Only the final assistant answer is returned, without
reasoning blocks, progress labels, or the old response-length truncation.
A failed model switch is an error, never a silent fallback. Invalid responses
and approval-required runs fail explicitly; a run that never answers is waited
for, not cut off.

The separately hosted public endpoint needs the updated tray on its own host;
updating a client machine does not update that host. Its relay uses the existing
`bridge/codegpt-eco-<id>` aliases described above.


## Use the endpoint

```bash
curl "$(curl -s https://gist.githubusercontent.com/falabellamichael/e261e0c31ad08c373bcd667b6982847a/raw/simple-reach-endpoint.txt)/v1/chat/completions" \
  -H "Authorization: Bearer $REACH_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Hello!"}]}'
```

```python
from openai import OpenAI

client = OpenAI(base_url="<URL from the pointer above>/v1", api_key="<your sk-reach key>")
reply = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(reply.choices[0].message.content)
```

**In SimpleRAG:** open the REACH page → **Endpoint** → hit **Add to SimpleRAG** (one click — it creates a key named `SimpleRAG` and fills it in), or do it manually: Endpoint settings → OpenAI-compatible → Base URL `<URL>/v1`, model `gpt-4o`, API key = your `sk-reach-…` key.

> The public URL is a tunnel that changes when the host restarts it — always resolve it through the pointer gist above (the REACH panel and README do this automatically).

## Install the plugin — one-click

```powershell
# Windows
powershell -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/falabellamichael/SignalR.E.A.C.H/main/install.ps1 | iex"
```

```bash
# Linux / macOS
curl -fsSL https://raw.githubusercontent.com/falabellamichael/SignalR.E.A.C.H/main/install.sh | sh
```

The one-click scripts install the public frontend. To install the operator
runtime on a trusted host manually:

```bash
git clone https://github.com/falabellamichael/SignalR.E.A.C.H.git
cd SignalR.E.A.C.H
python tools/reach.py install-runtime
```

The explicit `install-runtime` command performs operator setup:

1. **Plugin panel** — installs the REACH control panel into SimpleRAG's app bar via the *local-extension registry* (`%LOCALAPPDATA%\RAGWorkspace\extensions\`). **Zero SimpleRAG files are modified**; uninstall removes just the registry entry. Old plugin versions of SignalR.E.A.C.H are pruned on upgrade.
2. **Relay server v2** — copies a dependency-free relay to `%LOCALAPPDATA%\SignalREACH\` and auto-detects the OmniRoute API key from `~/.omniroute/storage.sqlite` (stored only in local `config.json` — never committed, never exposed). `install-runtime` restarts the relay so new server versions load immediately.
3. **Hosting** — starts the relay on `127.0.0.1:20777` and opens an **ngrok** tunnel (`--tunnel cloudflared` uses the cloudflared binary OmniRoute ships, no account needed). The public URL is published to the endpoint-pointer gist.
4. **VS Code extension** — side-loads the REACH chat extension into VS Code (`~/.vscode/extensions/`, no marketplace/vsce needed). Reload the window and click the **REACH icon** in the Activity Bar for a chat panel with model picker + streaming. Skip it with `--no-vscode`; manage it later with `python tools/reach.py vscode install|uninstall|status`.
5. **Control panel** — open SimpleRAG → Advanced → **REACH** for the full menu panel.

## Connect the SimpleRAG panel to the hosted endpoint

On a client machine without OmniRoute, run `REACH_KEY=sk-reach-… node tools/endpoint-client.cjs` (Node.js 22+; the host gives you the key). The bridge attaches that key for programs on your machine, but never for a web page in your browser.
This loopback-only bridge serves the panel at `127.0.0.1:20777`, follows the published
endpoint pointer, and forwards status, models, and streaming chat to SignalREACH.
It does not start a public tunnel or publish a new endpoint. Hosting settings and
administrative actions remain on the host. Stop any local hosting relay before
starting this client bridge, since both use port 20777.

**CachyOS / Arch + LazyVim testers:** `bash installer/cachyos-lazyvim/install.sh` does
the whole client setup — installs `node`/`python` if needed, registers the endpoint
client as a `systemd --user` service, puts the `reach` CLI in `~/.local/bin`, and adds
LazyVim keymaps (`<leader>ac` chat, `<leader>af` file, `<leader>as` selection). See
`installer/cachyos-lazyvim/README.md`.

## Relay in Docker

The relay server is stdlib-only Python, so it runs in a tiny container with no
pip dependencies:

```bash
docker build -f docker/reachd/Dockerfile -t signalreach-relay .
docker run -d --name reachd -p 20777:20777 -v reachd-data:/data signalreach-relay
```

or with compose from `docker/`:

```bash
cd docker && docker compose up -d --build
```

The container binds `:20777` (health-checked via `/v1/models`) and keeps its
`config.json`, caches and analytics in the mounted `/data` volume — the volume
is what survives container restarts and upgrades, so back it up to keep your
settings. A fresh container starts with default settings; edit `/data/config.json`
(models, rate limits, publishing) and restart, exactly like the host install.
Note the container has no tunnel binary and no CodeGPT tray: it serves the relay
itself, reachable from the LAN/host on the published port; front it with your own
reverse proxy or tunnel for public exposure.

## Desktop apps in containers

The **Reach Studio GUI** has two sandboxed distribution routes:

- **Flatpak** (native desktop integration): `npm run dist:linux` builds the
  bundle; `flatpak install --user reach-studio-*.flatpak` then launch from
  your app grid. Best when the container host IS the desktop.
- **Docker + noVNC** (true container, works on ANY Docker host, even
  headless — this is for the "best you can do is a container" crowd):

  ```bash
  docker build -f docker/studio/Dockerfile -t reach-studio .
  docker run -d --name studio --shm-size=1g \
    -p 127.0.0.1:6080:6080 -v reach-studio-data:/data reach-studio
  # open http://localhost:6080/vnc.html in a browser
  ```

  or `cd docker/studio && docker compose up -d --build` (compose pins
  `shm_size: 1gb` and localhost-only binding automatically).

  The image runs Electron on Xvfb and streams the desktop through
  x11vnc → noVNC. Mount `/data` (settings + conversations persist) and
  `/projects` (your code). **`--shm-size=1g` is required** — Docker's 64MB
  default starves Chromium and the browser panel fails with
  ERR_INSUFFICIENT_RESOURCES. Set `VNC_PASSWORD` if you expose port 6080
  beyond localhost. The in-container smoke suite passes 12/12; Electron
  runs with `--no-sandbox` (the container boundary is the isolation).

- **Docker + native window** (same image, real window on the host desktop —
  no browser tab). The entrypoint auto-detects an external display and
  launches Electron on it instead of starting Xvfb/noVNC:

  ```bash
  # Linux host with X11 (Xorg or XWayland):
  xhost +local:docker
  docker run -d --name studio --shm-size=1g -e DISPLAY=:0 \
    -v /tmp/.X11-unix:/tmp/.X11-unix:ro \
    -v reach-studio-data:/data reach-studio

  # Windows host (install VcXsrv first: "Multiple windows",
  # "Disable access control"):
  docker run -d --name studio --shm-size=1g \
    -e DISPLAY=host.docker.internal:0 \
    -v reach-studio-data:/data reach-studio

  # macOS host (install XQuartz, enable "Allow connections from network
  # clients", log out/in): xhost +localhost, then the Windows command above.
  ```

  Or on Linux: `cd docker/studio && docker compose --profile native up -d`.
  The window appears on your desktop like any other app; closing it stops
  the container's foreground process. Note a native-mode container can still
  only reach host services via `host.docker.internal` (Docker Desktop) or
  the host's LAN IP.

## VS Code

The bundled extension (`vscode/`) is a chat panel for VS Code with no build step. Its one npm dependency, `playwright`, is optional: the REACH Browser page installs it on demand (or use `python tools/reach.py vscode install --with-playwright`) for headless page fetching, and the panel works without it:

- **Activity Bar icon** opens the REACH chat — model dropdown, streaming replies, conversation history.
- **Zero config by default** — follows the published endpoint pointer and loads its models. Existing `simplereach.endpoint` settings are preserved; additional providers can be added in the REACH settings panel.
- Installed automatically by `install` / `install.ps1`; standalone: `python tools/reach.py vscode install` (copy-based side-load, no vsce/npm build step).

Long agent conversations now compress automatically for every provider before
reaching the relay request cap. Older turns and tool output become a reusable
memory of the goal, constraints, decisions, and remaining work; recent source
stays verbatim when it fits. Oversized single reads are summarized with explicitly
labelled excerpts. The visible chat stays intact, and the memory carries across
tool rounds, follow-up turns, and reloads. Earlier source must be reread before
editing it. Compression progress appears in the chat; a lower advertised character
limit triggers one smaller-context retry.

The agent activity timeline keeps each action with its output underneath, including
workspace reads, searches, compression, and public assistant updates between tool
rounds. Failed and stopped actions remain visible. Large results expand during the
session; conversation history saves an explicitly labelled preview of up to 12,000
characters per result. Activity is stored separately from model context.

Every step is numbered and carries a one-line quip; the step the run is currently
on is highlighted, and the timeline header shows where the run is — "Step 5", or
"Plan 2/5" when the model maintains an Agent-plan checklist — over a progress bar
(determinate against the plan, indeterminate otherwise). With a plan, steps are
grouped under the plan item they belong to ("Plan 2/5 · Run the tests"). A finished
step keeps its result in a dropdown ("Result · N characters") beside its duration;
running steps render live inline, a dropdown you open stays open and keeps updating
as data arrives, and failures open on their own so the error is visible. Numbering,
quips and groups are deterministic and survive a window reload.
Agent runs use explicit lifecycle control: ordinary response text never completes
an Agent task. Completion requires a valid structured completion signal and no
open checklist items. The run state and checklist survive a reload; interrupted
work resumes when you send “continue”. A response without an executable action
automatically switches the run to API-enforced JSON actions. REACH validates the
result before sending tools through the existing executor and approval flow. The
mode persists through tool rounds and resumes, including older stalled runs.
Endpoints rejecting JSON Schema are tried with JSON object mode; invalid output
is repaired once and never executed. Three settings decide the effort:

- `simplereach.agentMaxRounds` — model ↔ tool exchanges allowed per request. At 0 the
  agent keeps working until the task is done or you press Stop; a positive number
  pauses at that many rounds instead.
- `simplereach.agentUnfinishedRetries` — recovery attempts after a response with
  no executable action or valid completion. At 0 the default is two attempts; 1
  reduces it to one. At most two attempts are made before visibly pausing the
  unfinished task. This guard does not limit productive tool rounds.
- `simplereach.toolResultBudgetKb` — how much of a tool result (KB) is kept in
  context (`read` always keeps the complete result). At 0 complete results are kept
  and automatic context compression protects the request size.

If a limit is set and reached, the pause is explicit; send “continue” to resume with
saved context. Stop prevents another tool round or queued follow-up from starting
automatically.

With **Workspace** and **Agent** enabled, REACH selects and reads relevant source
files, including closed files, before Think and the final answer. Complete files
are included within the workspace context budget; omitted files are listed so
further reads can retrieve them. The Workspace badge counts files actually read.
Copilot requests also preserve this context through older hosted shims that drop
system messages. Long Copilot requests are read in bounded parts to avoid the
hosted browser input limit; the final answer uses condensed reading notes. The
sidebar shows reading progress, and Stop cancels remaining parts.

With **Agent** enabled, the `read` tool returns complete workspace text files,
including unsaved editor changes. Open-file context is labelled when it is only
a preview. Reads over 1 MiB return an explicit error instead of truncated text;
the model can request inclusive `startLine` / `endLine` ranges. File results stay
available across tool rounds within the current response. Provider context limits
still apply.

### Agent tools
Every agent tool is declared once in `vscode/tools.js` — its class, whether it
needs approval, its result budget and its help line. The system prompt, the
client-side parser allow-list and the executor all read from that one registry,
so they cannot drift apart; `tests/vscode_tools_registry.test.cjs` fails if a
registered tool has no executor branch, or the parser accepts an unregistered one.

- **Planning.** `todo_write` replaces the structured checklist and `todo_read`
  reads it back. The plan renders as a live card in the activity timeline that is
  re-painted in place, and it is what "continue" resumes from after the 40-round
  pause. It is deliberately not persisted across a reload, so a stale checklist
  cannot outlive its task.
- **Browser.** Sixteen stateful verbs — `browser_open`, `browser_navigate`,
  `browser_snapshot`, `browser_click`, `browser_type`, `browser_press`,
  `browser_scroll`, `browser_wait`, `browser_find`, `browser_forward`,
  `browser_reload`, `browser_back`, `browser_console`, `browser_network`,
  `browser_screenshot`, `browser_close` — drive the *same* Electron session the
  REACH Browser panel shows, so you can watch what the agent does. Snapshots list
  interactive elements as numbered refs. Console and network rings let the agent
  diagnose a broken page instead of guessing. The existing SSRF/public-address
  guards still apply.
- **Edits.** `edit_patch` applies a multi-hunk patch through `applyPatch()`,
  falling back to single-hunk search/replace so existing behaviour is unchanged.
- **Opt-in help.** The browser verbs are not injected into every turn. Core tools
  are always described; emit `tool_help` with `topic: "browser"` to receive the
  browser set. A normal coding turn stays as cheap as it was.

Tool dialects: the parser accepts REACH's own fenced ```tool blocks, `<tool>`, and
`<tool_call>` / `<invoke>` wrappers (Cline / Anthropic style), plus a `name` +
`arguments` object. Only explicit, complete wrappers execute — ordinary JSON in a
reply stays chat content. That is a safety property, not a formatting detail.

## Desktop tray: macOS, Windows, and Linux

The hosted REACH API is at `https://192-102-139-28.sslip.io/v1`. In the Windows tray menu, choose **Set REACH API key** to authorize model discovery and chat. On macOS and Linux, launch the tray with `REACH_BASE_URL` set to that address and `REACH_KEY` set to your REACH API key. The tray’s **Controls** also accepts custom endpoints.

In the VS Code extension, sign in to **REACH subscription** to load your hosted models. In **Settings**, use **+** to add a custom URL. Select it under **Other providers** to load its models and use it for chat.

Each VS Code endpoint has a key button on its left. Click it to show or hide that
endpoint's access-key field. Keys save independently; changing an endpoint URL does
not copy its old key to the new address. The original endpoint keeps its existing
`simplereach.accessKey`; added keys are stored in `simplereach.endpointAccessKeys`.
Removing the selected endpoint returns the selector to **Free endpoints**.

Access-key fields are masked by default. The eye button reveals a key temporarily;
Enter, Escape, clicking away, or leaving the window hides it again. This changes
display behavior, not how VS Code settings store keys. Toolbar icons inherit the
active theme color. Web search falls back to the original question when the query
model returns an incomplete response or an output-limit warning.

```bash
cd copilot/tray
npm install
cd ../..
python tools/reach.py tray install
python tools/reach.py tray start
```

On macOS, click the menu-bar icon, use the Dock menu, or press Command+Shift+T
while SignalREACH is active. On Windows, left-click the tray icon for the panel;
on Linux, use the tray menu's **Open Tray Panel** if the desktop consumes clicks.
Linux desktops must provide an AppIndicator/StatusNotifier tray host.

For Copilot, use **Copilot window** to sign in to Microsoft 365. Closing that window
keeps its session available to the bridge. VS Code talks directly to the tray at
`http://127.0.0.1:21302/v1` using `copilot-chat`; a separate Python shim is optional.
The Copilot bridge accepts text and returns JSON or SSE (the completed answer arrives
as a single content event). Free endpoints use their normal OpenAI-compatible API.

VS Code's tray button opens/starts the tray on all three platforms. For a standalone
Windows executable or Linux AppImage, set `simplereach.trayExecutable` to its path.
Source installs are discovered automatically, as are macOS apps in Applications.

Build an installer on its target OS with `cd copilot/tray && npm run dist` (DMG,
NSIS, or AppImage). For tests, run `node --test tests/*.test.cjs`
and `python -m unittest discover -s tests` from the repository root.

The agent also connects to the editor through VS Code's public APIs. With **Workspace** enabled, each turn receives a fresh, bounded snapshot of the workspace roots, current editor and selections, unsaved buffers, Git repositories/branches/remotes, change counts, extension inventory, and available editor capabilities. **REACH: Inspect VS Code Context** opens the same metadata locally as a JSON document. `simplereach.ideContext` disables this additional connection independently of file context.

The agent can request details during a conversation:

- **Git and PRs:** status, staged or unstaged diffs, recent commits, branches, repository/branch/commit links, and PR list/search/compare locations. Live current-branch GitHub PR lookup uses an existing `gh` login; missing authentication, no matching PR, and unsupported providers are reported explicitly. GitLab, Bitbucket and Azure DevOps expose navigation links. Multiple repositories can be selected by their root path, unique name or index.
- **Editor and code:** open tabs, selections and dirty-buffer metadata; Problems diagnostics with locations; document symbols, definitions, references and hover information supplied by installed language extensions; opening a file at a specific line.
- **Extensions and workbench:** extension IDs, versions, activation state, installation and repository locations, contributed commands/settings schemas/languages/debuggers/tasks; safe editor settings; task inventory, terminal metadata, debug session and breakpoint metadata.
- **Actions:** propose existing file edits as before, open files, and request an existing VS Code task or public extension command. Task/command execution requires approval in VS Code. Dispatch is reported separately from completion; existing terminal scrollback and other extensions' private state are unavailable.

Context collection requires Workspace Trust and excludes credential files from automatic previews, credentials embedded in remote URLs, extension setting values outside a small editor allowlist, authentication tokens, environment variables, and task/debug/terminal launch configurations. Metadata and tool results go to the currently selected chat provider when a chat is sent. PR lookup is on demand; snapshot inspection itself does not contact GitHub or a model. The installer copies all runtime modules, preserves existing settings/dependencies during upgrades, and refuses to downgrade a newer installed extension.

For a quick check after reloading VS Code, run **REACH: Inspect VS Code Context**, then ask REACH: “Which repository and branch am I using, where are its pull requests, and which extensions are installed?” Focused automated coverage: `node --test tests/vscode_*context.test.cjs tests/vscode_agent_bridge.test.cjs tests/vscode_tool_transport.test.cjs tests/vscode_extension_integration.test.cjs` and `python -m unittest tests.test_vscode_install`.

## The panel

| Page | What it does |
|---|---|
| **Dashboard** | Live health: requests/tokens/errors today, avg + p95 latency, public URL, relay + upstream status, circuit state, quick actions (publish, clear log, refresh) |
| **Browser** | Interactive webpages and a separate Reader, up to eight research tabs, back/forward history, bookmarks, find, saved excerpts with source links, and context added to the SimpleRAG chat draft |
| **Endpoint** | Base URL, one-click **Add to SimpleRAG**, route table, curl/Python/JS/SimpleRAG snippets (auto-filled with the live URL) |
| **Models** | Alias table (public → upstream), enable/disable toggles, add/remove aliases — applied instantly |
| **Usage** | 24h request + token charts, by-model breakdown, top clients, error rate — auto-refreshes |
| **Logs** | Recent request log (IP, model, status, latency, tokens, error), filters, clear |
| **Settings** | The full endpoint suite — ten sections: Relay, Upstream & failover, Request handling, **Models (per-alias editors)**, Rate limits, Access & security, Caching, Observability, Hosting, System. Export/import/reset included. |
| **About** | Backronym, architecture, facts, privacy notes |

### Research browser

Open **SimpleRAG → Advanced → REACH → Browser** to browse public HTTP/HTTPS pages alongside your workspace. **Browser** mode runs a separate Chromium browser using the Electron runtime already bundled with SignalREACH. Websites can run JavaScript, render their normal images and styles, and respond to typing, clicks, and scrolling. The extension displays the locally rendered page and forwards your input through the local relay; website code runs in the separate browser process, outside the SimpleRAG page. The compact toolbar and fixed browser pane keep wide and long pages scrolling inside the webpage. Research starts collapsed and has its own scrolling area when opened.

**Reader** remains available as a separate, script-free reading view. Its pages are fetched through `POST /_reach/browser/fetch`; supported images and stylesheets use `POST /_reach/browser/resource`, with public-address, redirect, size, and type checks. Save excerpts with their source links and add context to the existing SimpleRAG chat draft. Adding context preserves your draft and leaves it for you to review and send. The interactive browser uses its own browser session rather than your external browser's signed-in sessions. Private/local network URLs remain unavailable.

The engine is packaged under `%LOCALAPPDATA%\SignalREACH\server\browser-engine\` and reuses `%LOCALAPPDATA%\SignalREACH\copilot\tray\node_modules\electron\dist\electron.exe`; there is no additional browser download when that bundled runtime is installed. To update only the SimpleRAG extension and relay while preserving the existing tray, relay settings, VS Code extension, tunnel, and published endpoint, run:

```powershell
python tools/reach.py install-runtime --extension-only
```

This scoped upgrade checks that the existing relay configuration and bundled Electron runtime are present before changing the installation. A normal full installation deploys the runtime from `copilot/tray` when it is available in the checkout. If Electron is missing there, run `npm install` in `copilot/tray` before the full installation. All browser files belong to SignalREACH; SimpleRAG source files are not modified.

To test the Browser without installing or changing SimpleRAG, run `python -B tests/browser_preview.py` from this repository and open `http://127.0.0.1:21887`. Browser mode uses the real engine and public websites; Reader mode also offers the clearly labeled fixture URLs for navigation, page isolation, saved excerpts, and the draft-only chat handoff. Backend regression tests: `python -B -m unittest tests.test_browser -v`.

### Per-model settings (the Models section)

Every alias carries its own spec: upstream id, enabled/public visibility, description, default temperature + clamp window, default/capped max tokens, injected system prompt, fallback alias (tried when the upstream fails), context window, streaming/tool-call toggles, and per-model rate limits (RPM + tokens/day, 0 = inherit global). The Models page deep-links into the editor.

### Request policy (Request handling)

`default_model`, `default_stream`, message/input-size caps, global max-tokens cap, temperature clamp window, global injected system prompt, tools/response_format/logprobs toggles, and blocked-field policy (strip silently or reject with 400).

## CLI

```bash
python tools/reach.py install [--edition public|admin] # frontend only; public default
python tools/reach.py install-runtime [--no-start] [--no-restart] [--tunnel ngrok|cloudflared|none]
python tools/reach.py install-runtime --extension-only # existing runtime: preserve other components/settings
python tools/reach.py status                 # relay + tunnel + public URL
python tools/reach.py start|stop|restart     # manage relay + tunnel
python tools/reach.py publish                # push current URL to the pointer gist
python tools/reach.py register-autostart     # logon/startup: relay + tunnel + publish
python tools/reach.py settings [key [value]] # read/update settings live; keys may be
                                             # dotted: models.gpt-4o.temperature 0.7
python tools/reach.py models list|add|remove # manage model aliases live
python tools/reach.py stats [-v]             # today's usage + breakdowns
python tools/reach.py logs [--limit N] [--status 4*] [--model gpt-4o]
python tools/reach.py test                   # live upstream completion test
python tools/reach.py update                 # git pull + reinstall (upgrade path)
python tools/reach.py uninstall --all        # remove panel + stop everything

### The chat CLI (`tools/reach-cli.py`)

A terminal suite for using the endpoint - stdlib-only, streaming. The protected
subscription endpoint uses `REACH_KEY`; custom providers use an explicit
`--key-env ENV_NAME` reference (or `--key`). A relay on the same machine needs none:

```bash
python tools/reach-cli.py chat                # interactive REPL (/help for commands)
python tools/reach-cli.py ask "question"      # one-shot answer
python tools/reach-cli.py ask "…" --web       # grounded in live web search
python tools/reach-cli.py web "question"      # search → read top pages → cited answer
python tools/reach-cli.py models              # list served aliases
# flags: --model gpt-4o | --base URL | --key sk-reach-… | --system "…" | --no-stream | --no-color
```

Replies from reasoning models carry the same thought mark REACH Studio paints
on its bubble — `ai ▸ 💭... answer ...💭` — and `/thought` expands the hidden
reasoning. In the managed-screen chat UI, hovering the mark with the mouse
opens a scrollable `thought` box, including while the reply is streaming. Move
the mouse into the box to read it, or click the mark or box to pin it open.
The mouse wheel scrolls the box under the pointer; PageUp/PageDown scroll a
pinned box. Scrolling up holds your reading position as new reasoning arrives,
and scrolling to the bottom resumes following it. Click `x`, click the pinned
mark again, or click outside to close it. Terminals without pointer reporting
can still use `/thought` to expand the reasoning. The mark is
transcript chrome only: piped (`--no-color` / non-TTY) output stays exactly
what the model sent.

Chat navigation stays active during a reply. Use the wheel over chat or
PageUp/PageDown to browse earlier output; reaching the bottom resumes following
the answer. Tool calls use a clickable `>` that expands arguments and results
beneath the call and becomes `v`; click again to collapse it. These controls
preserve the follow-up draft and its cursor while the model keeps answering.

CLI chats start fresh: Studio conversation history, agent instructions,
SOUL.md, and MEMORY.md are not imported into ordinary chat. Address a Studio
agent explicitly to use its instructions and durable files for that message:

```text
@agents
@Atlas review this project
@"Agent Name" explain the next step
@persona:PERSONA_ID check the implementation
@conversation:CONVERSATION_ID continue our CLI discussion
```

`@agents` (or `/studio list`) lists detected agents, and Tab completes an
initial `@` address. Names with spaces use quotes; duplicate names use the
listed kind and ID. The Windows CLI reads the existing `%APPDATA%\Reach Studio`
profile files directly, so Studio can be closed. Access is read-only. It does
not create memory files or change Studio's saved agents.

Each addressed agent has its own fresh CLI conversation, plan, and retry state
for this session. Repeating the same address continues that agent's CLI
conversation. A message without an address returns to ordinary chat. Include
the address again on follow-ups to keep speaking to the same agent. The
selected instructions and SOUL keep their first 4,000 characters in the prompt;
memory keeps its newest 4,000 as historical data. The selected-context tool can
read the full bounded files when needed. Prior Studio chat messages remain
outside the CLI conversation.

Manage OpenAI-compatible providers in the REPL or through the source entry script:

```text
/endpoint
/endpoint select
/endpoints add my-provider https://provider.example/v1 --key-env PROVIDER_KEY
/endpoints list
/endpoints test my-provider
/endpoints select my-provider
/endpoints edit my-provider https://provider.example/api/v1 --no-key
/endpoints remove my-provider
python tools/reach-cli.py endpoints list
python tools/reach-cli.py endpoints test my-provider
```

In a terminal, `/endpoint`, `/endpoints`, and `/settings connection` open a
keyboard picker with the current connection highlighted. Use **↑/↓** (or
**←/→**) to move, **Enter** to select, and **Esc** or **Ctrl+C** to cancel.
**Home/End** jump to the first or last row; **PgUp/PgDn** page through long
lists. Choose **Add endpoint** to save a new connection, or **Manage endpoints**
to test, edit, remove, or view details. Edit/remove offer only custom connections;
removal asks you to choose Keep or Remove, with Keep selected first.

Missing saved endpoint names use the same picker. Authentication offers
Keep current, No API key, or Use an environment variable; typing is needed only
for new names, URLs, and environment-variable references. Menus preserve the
chat transcript, composer, and scroll position, including through resize.
Explicit `list` and direct named commands remain available, and redirected
input/output keeps the plain text flow. `/endpoint` is an alias;
`ls`, `update`, `check`, `use`, `rm`, and `delete` name the same operations.
The protected `local`, `subscription`, and `public` alias cannot be overwritten
or removed. Removing the active custom endpoint selects local and clears its
model. A selected named endpoint resumes on startup; a custom connection also
restores its saved model, since some providers require an explicit model on
every request. Selecting a custom connection offers the model picker using its
model-discovery result. Chat automatically restores the saved workpath and model;
explicit flags take precedence. `--continue` also restores choices for one-shot
commands. Registry records share the existing session config
and store credential environment names only. Custom endpoints never inherit
the subscription credential. Credential-bearing URLs are rejected.

Credential references use the current process environment. On Windows, if a
variable is absent from the process, the CLI also checks its saved User then
Machine environment value. This lets a terminal use a key saved after its
parent app started. An explicitly empty process variable stays empty; resolved
key values are never copied into the CLI config. Reselecting the current
endpoint preserves an explicit `--key` or `--key-env` override.

Every `/help`, `/settings`, and endpoint invocation schedules one model-metadata
refresh. Concurrent refreshes for the same endpoint and credential coalesce.
The three-second default discovery deadline leaves the editor responsive;
cached, loading, stale, and failed states are shown explicitly. This only reads
model IDs, with a bounded preview; no model weights or completions are downloaded.
Direct endpoint commands wait for that same scheduled refresh before exiting.
The installed `signalreach` launcher currently routes arguments to the runtime
manager, so use the source script for direct endpoint commands; slash commands
work in the bare `signalreach` chat after a normal restart.

Chat remembers the last conversation in each working directory, including isolated
`@agent` conversations, `/retry` text, agent mode, streaming choice and custom
system text. Theme, layout, companion and connection choices continue to use
`~/.config/reach-cli/config.json`. Versioned conversation checkpoints live in its
`sessions/` subdirectory (`REACH_CLI_STATE_DIR` overrides that location); each
CLI window writes its own atomic file. The most recently active window wins on
reopening; an older idle window closing does not overwrite it. `/clear` clears
the current conversation and its retry text immediately. `--new-session` starts
an empty conversation while keeping connection and appearance preferences.
Because this Windows `signalreach` wrapper routes arguments to the runtime manager,
use `python tools/reach-cli.py --new-session` for that flag, or `/clear` in chat.
The bare wrapper explicitly chooses the folder it is launched in; `/workpath`
chooses another folder for that session. Explicit workpaths select their own saved
conversation rather than importing another folder's chat.

Checkpoints contain user/assistant text only, with known credentials and common
secret fields redacted. Tool output, tool controls, private Studio/system context,
reasoning, queued commands, drafts, processes and approval grants are omitted.
Reopening restores text without issuing a completion or executing anything;
unfinished activity is marked interrupted and permissions start with fresh prompts.
Explicit `/settings conversation` permission choices still apply during the current
session. Partial responses are checkpointed at most once a second and flushed on
reply boundaries. Missing, malformed and unsupported checkpoints are skipped
without changing the original files; version-0 text checkpoints are supported.
If model metadata confirms a saved model is gone, built-in connections use their
auto model and custom connections use the first served model, with a notice;
an empty custom catalog requires `/model`. Offline discovery retains the saved
choice. Model metadata is checked on the next explicit user turn, never by sending
a completion during restoration. Transient menus, tool-detail expansion and scroll
positions start fresh. Checkpoints are capped at 8 MiB and 2,000 messages per scope;
save failures show a warning. Older per-window files remain available on disk.
Credential filtering is best effort for known values and recognizable secret
patterns; arbitrary secrets in ordinary prose can remain. Checkpoints are local
plain-text JSON. `/clear` resets restoration but does not erase older per-window
files or the existing readline command history.

`/settings` shows the settings sections and cached endpoint/model status.
`/settings edit` opens a command editor; enter section commands there and type
`back` to return to chat. CLI preferences are saved in the existing config file
and restored on startup. Existing endpoint, model, workpath, layout, theme, and
companion commands remain available through the settings sections.

```text
/settings connection
/settings appearance
/settings conversation set approvals auto-all
/settings conversation set reviewEdits true
/settings budgeting set maxTokens 32768
/settings budgeting set maxRounds 100
/settings budgeting reset
```

The CLI's generation, timeout, retry, agent-round, and workpath-context budgets
affect its next requests and runs. Approval modes are `prompt`, `auto-read`, and
`auto-all`; file review is an independent preference. An untouched config keeps
the previous runtime behavior. CLI context controls apply to its workpath file
listing. Studio's symbol retrieval, context compression, teams, Jev, and MCP
tools are configured through the Studio settings scope.

`/settings studio` exposes every REACH Studio settings section through an
authenticated connection to the running Studio app. It edits that Studio
profile using the same validation and credential store as the desktop forms.
Start Studio from this updated source or a build containing these changes;
an older installed Studio does not expose the settings connection. CLI-local
settings remain usable when Studio is closed.

```text
/settings studio connection
/settings studio connection set CONNECTION_ID model MODEL_ID
/settings studio connection select CONNECTION_ID
/settings studio connection test all
/settings studio set jevEnabled true
/settings studio key jev TYPESAFE_API_KEY
/settings studio appearance set pageLayout full-width
/settings studio mcp
/settings studio mcp add docs stdio node server.js
/settings studio mcp set docs args ["server.js", "--port", "8080"]
/settings studio mcp test docs
/settings studio conversation list
/settings studio conversation set CONVERSATION_ID reviewEdits true
/settings studio budgeting global
/settings studio budgeting global preset heavy
/settings studio budgeting CONVERSATION_ID set maxRounds 100
/settings studio budgeting CONVERSATION_ID inherit
/settings studio budgeting global help maxTokens
/settings studio engines
```

Studio budgeting reads the desktop's shared schema: all 42 fields, the Balanced,
Heavy, and Unrestricted presets, global/conversation scope, inheritance, and
field-specific zero semantics. `requestPacing`, `requestPacingRpm`, and
`maxConversations` are global-only. Keys are set using an existing environment
variable name, or explicitly removed with `clear`; saved secrets are never
displayed. MCP `add-file PATH` and `edit-file NAME PATH` accept a JSON server
object, including environment variables or headers; values such as
`"@env:DOCS_API_KEY"` resolve from the CLI process environment. Connection/MCP
edits preserve omitted secret fields. Stale desktop forms refuse to overwrite
newer CLI edits and provide a button to reload the saved values.

Agent mode exposes 38 executable tools. `/tools` lists the catalog and
`/tools QUERY` searches it. The additions include structured file and JSON
operations, Git inspection, argument-based commands, and owned-process start,
list, output, wait, and stop. File writes and command/process execution retain
approval gates; paths stay within the workpath. Native model requests start
with 11 core schemas, and `tool_discover` enables up to five relevant additional
schemas. Providers explicitly rejecting native tools receive one narrowly
classified retry using the existing fenced tool protocol. Optional external
app integrations are not part of this local catalog.

Greetings and direct conversational answers finish without a plan or tool
call. After tool results, a final answer with the provider's normal `stop`
signal also ends the turn when no plan items or tool calls remain. The CLI
does not request extra plan updates just to obtain a completion marker. If
the answer arrived before the last plan update, one successful update that
closes the plan can finish the turn. Explicit completion and blocked statuses
remain supported, including for endpoints without finish metadata. Truncated
or filtered responses pause without executing their tools. Repeated
plan updates, failed tools, and rejected completion pause after three rounds
without progress; advancing plan items and successful task tools keep running.
Send `continue` to resume a paused task with its plan and tool evidence,
including after a provider error or cancellation. A new request starts its own
recovery state and does not inherit old tool results.

Interactive chat keeps the new CLI's rectangular input box pinned below the
transcript, including while the model streams. Its stdlib editor retains the
draft and cursor in memory; one renderer reflows the transcript and footer on
window resizing. Windows Unicode input, wrapped drafts, history, and command
completion use native console events. Plain or piped terminals retain the
line-oriented interface. `chat -p "question"` submits that initial turn and
keeps the chat open; `-p "question"` alone is a one-shot request.

The composer also stays live while a reply streams: press **Enter** to queue
a follow-up — it echoes as `you ▸ …` immediately and fires the moment the
reply completes, in order. Pressing **Enter** again on an empty composer
sends the queued follow-up now, ending the current reply early. Stopping a
reply holds the queue until the next completed turn, and a half-typed draft
carries into the next prompt.

The stationary title box has an animated companion in place of the mini
terminal. Choose `/pet cat`, `/pet owl`, or `/pet bulldog` (a micro bulldog),
or press **Ctrl+T** to cycle through them without disturbing your draft.
They blink, groom, stretch, and nap while idle; tap a keyboard as you type;
walk over to their bowl and snack while waiting for the model; and celebrate
a completed response. Agent tool rounds keep them busy until the final
answer. `/pet pause` freezes motion and `/pet resume` restores it. The pet
and motion preference are saved locally and restored on the next chat launch.
Your pet also acts as the AI's avatar: it ponders during reasoning, talks and
gestures while answering, reads or searches with the tools, and works at its
keyboard during file edits and commands. Its status speaks in first person
("I'm thinking...", "I'm answering...", "I'm searching...") and follows the
actual request and tool lifecycle. Pausing motion keeps this status live.
Sprites shrink with the terminal and do not appear in piped output.
The header owns a reserved top band, with a blank separator when the window
has room. Pet and telemetry updates repaint that band independently, preserving
the chat cursor, transcript, scroll position, and open thought bubble. Long
drafts scroll inside the composer instead of shrinking the header. Detailed
pet artwork packs eight tiny pixels into each terminal cell; the chat's font
size stays unchanged.

Use `/feed` to fill the bowl, `/pat` to pet your companion, and `/treat` to
offer a biscuit. The same actions are available as `/pet feed`, `/pet pet`,
and `/pet treat`; `/pet status` shows its mood and care instructions. These
care commands run immediately even while a response streams, with feedback
and animations confined to the header. Feeding sends the pet to its bowl;
pats bring affectionate gestures and hearts; treats get nibbled with delight.
After five minutes without care the pet asks for attention. After ten it
gets angry, refuses food and pats, and accepts only treats. Three treats earn
forgiveness, with the remaining count shown in the header. Any accepted care
keeps a content pet happy; typing and automatic snack animations do not count.
Each companion starts content when first selected and keeps its own mood for
the current CLI session, including when you switch away and back. A fresh
CLI session starts content again, with no penalty for time spent away.
Pausing animation still allows care and keeps mood updates visible. Care
never changes the model's response, and its current activity stays in the
header while the pet reacts.

Tool calls start collapsed with a plain `>` arrow. Click the arrow or its
summary row to expand the arguments, edit preview, and result underneath;
the arrow becomes `v`, and clicking it again collapses the details. Long
results use the transcript's normal scrolling and wrapping. Disclosures
also work during a response and leave the draft and cursor in place.
Plain or piped output keeps the compact call and result lines.

Transcript prose wraps at word boundaries, including summaries and expanded
tool details. A word moves to the next row when it fits there; only tokens
wider than an entire row require splitting. Fenced code uses the available
reply width, preserves indentation, marks visual continuations with `↳`, and
colors common labelled languages. The managed transcript retains source lines
so existing paragraphs, commands, and code borders reflow on window resize.

Use **Page Up / Page Down** or the **mouse wheel** to scroll earlier output
while the input footer stays pinned. The `scroll` indicator shows your place;
scrolling to the bottom resumes live output. Your draft and cursor remain in
place while browsing history. Scrolling also works while a response streams
or an agent is working. Typed input stays in order for the next chat prompt;
text typed before an approval prompt cannot approve that action.

Web mode ports SimpleRAG's websearch: DuckDuckGo HTML scraping (lite
fallback), rotating user agents, rich answer modules, page excerpt fetch,
and a grounding prompt with `[n]` citations. Auto-discovers the endpoint
(local relay → public pointer gist).
```

## Architecture

```
any OpenAI client ──► https://<tunnel>/v1  (public URL · API key required)
                          │
                 reachd.py  (127.0.0.1:20777, stdlib-only relay)
                          │  injects OmniRoute key server-side
                          │  alias → codegpt/codegpt-gpt-4o pinning
                          │  token-bucket rate limits (per-IP + global + daily)
                          │  API-key check + failed-attempt lockout + IP lists
                          │  SQLite analytics (requests, tokens, latency)
                          │  upstream retry + circuit breaker + concurrency cap
                          ▼
             OmniRoute http://127.0.0.1:20128/v1
                          ▼
              your configured upstream provider
```

- The relay binds **loopback only**; the tunnel exposes just the key-gated relay surface. OmniRoute's dashboard and API keys are never reachable from outside, and the relay's admin API (`/_reach/*`) refuses non-local clients even if the bind host is widened.
- `/v1/models` serves exactly the enabled aliases; anything else returns `model_not_found`.
- Rate limiting protects your upstream: per-IP requests/minute + daily token budget, a global cap, and burst headroom (all tunable in Settings).
- Requests are logged locally (IP, model, tokens, latency) for the Usage/Logs pages and pruned on the configured retention.

## Security

The relay is meant to be reachable by the people its host chooses and nobody
else. The defaults are set up that way; nothing here needs to be switched on.

**Who can use it**

- **API key required.** Every request to `/v1/models` and `/v1/chat/completions`
  needs `Authorization: Bearer sk-reach-…` (or `X-Reach-Key`). Keys are 128-bit
  random, compared in constant time, and can be created, disabled and named in
  Settings → *Client API Keys*. Give each person their own key so you can turn
  one off without touching the rest.
- **You, on the host machine, need no key.** A request counts as local only if
  it comes over loopback, carries no proxy headers, names a loopback `Host`, and
  has no foreign `Origin`. The last two matter: your own browser also connects
  from `127.0.0.1`, so without them any web page you visit could drive the relay
  (or its admin API) as you, including through DNS rebinding. Set
  `access.local_bypass` to `false` if you want local tools to present a key too.
- **The admin API (`/_reach/*`) is local-only**, or needs the per-install
  `X-Reach-Admin` token. Handing out a key (`/_reach/keys/ensure`) is local-only
  even with that token.

**Getting a key**

```bash
python tools/reach.py key                  # prints the default key (run on the host)
python tools/reach.py key --name alice     # a separate key for one person
```

In Docker there is no panel, so ask the relay from inside the container:

```bash
docker exec reachd python -c 'import urllib.request as u,json;r=u.Request("http://127.0.0.1:20777/_reach/keys/ensure",data=b"{\"name\":\"Default\"}",headers={"Content-Type":"application/json"});print(json.load(u.urlopen(r))["key"])'
```

Change `Default` to any name for a separate key. The container's port is only
reachable with a key from outside; the container's own healthcheck runs locally
and needs none.

**Hardening that is on by default**

- **Lockout.** Eight wrong keys or admin tokens from one address locks it out
  for five minutes (`access.auth_fail_limit`, `access.auth_lockout_s`). A locked
  address is refused *before* its credential is compared, so it cannot keep
  guessing. A page in your browser is counted separately from you, so it cannot
  lock you out of your own relay.
- **Client IPs can't be forged.** `X-Forwarded-For` / `Cf-Connecting-Ip` are
  believed only from loopback (the local tunnel) or `access.trusted_proxies`.
  Otherwise a direct client could claim any address and slip past the IP lists.
- **Per-key caps.** Each key carries its own `rate_limit_rpm`, `tokens_day` and
  `expires_at`, editable in Settings → *Client API Keys* or through
  `PATCH /_reach/keys/<id>`. They are metered against the **key**, not the
  address, so one holder cannot reset an allowance by changing network and
  several people behind one address are not charged for each other. A key can
  only ever be more restrictive than the shared limits, never looser. An
  expired key is refused with `key_expired` and — because it is identified
  rather than guessed — never counts toward the failed-attempt lockout.
- **IP allow / block lists** (addresses or CIDR) apply to every public route,
  checked before the key.
- **`/health` is redacted for remote callers** — no internal upstream addresses,
  config errors, or the addresses of in-flight requests.
- **`reset` keeps your access control.** It used to drop your keys and turn the
  key requirement off.
- **Audit trail.** Lockouts, key creation and any loosening of access settings
  are recorded (never key values) and shown under `/_reach/audit`.
- Refused requests appear in the request log as `auth_failed` / `auth_missing`.

**Upgrading an existing install.** The first start after upgrading switches
`key_required` on once, since older installs served anyone with the URL. Your
existing key keeps working. If you want it open again, turn it off in Settings;
it will stay off. Re-run `python tools/reach.py install-runtime` so the panel picks up
the new Settings fields and the fixed *Add to SimpleRAG* button, then restart.

**If you put your own reverse proxy in front** (nginx, Caddy, a Tailscale
funnel via `public_url_override`): a proxy that adds no `X-Forwarded-For` makes
its traffic look local and skip the key. Either make it add the header, or set
`access.local_bypass` to `false`. The relay warns at startup when
`public_url_override` is set with the bypass on.

**What this does not do.** A key is a bearer secret: anyone you give it to can
use it, from anywhere, until you disable it or it expires. Daily token budgets
reset at 00:00 UTC and are not prorated. The tunnel
URL is published to a public gist, so assume it is known — the key, not the URL,
is what protects the relay. TLS comes from the tunnel.

## Requirements (self-hosting)

- Python 3.8+ (stdlib only — no pip installs)
- A running local [OmniRoute](https://github.com/diegosouzapw/OmniRoute) with a codegpt connection (the installer auto-detects its API key)
- `ngrok` (winget) or the cloudflared binary that ships with OmniRoute, for public hosting

## Development

```bash
python -m unittest tests.test_reachd tests.test_reach_cli -v   # relay + CLI tests, stdlib only
git config core.hooksPath .githooks                            # once per clone
```

The hooks are worth enabling: `commit-msg` checks the subject is a Conventional
Commit, and `pre-commit` regenerates the plan's measured baseline so a change to
a file it counts cannot land one commit behind the tree and turn CI red.

`main` is the development branch: branch off it, open a PR, and merge with squash. The PR title is the only string release-please parses, so it must be a Conventional Commit (`feat:`, `fix:`, `fix!:`, …) — CI and the `commit-msg` hook both enforce that. Merging the release PR tags the version and rewrites every version string in the repo.

## License

MIT — © 2026 Michael Anthony Falabella
