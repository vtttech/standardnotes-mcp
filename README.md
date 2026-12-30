# standardnotes-mcp

![standardnotes-mcp: your encrypted Standard Notes vault, connected to your AI apps, on your terms.](https://raw.githubusercontent.com/vtttech/standardnotes-mcp/main/assets/overview.png)

[![npm](https://img.shields.io/npm/v/standardnotes-mcp)](https://www.npmjs.com/package/standardnotes-mcp) [![standardnotes-mcp MCP server](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp/badges/score.svg)](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp)

A private [MCP](https://modelcontextprotocol.io) server that implements the **Standard Notes protocol 004 (end-to-end encryption)** and gives AI assistants (Lumo, Claude, Kimi, or any MCP client) access to your [Standard Notes](https://standardnotes.com) vault - with per-client tag scopes and per-note rules enforced in the server, not by asking the AI nicely.

**Built for free Standard Notes accounts.** Standard Notes includes end-to-end encryption on its free plan, so you get a private, AI-connected notes vault - with links, backlinks, ranked search, templates and weekly notes - without paying for a subscription. Paid Standard Notes features work when your account has them.

## At a glance

| | Free SN account | Paid SN account (Productivity / Professional) |
|---|---|---|
| E2EE, OS-keychain login, no secrets in AI configs | Yes | Yes |
| Read, search, query, create and edit notes | Yes (plain-text notes) | Yes (all note types) |
| Relevance-ranked, typo-tolerant search | Yes | Yes |
| `[[Wikilinks]]`, backlinks, frontmatter queries | Yes | Yes |
| Templates, daily / weekly / monthly notes | Yes | Yes |
| Tag scopes and per-note AI rules | Yes | Yes |
| Tasks, export | Yes | Yes |
| Native Standard Notes note links | Read only | Read and create |
| Note history | Recent revisions only | Longer history, by plan |
| Nested tags, Super notes | No (paid SN features, [details](./docs/free-vs-paid.md)) | Yes |
| Attachments | Not supported yet ([Roadmap](./docs/roadmap.md)) | Not supported yet |

## Why

- **No credentials in your AI client's settings.** A one-time login stores the session in the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service). Client configs hold only your email and a name - nothing secret.
- **E2EE intact.** Your password is used once at login and discarded; the derived encryption key is stored only in your OS keychain. Standard Notes' servers see ciphertext only, same as the official apps.
- **Per-AI control.** Confine each AI client to specific tags, mark notes read-only or invisible per client, and know that every rule is enforced server-side - a misbehaving or prompt-injected model cannot reach what the server refuses to serve.
- **Local only.** stdio transport, no network port opened by the server, no model or index on disk. Search, links and templates all run in memory on this machine. (The optional [`--web` setup page](./docs/setup.md#browser-setup) briefly listens on `127.0.0.1` while it runs; the MCP server itself opens no port.)

## How it works

Your AI app starts `standardnotes-mcp` as a local process. It reads the keychain session, syncs and decrypts the vault in memory, enforces tag scopes and per-note rules, then answers tool calls - the Standard Notes server sees ciphertext only, and nothing leaves the machine except the sync traffic and whatever the AI itself reads. Tools take note UUIDs, not titles: the AI finds a note with `notes_search`, then reads or edits it.

Each AI app runs its own copy of the server, from its own config: `SN_EMAIL`, `SN_CLIENT_NAME` and, optionally, `SN_READ_TAGS` and `SN_DENY_TAGS` for its scope. Two apps can therefore see different parts of the same vault.

## Requirements

- [Node.js](https://nodejs.org/en/download) 20 or newer (the LTS download is fine). Check with `node --version` in a terminal.
- Windows / macOS / Linux with a working OS keychain (Linux: see [docs/platforms.md](./docs/platforms.md#linux))
- A Standard Notes account on protocol 004 (any account created or upgraded since 2020) - free or paid

**macOS:** Node.js is not preinstalled. Install the LTS from [nodejs.org](https://nodejs.org/en/download) or with Homebrew (`brew install node`). If `npm install -g` fails with `EACCES`, either run it with `sudo` or use Homebrew's Node, which needs no sudo. The first run may ask whether `node` can use your Keychain: choose **Always Allow**; **Deny** leaves the server unable to read its session. After setup, quit Claude Desktop with **Cmd+Q**, not just closing the window, or it keeps the old settings. More: [docs/platforms.md](./docs/platforms.md#macos).

## Quick start

```bash
npm install -g standardnotes-mcp
standardnotes-mcp-setup --web
```

Setup opens a page in your browser, served by your own computer on `127.0.0.1` with a one-time link: sign in (skipped when a session is already stored), tick the AI apps to connect, and select the check box for each tag an app may see. It writes each app's MCP settings, backing up the old ones first, and shows what it wrote and where. Prefer typed prompts? `standardnotes-mcp-login` runs the same steps in the terminal; flags and link rules are in [docs/setup.md](./docs/setup.md).

| Command | What it does |
|---|---|
| `standardnotes-mcp-setup --web` | The setup in your browser: sign in, pick apps, pick tags, write the configs. One-time link, good for 10 minutes: `--no-open` prints it instead of opening it, `--port N` fixes the port. [Details](./docs/setup.md#browser-setup) |
| `standardnotes-mcp-login` | Log in, then connect AI clients from the terminal. `--no-setup` logs in only (re-login, or add another account) |
| `standardnotes-mcp-setup` | Connect or reconfigure AI clients later (logs in first if no session exists) |
| `standardnotes-mcp-logout <email>` | Wipe the keychain session - revokes MCP access without touching your SN password |
| `standardnotes-mcp-install [desktop] [code]` | Non-interactive: add the server to Claude Desktop and/or print the Claude Code command |
| `standardnotes-mcp` | The MCP server itself; AI clients start it, you don't need to |

**Installing with an AI assistant?** Point it at [docs/install-with-ai.md](./docs/install-with-ai.md): the steps in order, a check after each one, and the rules it must follow (it never asks for your password).

**From a source checkout:** `git clone`, `npm install`, `npm run build`, `npm run setup` - see [docs/setup.md](./docs/setup.md#from-source).

**Updating:** `npm install -g standardnotes-mcp@latest`, then fully restart your AI clients. What changed in each version is in [CHANGELOG.md](./CHANGELOG.md).

## Connecting AI clients

Setup connects [Claude Desktop](./docs/clients.md#claude-desktop), [Claude Code](./docs/clients.md#claude-code) (the same entry also serves the VS Code extension), [Cursor](./docs/clients.md#cursor), [Lumo](./docs/clients.md#lumo-custom-mcp-settings), [ChatGPT](./docs/clients.md#chatgpt), [Kimi Code](./docs/clients.md#kimi-code-cli) or [any custom client](./docs/clients.md#manual-json-config). It gives each app a name (`SN_CLIENT_NAME`) that per-note rules match, and writes its tag scope as `SN_READ_TAGS`; settings you added by hand, such as `SN_DENY_TAGS` or `SN_READ_ONLY`, are kept. One section per app, with paths for macOS, Windows and the Microsoft Store build, is in [docs/clients.md](./docs/clients.md).

## What it does

- **Search**: relevance-ranked, typo-tolerant full-text search, with exact-title, title-only and regex modes, one snippet per hit and frontmatter fields on every row. Read [docs/search-and-links.md](./docs/search-and-links.md#search).
- **Links and backlinks**: `[[Wikilinks]]` and native Standard Notes links, unresolved links and titles shared by several notes. Read [docs/search-and-links.md](./docs/search-and-links.md#links-and-backlinks).
- **Templates and daily notes**: copy a template into a new note with placeholders filled; daily, weekly and monthly notes, in your own title format. Read [docs/templates-and-daily.md](./docs/templates-and-daily.md).
- **Scopes and AI rules**: confine each AI to tags, mark notes read-only or invisible per client, and know that every rule is enforced in the server. Read [docs/scopes-and-rules.md](./docs/scopes-and-rules.md).
- **Free vs paid**: what works on a free Standard Notes account, what is limited, and how the plan is detected. Read [docs/free-vs-paid.md](./docs/free-vs-paid.md).
- **Tools and settings**: every tool and the optional groups in [docs/tools.md](./docs/tools.md); every `SN_*` variable in [docs/configuration.md](./docs/configuration.md).

## Companion editor: Frontmatter MD Editor

Per-note rules live in a note's frontmatter (`ai: read-only`, `ai-claude: no-access`). Standard Notes' own editors show that block as raw text at the top of every note, which makes the rules harder to read and easier to mistype. [Frontmatter MD Editor](https://github.com/vtttech/standardnotes-frontmatter-md-editor) is a companion plugin built for this server: it renders the markdown note and folds the frontmatter into a one-line bar, where each AI permission becomes a coloured badge (green `ok`, amber `read-only`, red `no-access`), other keys sit beside them, and **Show** opens the block for editing.

It reads frontmatter by the same rules as the server, so the bar shows at a glance what each AI may do with the note, and notes the AI edits stay in the editor. With `SN_NEW_NOTE_EDITOR=frontmatter-md-editor` - which the browser setup sets for you on a paid account - new notes open in it too.

The plugin is optional: the server enforces per-note rules whether or not it is installed. Custom plugins need a paid Standard Notes account; on a free account frontmatter still works, it just shows as text. Install it in Standard Notes under **Preferences > Plugins > Install Custom Plugin** with:

```
https://vtttech.com/plugins/frontmatter-md-editor.json
```

More: [docs/scopes-and-rules.md](./docs/scopes-and-rules.md#frontmatter-md-editor-plugin).

## Security

The AI model is fully bound by the server: refused content never enters its context. The client app is mostly bound - scopes and identity come from config you wrote, check them with `server_status`. Code running as your OS user is not bound: an agent with shell access can read the keychain or the server's memory. Deletes can be permanent, client identity is trusted from config, decrypted notes live in memory, and self-hosted servers need HTTPS. Full detail: [docs/security-model.md](./docs/security-model.md) and [SECURITY.md](./SECURITY.md).

## Docs

- [docs/install-with-ai.md](./docs/install-with-ai.md): step-by-step install for an AI assistant (or a person), with checks and rules
- [docs/setup.md](./docs/setup.md): browser setup (`--web`) and its one-time link, flags, from-source install, auth lifecycle
- [docs/clients.md](./docs/clients.md): one section per AI app, and the manual JSON config
- [docs/scopes-and-rules.md](./docs/scopes-and-rules.md): tag scopes, `SN_READ_ONLY`, per-note `ai:` rules, the Frontmatter MD Editor plugin
- [docs/free-vs-paid.md](./docs/free-vs-paid.md): the full feature table and plan detection
- [docs/search-and-links.md](./docs/search-and-links.md): ranking, fuzzy and exact search, previews, frontmatter fields, wikilinks and backlinks
- [docs/templates-and-daily.md](./docs/templates-and-daily.md): templates, shared templates, daily, weekly and monthly notes
- [docs/tools.md](./docs/tools.md): every tool, the optional groups, resources and prompts
- [docs/configuration.md](./docs/configuration.md): every `SN_*` setting in one table
- [docs/platforms.md](./docs/platforms.md): macOS, Windows and Linux notes
- [docs/security-model.md](./docs/security-model.md): what each layer stops
- [docs/roadmap.md](./docs/roadmap.md): planned features
- [docs/development.md](./docs/development.md): tests, lint, build, contributing
- [docs/troubleshooting.md](./docs/troubleshooting.md): common errors and fixes
- [docs/self-hosted.md](./docs/self-hosted.md): self-hosted server setup
- [docs/protocol-004.md](./docs/protocol-004.md): encryption protocol notes
- [docs/index.html](./docs/index.html): this overview as a web page (GitHub Pages)

## Listings

- **npm:** [standardnotes-mcp](https://www.npmjs.com/package/standardnotes-mcp)
- **Glama:** [vtttech/standardnotes-mcp](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp): browse the server's tools and check its quality score before installing.
- **MCP Registry:** `io.github.vtttech/standardnotes-mcp`

## License

MIT - see [LICENSE](./LICENSE). This project implements the Standard Notes protocol 004 (end-to-end encryption), see [docs/protocol-004.md](./docs/protocol-004.md). Cryptographic primitives by [libsodium](https://doc.libsodium.org). Developed in collaboration with [Lumo](https://lumo.proton.me), Proton's private AI assistant. Not affiliated with Standard Notes or Proton.

## Security and contributing

- [SECURITY.md](./SECURITY.md): security posture and how to report vulnerabilities
- [Contributing](./docs/development.md#contributing): build, test and lint locally, then open a pull request against `main`
