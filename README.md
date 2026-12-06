# standardnotes-mcp

[![npm](https://img.shields.io/npm/v/standardnotes-mcp)](https://www.npmjs.com/package/standardnotes-mcp) [![standardnotes-mcp MCP server](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp/badges/score.svg)](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp)

A private [MCP](https://modelcontextprotocol.io) server that gives AI assistants (Lumo, Claude, Kimi, or any MCP client) end-to-end-encrypted access to your [Standard Notes](https://standardnotes.com) vault — with per-client folder scopes and per-note rules enforced in the server, not by asking the AI nicely.

**Built for free Standard Notes accounts.** Standard Notes includes end-to-end encryption on its free plan, so you get a private, AI-connected notes vault — with links, backlinks, ranked search, templates and weekly notes — without paying for a subscription. Paid Standard Notes features work when your account has them; this server never uses the API to unlock a paid feature for a free account.

## At a glance

| | Free SN account | Paid SN account (Productivity / Professional) |
|---|---|---|
| E2EE, OS-keychain login, no secrets in AI configs | Yes | Yes |
| Read, search, query, create and edit notes | Yes (plain-text notes) | Yes (all note types) |
| Relevance-ranked, typo-tolerant search | Yes | Yes |
| `[[Wikilinks]]`, backlinks, frontmatter queries | Yes | Yes |
| Templates, daily / weekly / monthly notes | Yes | Yes |
| Folder scopes and per-note AI rules | Yes | Yes |
| Tasks, export | Yes | Yes |
| Native Standard Notes note links | Read only | Read and create |
| Smart Views | Only views your account already has | Yes |
| Note history | Recent revisions only | Longer history, by plan |
| Nested folders, Super notes | No — paid SN features ([details](#free-vs-paid-in-detail)) | Yes |
| Attachments | Not supported yet ([Roadmap](#roadmap)) | Not supported yet |

## Why

- **No credentials in your AI client's settings.** A one-time login stores the session in the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service). Client configs hold only your email and a name — nothing secret.
- **E2EE intact.** Your password is used once at login and discarded; the derived encryption key is stored only in your OS keychain. Standard Notes' servers see ciphertext only, same as the official apps.
- **Per-AI control.** Confine each AI client to specific folders, mark notes read-only or invisible per client, and know that every rule is enforced server-side — a misbehaving or prompt-injected model cannot reach what the server refuses to serve.
- **Local only.** stdio transport, no network port opened, no model or index on disk. Search, links and templates all run in memory on this machine.

## Requirements

- Node.js >= 20
- Windows / macOS / Linux with a working OS keychain (Linux: see [Platform notes](#platform-notes-linux))
- A Standard Notes account on protocol 004 (any account created or upgraded since 2020) — free or paid

## Quick start

```bash
npm install -g standardnotes-mcp
standardnotes-mcp-setup
```

`standardnotes-mcp-setup` is the whole onboarding: if no session exists it runs the login flow first (email, password, 2FA — the password is used once for key derivation and discarded), then walks you through connecting your AI clients. Re-run it any time to add or reconfigure a client.

| Command | What it does |
|---|---|
| `standardnotes-mcp-setup` | Connect AI clients (runs login first if needed) |
| `standardnotes-mcp-login` | Authenticate and store the session in the OS keychain (re-login, or add another account) |
| `standardnotes-mcp-logout <email>` | Wipe the keychain session — revokes MCP access without touching your SN password |
| `standardnotes-mcp-install [desktop] [code]` | Non-interactive: add the server to Claude Desktop and/or print the Claude Code command |
| `standardnotes-mcp` | The MCP server itself; AI clients start it, you don't need to |

**Updating:** `npm install -g standardnotes-mcp@latest`, then fully restart your AI clients.

**Upgrading from 2.x:** install as above and fully restart your AI clients. Your login carries over automatically (sessions saved under the old keychain name `mcp-standardnotes` are moved on first start). Re-running `standardnotes-mcp-setup` replaces the old `mcp-standardnotes` config entry with `standardnotes-mcp`.

### From source

```bash
git clone https://github.com/vtttech/standardnotes-mcp.git
cd standardnotes-mcp
npm install
npm run build
npm run setup
```

In a source checkout the commands are `npm run setup`, `npm run login` and `npm run logout -- <email>`, and the server is `dist/index.js`. After pulling changes, run `npm run build` and restart your AI clients.

## Connecting AI clients

`standardnotes-mcp-setup` offers Claude Desktop, Claude Code, ChatGPT, Kimi Code, Lumo, Cursor, or any custom client. For file-based clients (Claude Desktop, Cursor) it writes the config directly, with a timestamped backup; for the rest it prints a ready-to-paste snippet with the exact paths for your machine.

To configure a client by hand, with the package installed globally:

```json
{
  "mcpServers": {
    "standardnotes-mcp": {
      "command": "standardnotes-mcp",
      "env": {
        "SN_EMAIL": "you@example.com",
        "SN_CLIENT_NAME": "claude",
        "SN_READ_TAGS": "some-folder"
      }
    }
  }
}
```

- `SN_EMAIL` — which account (must match login exactly).
- `SN_CLIENT_NAME` — the client's **governance identity**; per-note rules like `ai-claude: ...` match against it. Set it explicitly so it comes from a config *you* wrote.
- `SN_READ_TAGS` — optional **folder scope** (see [scopes](#limiting-an-ai-to-folders-scopes)). Omit for full-vault access.

**Windows:** many clients can't start npm's `.cmd` command wrappers. If `"command": "standardnotes-mcp"` doesn't start, use `"command": "node"` with `"args": ["<path>\\standardnotes-mcp\\dist\\index.js"]`, where `<path>` is the output of `npm root -g` (for a source checkout, the path to its `dist\index.js`). `standardnotes-mcp-setup` writes this form for you.

Restart the client fully after changing its config.

### Connecting Lumo (Custom MCP settings)

Install the package and run `standardnotes-mcp-login` (or `standardnotes-mcp-setup`) first. Then in Lumo's MCP settings choose **Add MCP server**:

| Lumo field | Value |
|---|---|
| **ID** | `standardnotes-mcp` |
| **Display name** | `Standard Notes` |
| **Description (optional)** | `Search, read and edit notes in my Standard Notes vault.` — Lumo is sent this text; never put credentials in it. |
| **Transport** | `Local (command)` |
| **Command** | `node` (if Lumo can't find it, use the full path from `where node` / `which node`) |
| **Args (one per line)** | The absolute path to the server: the output of `npm root -g` followed by `\standardnotes-mcp\dist\index.js` (e.g. `C:\Users\you\AppData\Roaming\npm\node_modules\standardnotes-mcp\dist\index.js`), or `dist\index.js` in a source checkout — one line, no quotes |
| **Environment** | `SN_EMAIL=you@example.com` and `SN_CLIENT_NAME=lumo`, one per line; optionally `SN_READ_TAGS=...`, `SN_DENY_TAGS=...`, `SN_READ_ONLY=true` |
| **Secret environment** | Leave empty. Your session is in the OS keychain. Never put your Standard Notes password anywhere. |

Click **Add server**, then ask Lumo "how many notes are in my vault?" — the answer comes from `notes_stats` and reflects your scope. If it fails: wrong `node` path → full path in **Command**; "Cannot find module" → check **Args** (re-run `npm root -g`; in a source checkout, run `npm run build`); auth error → `standardnotes-mcp-login` and check `SN_EMAIL`.

## Free vs paid in detail

Standard Notes reserves some features for its paid plans. Most of those are enforced only inside the official apps, not by Standard Notes' sync server — so a third-party tool *could* create them for a free account. This server deliberately doesn't. It reads your plan from the account roles Standard Notes reports (there is no setting to override it), and when a request needs a paid feature it either falls back cleanly or refuses with reason `paid_feature` and a free alternative. Reading anything already in your account always works.

| Standard Notes feature | Free | Paid | What this server does on a free account |
|---|---|---|---|
| Plain-text notes | Yes | Yes | Full support, including frontmatter rules. New notes default to plain text. |
| Markdown and other editors | No | Yes | Saved as plain text, with a notice. The text is unchanged, so markdown syntax still reads fine. Existing notes keep their type. |
| Super notes (rich text) | No (read-only in the app) | Yes | Readable. Creating them or editing their content is refused. |
| Tags | Yes | Yes | Full support |
| Nested folders | No | Yes | Existing ones work. Creating or moving a folder under another is refused; top-level folders are fine. |
| Note-to-note links | No | Yes | `[[Wikilinks]]` in note text work on every plan. Native links made in the app are read; new ones are created only on paid plans. |
| Smart Views | No | Yes | Views from a past subscription can be read and run. `notes_query` offers the same kind of filtering on demand. |
| Note history | Recent revisions only | Longer, by plan | Only revisions your plan may view are listed or opened — the same window the app shows. |
| Daily Notebook view | No | Yes | Daily, weekly and monthly notes are ordinary notes and work on every plan; the app's Daily Notebook view itself stays a paid feature. |
| Files / attachments | No (SN's server refuses them) | Yes | Not supported yet on any plan |

Check what was detected with the `server_status` tool or the `sn://status` resource (`plan.standardNotes` and `plan.degradedFeatures`). Self-hosted servers: see [docs/self-hosted.md](./docs/self-hosted.md#paid-features-on-a-self-hosted-server).

## Links and backlinks

*Every plan.* Write `[[Note Title]]` in any plain-text or markdown note (also `[[Note Title|alias]]` and `[[Note Title#Heading]]`). `notes_links` shows a note's outgoing links, its backlinks, links that point nowhere, and titles shared by several notes; `notes_link` adds a link for you. Matching is by title, case-insensitive, and ignores links inside code.

Native Standard Notes links (made in the app, or Super note `@` mentions) are included too. On paid plans `notes_link` also creates a native link so it shows in the app's linked items.

A note the AI isn't allowed to see never appears as a backlink, and a link to it looks exactly like a link to a note that doesn't exist.

## Search

*Every plan.* `notes_search` ranks results by relevance — notes where your words appear in the title or more often come first — and tolerates small typos ("resturant" finds "restaurant", "meeting notse" finds "Meeting Notes"). Hits found only approximately are marked `fuzzy`. Use `sort: "updated"` for newest first or `fuzzy: false` for exact words only; `mode: "regex"` is still available.

Ranking uses only the notes the AI may see, so scores never reveal anything about hidden notes. Nothing is indexed to disk.

`notes_query` filters structurally, including on frontmatter properties: `{"keypath": "frontmatter.status", "operator": "=", "value": "active"}`, or `includes` for list fields like `frontmatter.tags`.

## Templates

*Every plan.* Put template notes in a top-level **Templates** folder (or name another with `SN_TEMPLATES_TAG`). `notes_create_from_template` copies one into a new note and fills placeholders:

`{{date}}` `{{time}}` `{{datetime}}` `{{title}}` `{{week}}` `{{month}}` `{{year}}`, plus any `{{name}}` you pass in `vars`.

The new note is filed in the template's own folders (except Templates). Placeholders without a value are left in place and listed back. Substitution is plain text — templates never run code.

## Daily, weekly and monthly notes

*Every plan.* `periodic_append` adds to the current period's note, creating it if needed: `Journal 2026-12-05`, `Week 2026-W49` (ISO weeks, Monday–Sunday) or `Month 2026-12`. `periodic_list` shows everything created in a day, week or month. `daily_append` / `daily_list` remain as shortcuts for the daily journal. Set `SN_PERIODIC_TAG` to file new periodic notes under a folder.

## Limiting an AI to folders (scopes)

*Every plan.* Standard Notes folders are tags, so scopes are tag-based. Set in the client's config, enforced in the server process:

| Variable | Effect |
|---|---|
| `SN_READ_TAGS=wsd` | **Allowlist.** The client sees only notes under the `wsd` tag *and its child tags*. Everything else behaves as if it doesn't exist. Creates must file under an in-scope tag; retags must keep one; tag changes only work inside the subtree; the scope root itself can't be changed by the client. |
| `SN_DENY_TAGS=journal,private` | **Blocklist.** Everything is visible *except* these tag subtrees. Deny wins over allow. |
| `SN_READ_ONLY=true` | Write tools are not registered at all — the AI only sees read tools. |

- "Out of scope" looks exactly like "doesn't exist" — in lists, search, stats, links, templates and every other tool.
- Combine freely: `SN_READ_TAGS` for the working set, `SN_DENY_TAGS` for carve-outs, `SN_READ_ONLY` for read-only clients.

## Per-note rules (frontmatter)

*Every plan; plain-text and markdown notes.* A note can declare how AIs may treat it with a YAML block at the top of its text:

```yaml
---
ai: read-only        # every AI: readable, never editable
ai-claude: no-access # Claude specifically: invisible
ai-kimi: ok          # Kimi specifically: full access (per-client beats global)
---
```

| Key | Meaning |
|---|---|
| `ai: ok` (or absent) | Full access |
| `ai: read-only` | Readable; every AI write is refused (`governance_read_only`) |
| `ai: no-access` | Hidden everywhere; reads and writes fail as "not found" |
| `ai-<name>: <policy>` | Per-client override, matched case-insensitively against `SN_CLIENT_NAME` |

**Protected notes** (protected in the Standard Notes app, needing a password or biometrics to open) are always invisible to the AI, like `ai: no-access`, even with `SN_GOVERNANCE=off`. Nothing about them is exposed: no title, body, dates, tags, counts, search results or links. Every read and write answers "not found", exactly as for a note that doesn't exist. This also covers Super notes, which can't carry frontmatter.

- **Write order matters**: to protect a note with `ai: no-access` + `ai-<name>: ok`, write the allow key FIRST, then the deny.
- **Fail-safe pattern for sensitive notes**: `ai: no-access` + `ai-<name>: ok`. A name mismatch then keeps the note hidden instead of exposing it.
- **Super notes can't carry frontmatter** — protect them with folder scopes.
- Manage keys with the `notes_frontmatter` tool or by hand in the app. An AI can't remove governance keys from a note it isn't allowed to edit.
- `SN_GOVERNANCE=off` disables enforcement entirely (not recommended).

## The security model — what each layer stops

1. **The AI model** — fully bound. Refused content never enters its context; no prompt, injection, or persuasion changes what the server serves.
2. **The client app** — mostly bound. Scopes and identity come from config *you* wrote. Check the `server_status` tool (or `sn://status` resource) for the active identity and policy.
3. **Code running as your OS user**: not bound. Any program running as you, including an AI agent with shell access, can still read your keychain or this server's memory and decrypt the vault without going through the MCP. This is a known limitation of keychain-based local tools. For a hard boundary, run AI agents that execute commands under a separate OS user, or point them at a test Standard Notes account.

**Things to know:**

- **Client identity is not verified.** Per-client rules (`ai-claude: ...`) trust `SN_CLIENT_NAME` from the client's config. Anything that can edit that config file can claim another client's name. If `SN_CLIENT_NAME` is unset, the client names itself in the MCP handshake, which any app can fake. Always set it, and treat AI client config files as sensitive.
- **Deletes can be permanent.** An AI with write tools can permanently delete notes, and Standard Notes cannot recover them. For clients that don't need to delete, use `SN_READ_ONLY=true` or a narrow scope. `SN_DELETE_ELICITATION=true` asks you before each delete, but only if the AI app supports MCP confirmation prompts; apps that don't support them delete without asking.
- **Decrypted notes live in memory.** While running, the server holds decrypted notes in RAM, which the OS can write to swap or hibernation files. Full-disk encryption (BitLocker, FileVault, LUKS) covers this.
- **Self-hosted servers need HTTPS.** The server does not refuse `http://` URLs. Use `https://` for anything other than `localhost`; see [docs/self-hosted.md](./docs/self-hosted.md).

**What the AI provider sees.** End-to-end encryption ends at this server, by design: it decrypts notes locally so the AI can read them. Whatever the AI reads is sent to that AI's provider — Lumo keeps chats under Proton's zero-access encryption; other providers keep them under their own policies. Folder scopes and `ai: no-access` decide what the AI ever sees.

Enforcement bounds what a tool call can **do** — it can't stop an agent from following bad instructions hidden in text it **reads** (prompt injection). Keep untrusted reading and sensitive sending (web, email, file tools) out of the same session.

## Tools

All tools validate input. Mutating note tools return size deltas so an accidental overwrite is visible without a re-read. **Plan** column: **Free** = works on free accounts; **Limited** = works on free with the restriction noted; **Paid** = needs a paid SN plan.

**Reading & finding**

| Tool | What it does | Plan |
|---|---|---|
| `notes_list` | Browse notes, newest-updated first; filter by folder (`includeDescendants` for subfolders) | Free |
| `notes_search` | Relevance-ranked, typo-tolerant full-text search, or regex; filters for folder, note type, date range, trashed; snippets and paging | Free |
| `notes_get` | Read one note: full content, an outline of its headings, or one heading's section | Free |
| `notes_query` | Structured filters (and/or/not over title, text, flags, note type, tag count, and `frontmatter.<key>`), in Standard Notes' Smart View format | Free |
| `notes_links` | Outgoing links, backlinks, unresolved and ambiguous `[[wikilinks]]` of a note | Free |
| `smartviews_list` / `smartviews_notes` | List your Smart Views and run one, evaluated locally | Limited — free accounts only have views from a past subscription |
| `notes_stats` | Vault statistics: counts, sizes, note types, cache age | Free |
| `notes_tasks` | Find markdown checkbox tasks across the vault | Free |
| `server_status` | Detected plan, limited features, active policy, sync health (same as `sn://status`, for clients without resource support) | Free |
| `templates_list` | List the notes in the Templates folder | Free |

**Writing & editing**

| Tool | What it does | Plan |
|---|---|---|
| `notes_create` / `notes_create_many` | Create one note, or up to 50 at once | Limited — plain text on free; Super refused |
| `notes_create_from_template` | Create a note from a template, filling placeholders | Limited — Super templates refused on free |
| `notes_update` / `notes_update_many` | Change text, title, type, folders; archive, pin, trash or restore | Limited — Super content read-only on free |
| `notes_append` | Add text to a note or to one heading's section, at the end or start | Free |
| `notes_replace_in` | Find and replace inside one note (literal or regex) | Free |
| `notes_link` | Link a note to another: a `[[wikilink]]`, plus a native link on paid plans | Free (native link: Paid) |
| `notes_delete` / `notes_delete_many` | Move to trash, or delete permanently | Free |
| `notes_frontmatter` | Get, set or remove frontmatter keys, leaving the rest untouched | Free (plain-text and markdown notes) |
| `notes_task_toggle` | Check or uncheck a task | Free |
| `periodic_append` | Append to the current day's, week's or month's note, creating it if needed | Free |
| `daily_append` | Append to today's journal note (`Journal YYYY-MM-DD`) | Free |

**Folders, history & periods**

| Tool | What it does | Plan |
|---|---|---|
| `tags_list` / `tags_get` | Folder structure with note counts | Free |
| `tags_create` / `tags_update` / `tags_delete` | Create, rename, move or delete folders | Limited — top-level folders on free; nesting is paid |
| `tags_attach` / `tags_detach` | File or unfile a note | Free |
| `periodic_list` / `daily_list` | Notes created in a given day, week or month | Free |
| `notes_history` / `notes_revision_get` / `notes_revision_restore` | List, read or restore past versions kept by Standard Notes | Limited — recent revisions on free; longer history on paid |
| `vault_export` | Export decrypted notes as markdown files (only when `SN_ALLOW_EXPORT=true`) | Free |
| `sync` | Force a full re-sync | Free |

**Resources & prompts:** `sn://notes/{uuid}`, `sn://tags`, `sn://status` (sync state, active identity and policy, detected plan); prompts `summarize-note`, `weekly-review`, `inbox-triage`.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `SN_EMAIL` | required | Account email; must match login exactly |
| `SN_CLIENT_NAME` | handshake name | Identity for `ai-<name>` rules — set per client |
| `SN_READ_TAGS` | unset | Allowlist of visible folder subtrees |
| `SN_DENY_TAGS` | unset | Hidden folder subtrees; deny wins |
| `SN_READ_ONLY` | `false` | `true` = write tools not registered |
| `SN_GOVERNANCE` | `on` | Frontmatter `ai:` enforcement; `off` disables |
| `SN_TEMPLATES_TAG` | `Templates` | Folder whose notes are templates |
| `SN_PERIODIC_TAG` | unset | Folder new daily/weekly/monthly notes are filed under |
| `SN_DELETE_ELICITATION` | `false` | `true` = deletions require interactive confirmation (apps without MCP confirmation prompts delete without asking) |
| `SN_ALLOW_EXPORT` | `false` | `true` registers `vault_export` (writes decrypted plaintext to disk) |
| `SN_EXPORT_DIR` | unset | Confine exports to this directory |
| `SN_SERVER_URL` | `https://api.standardnotes.com` | Sync server (self-hosted: see [docs/self-hosted.md](./docs/self-hosted.md)) |
| `SN_CERT_FINGERPRINT` | unset | SHA-256 TLS certificate pin for self-hosted servers |
| `SN_CACHE_TTL_MS` | `30000` | Read-cache freshness window (`0` = sync before every read) |
| `SN_TIMEZONE` | your computer's timezone | Timezone for date filters, journal and periodic tools, and template dates (an IANA name such as `Europe/London`) |
| `KEYCHAIN_SERVICE` | `standardnotes-mcp` | Keychain service name (multiple accounts) |

## Roadmap

Planned for the next release:

| Feature | Plan |
|---|---|
| Attachments: list names and types for everyone; open and read files on paid plans | List: Free / Open: Paid |
| Optional semantic search with a local model or Ollama (`SN_SEMANTIC`) — never a cloud service | Free |
| Faster syncs on large vaults (decrypt only what changed) | Free and paid |
| Early warning when Standard Notes changes its API requirements | Free and paid |

## Auth lifecycle

- **Login** (`standardnotes-mcp-setup` or `standardnotes-mcp-login`): email, password and 2FA, once per machine. Master key derived in RAM; session stored in the OS keychain.
- **Every server start**: reads the keychain session — no password, no login round-trip.
- **Token expiry**: refreshed automatically.
- **`standardnotes-mcp-logout <email>`**: wipes the keychain session.

## Platform notes (Linux)

On Linux the session is stored in the **Secret Service** (usually gnome-keyring):

```bash
sudo apt install gnome-keyring libsecret-1-0   # Debian/Ubuntu/Mint
```

The keyring must be unlocked — a normal desktop login does this; headless/SSH sessions need `DBUS_SESSION_BUS_ADDRESS` and `gnome-keyring-daemon --unlock` (see [docs/troubleshooting.md](./docs/troubleshooting.md)). Coming from an old `keytar`-based install? Run `standardnotes-mcp-login` again or see the migration steps in [docs/troubleshooting.md](./docs/troubleshooting.md).

## Development

From a [source checkout](#from-source):

```bash
npm run typecheck && npm run lint && npm run build   # full gate
npm run dev       # tsx watch
```

## Listings

- **npm:** [standardnotes-mcp](https://www.npmjs.com/package/standardnotes-mcp)
- **Glama:** [vtttech/standardnotes-mcp](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp): browse the server's tools and check its quality score before installing.
- **MCP Registry:** `io.github.vtttech/standardnotes-mcp`

## Troubleshooting & security

- [docs/troubleshooting.md](./docs/troubleshooting.md) — common errors and fixes
- [SECURITY.md](./SECURITY.md) — security posture and how to report vulnerabilities
- [docs/protocol-004.md](./docs/protocol-004.md) — encryption protocol notes
- [docs/self-hosted.md](./docs/self-hosted.md) — self-hosted server setup

## Credits & license

MIT. Based on [lozit/mcp-standardnotes](https://github.com/lozit/mcp-standardnotes) by Guillaume Ferrari. Cryptographic primitives by [libsodium](https://doc.libsodium.org). Developed in collaboration with [Lumo](https://lumo.proton.me), Proton's private AI assistant. Not affiliated with Standard Notes or Proton.
