# standardnotes-mcp

A private [MCP](https://modelcontextprotocol.io) server that gives AI assistants (Lumo, Claude, Kimi, or any MCP client) end-to-end-encrypted access to your [Standard Notes](https://standardnotes.com) vault — with per-client folder scopes and per-note rules enforced in the server, not by asking the AI nicely.

**Built for free Standard Notes accounts.** Standard Notes includes end-to-end encryption on its free plan, so you get a private, AI-connected notes vault without paying for a subscription. Paid features work when your account has them; this server never uses the API to unlock a paid feature for a free account.

## At a glance

| | Free SN account | Paid SN account (Productivity / Professional) |
|---|---|---|
| E2EE, OS-keychain login, no secrets in AI configs | Yes | Yes |
| Read, search, query, create and edit notes | Yes | Yes |
| Folder scopes and per-note AI rules | Yes | Yes |
| Tasks, journal notes, export | Yes | Yes |
| Smart Views | Only views your account already has | Yes |
| Note history | Recent revisions only (window set by SN) | Longer history, by plan |
| Nested folders, Super notes | No — paid SN features (see [Free vs paid](#free-vs-paid-in-detail)) | Yes |
| Attachments, note-to-note links | Not supported yet on any plan ([Roadmap](#roadmap)) | Not supported yet |

## Why

- **No credentials in your AI client's settings.** A one-time login stores the session in the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service). Client configs hold only your email and a name — nothing secret.
- **E2EE intact.** Your password and master key never leave this machine's RAM. Standard Notes' servers see ciphertext only, same as the official apps.
- **Per-AI control.** Confine each AI client to specific folders, mark notes read-only or invisible per client, and know that every rule is enforced server-side — a misbehaving or prompt-injected model cannot reach what the server refuses to serve.
- **Local stdio only.** No network port is opened. Ever.

## Requirements

- Node.js >= 20
- Windows / macOS / Linux with a working OS keychain (Linux: see [Platform notes](#platform-notes-linux))
- A Standard Notes account on protocol 004 (any account created or upgraded since 2020) — free or paid

## Quick start

```bash
git clone https://github.com/vtttech/standardnotes-mcp.git
cd standardnotes-mcp
npm install
npm run build
npm run setup
```

`npm run setup` is the whole onboarding: if no session exists it runs the login flow first (email, password, 2FA — the password is used once for key derivation and discarded), then walks you through connecting your AI clients. Re-run it any time to add or reconfigure a client.

| Command | What it does |
|---|---|
| `npm run login` | Authenticate and store the session in the OS keychain (re-login, or add another account) |
| `npm run setup` | Connect AI clients (runs login first if needed) |
| `npm run logout` | Wipe the keychain session — revokes MCP access without touching your SN password |

## Connecting AI clients

`npm run setup` offers Claude Desktop, Claude Code, ChatGPT, Kimi Code, Lumo, Cursor, or any custom client. For file-based clients (Claude Desktop, Cursor) it writes the config directly, with a timestamped backup; for the rest it prints a ready-to-paste snippet.

```json
{
  "mcpServers": {
    "standard-notes": {
      "command": "node",
      "args": ["/absolute/path/to/standardnotes-mcp/dist/index.js"],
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

Restart the client fully after changing its config.

### Connecting Lumo (Custom MCP settings)

Run `npm run build` and `npm run login` (or `npm run setup`) first. Then in Lumo's MCP settings choose **Add MCP server**:

| Lumo field | Value |
|---|---|
| **ID** | `standard-notes` |
| **Display name** | `Standard Notes` |
| **Description (optional)** | `Search, read and edit notes in my Standard Notes vault.` — Lumo is sent this text; never put credentials in it. |
| **Transport** | `Local (command)` |
| **Command** | `node` (if Lumo can't find it, use the full path from `where node` / `which node`) |
| **Args (one per line)** | The absolute path to `dist/index.js`, e.g. `C:\path\to\standardnotes-mcp\dist\index.js` — one line, no quotes |
| **Environment** | `SN_EMAIL=you@example.com` and `SN_CLIENT_NAME=lumo`, one per line; optionally `SN_READ_TAGS=...`, `SN_DENY_TAGS=...`, `SN_READ_ONLY=true` |
| **Secret environment** | Leave empty. Your session is in the OS keychain. Never put your Standard Notes password anywhere. |

Click **Add server**, then ask Lumo "how many notes are in my vault?" — the answer comes from `notes_stats` and reflects your scope. If it fails: wrong `node` path → full path in **Command**; "Cannot find module" → check **Args** and run `npm run build`; auth error → `npm run login` and check `SN_EMAIL`.

## Free vs paid in detail

Standard Notes reserves some features for its paid plans. Most of those are enforced only inside the official apps, not by Standard Notes' sync server — so a third-party tool *could* write them for a free account. This server is designed not to. Where a feature is paid, it works if your account has it and otherwise should tell you it's a paid Standard Notes feature.

| Standard Notes feature | Free | Paid | How this server handles it today |
|---|---|---|---|
| Plain-text notes | Yes | Yes | Full support, including frontmatter rules |
| Super notes (rich text) | No | Yes | Reads existing Super notes. Free accounts: create plain-text notes instead. |
| Markdown / other editors | No (plain text only) | Yes | Markdown *syntax* works in any note. On free accounts, choose the plain-text note type. |
| Tags | Yes | Yes | Full support |
| Nested folders (tags inside tags) | No | Yes | Reading works for everyone. Free accounts: keep folders top-level. |
| Smart Views | No | Yes | Lists and runs views your account has. `notes_query` gives free accounts the same kind of filtering as a feature of this server. |
| Note history | Recent revisions only | Longer, by plan | Shows what Standard Notes allows your account to see, and explains if access is refused |
| Daily Notebook view | No | Yes | Journal tools create normal notes titled `Journal YYYY-MM-DD`; they work on free accounts. The app's Daily Notebook view needs a paid plan. |
| Files / attachments | No (SN's server refuses them) | Yes | Not supported yet |
| Note-to-note links | No | Yes | Not supported yet |

> **Current limitation:** the server doesn't yet check your plan before writing, so on a free account it won't stop you from creating nested folders or Super / markdown notes. Plan detection and clear "paid feature" messages are the first item on the [Roadmap](#roadmap).

## Limiting an AI to folders (scopes)

*Free and paid.* Standard Notes folders are tags, so scopes are tag-based. Set in the client's config, enforced in the server process:

| Variable | Effect |
|---|---|
| `SN_READ_TAGS=wsd` | **Allowlist.** The client sees only notes under the `wsd` tag *and its child tags*. Everything else behaves as if it doesn't exist. Creates must file under an in-scope tag; retags must keep one; tag changes only work inside the subtree; the scope root itself can't be changed by the client. |
| `SN_DENY_TAGS=journal,private` | **Blocklist.** Everything is visible *except* these tag subtrees. Deny wins over allow. |
| `SN_READ_ONLY=true` | Write tools are not registered at all — the AI only sees read tools. |

- "Out of scope" looks exactly like "doesn't exist" — no existence probing, no title leaks, no moving content across the boundary.
- Combine freely: `SN_READ_TAGS` for the working set, `SN_DENY_TAGS` for carve-outs, `SN_READ_ONLY` for read-only clients.

## Per-note rules (frontmatter)

*Free and paid; plain-text and markdown notes.* A note can declare how AIs may treat it with a YAML block at the top of its text:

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

- **Write order matters**: to protect a note with `ai: no-access` + `ai-<name>: ok`, write the allow key FIRST, then the deny.
- **Fail-safe pattern for sensitive notes**: `ai: no-access` + `ai-<name>: ok`. A name mismatch then keeps the note hidden instead of exposing it.
- **Super notes can't carry frontmatter** — protect them with folder scopes.
- Manage keys with the `notes_frontmatter` tool or by hand in the app. An AI can't remove governance keys from a note it isn't allowed to edit.
- `SN_GOVERNANCE=off` disables enforcement entirely (not recommended).

## The security model — what each layer stops

1. **The AI model** — fully bound. Refused content never enters its context; no prompt, injection, or persuasion changes what the server serves.
2. **The client app** — mostly bound. Scopes and identity come from config *you* wrote. Check the `sn://status` resource for the active identity and policy.
3. **Code running as your OS user** — not bound, and can't be. Any process running as you can read your keychain. Keep AI sessions that touch the vault separate from ones that touch your filesystem or shell; use a separate OS user or SN account if you need a stronger boundary.

Enforcement bounds what a tool call can **do** — it can't stop an agent from following bad instructions hidden in text it **reads** (prompt injection). Keep untrusted reading and sensitive sending out of the same session.

## Tools

All tools validate input. Mutating note tools return size deltas so an accidental overwrite is visible without a re-read. **Plan** column: **Free** = works on free accounts; **Paid** = needs a paid SN plan; **Limited** = works on free with restrictions noted.

**Reading & finding**

| Tool | What it does | Plan |
|---|---|---|
| `notes_list` | Browse notes, newest-updated first; filter by folder (`includeDescendants` for subfolders) | Free |
| `notes_search` | Full-text search — all words must match, or regex; filters for folder, note type, date range, trashed; snippets and paging | Free |
| `notes_get` | Read one note: full content, an outline of its headings, or one heading's section | Free |
| `notes_query` | Structured filters (and/or/not over title, text, trashed, archived, pinned, protected, note type, tag count), using Standard Notes' Smart View format | Free |
| `smartviews_list` / `smartviews_notes` | List your Smart Views and run one, evaluated locally | Limited — free accounts only have views from a past subscription |
| `notes_stats` | Vault statistics: counts, sizes, note types, cache age | Free |
| `notes_tasks` | Find markdown checkbox tasks across the vault | Free |

**Writing & editing**

| Tool | What it does | Plan |
|---|---|---|
| `notes_create` / `notes_create_many` | Create one note, or up to 50 at once | Limited — use the plain-text note type on free accounts |
| `notes_update` / `notes_update_many` | Change text, title, type, folders; archive, pin, trash or restore | Limited — same note-type caveat |
| `notes_append` | Add text to a note or to one heading's section, at the end or start | Free |
| `notes_replace_in` | Find and replace inside one note (literal or regex) | Free |
| `notes_delete` / `notes_delete_many` | Move to trash, or delete permanently | Free |
| `notes_frontmatter` | Get, set or remove frontmatter keys, leaving the rest untouched | Free (plain-text and markdown notes) |
| `notes_task_toggle` | Check or uncheck a task | Free |
| `daily_append` | Append to today's journal note (`Journal YYYY-MM-DD`) | Free as a normal note; the app's Daily Notebook view is paid |

**Folders & history**

| Tool | What it does | Plan |
|---|---|---|
| `tags_list` / `tags_get` | Folder structure with note counts | Free |
| `tags_create` / `tags_update` / `tags_delete` | Create, rename, move or delete folders | Limited — top-level folders on free; nesting is paid |
| `tags_attach` / `tags_detach` | File or unfile a note | Free |
| `daily_list` | Notes created on a given date | Free |
| `notes_history` / `notes_revision_get` / `notes_revision_restore` | List, read or restore past versions kept by Standard Notes | Limited — recent revisions on free; longer history on paid |
| `vault_export` | Export decrypted notes as markdown files (only when `SN_ALLOW_EXPORT=true`) | Free |
| `sync` | Force a full re-sync | Free |

**Resources & prompts:** `sn://notes/{uuid}`, `sn://tags`, `sn://status` (sync state, active identity and policy); prompts `summarize-note`, `weekly-review`, `inbox-triage`.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `SN_EMAIL` | required | Account email; must match login exactly |
| `SN_CLIENT_NAME` | handshake name | Identity for `ai-<name>` rules — set per client |
| `SN_READ_TAGS` | unset | Allowlist of visible folder subtrees |
| `SN_DENY_TAGS` | unset | Hidden folder subtrees; deny wins |
| `SN_READ_ONLY` | `false` | `true` = write tools not registered |
| `SN_GOVERNANCE` | `on` | Frontmatter `ai:` enforcement; `off` disables |
| `SN_DELETE_ELICITATION` | `false` | `true` = deletions require interactive confirmation |
| `SN_ALLOW_EXPORT` | `false` | `true` registers `vault_export` (writes decrypted plaintext to disk) |
| `SN_EXPORT_DIR` | unset | Confine exports to this directory |
| `SN_SERVER_URL` | `https://api.standardnotes.com` | Sync server (self-hosted: see [docs/self-hosted.md](./docs/self-hosted.md)) |
| `SN_CERT_FINGERPRINT` | unset | SHA-256 TLS certificate pin for self-hosted servers |
| `SN_CACHE_TTL_MS` | `30000` | Read-cache freshness window (`0` = sync before every read) |
| `SN_TIMEZONE` | `America/Los_Angeles` | Timezone for date filters and journal tools |
| `KEYCHAIN_SERVICE` | `mcp-standardnotes` | Keychain service name (multiple accounts) |

## Roadmap

Planned, in rough order. Everything marked **Free** will work on free accounts because it's a feature of this server, not a Standard Notes paid feature.

| Feature | Plan |
|---|---|
| Preserve links and attachments added in the Standard Notes app when the AI edits a note | Free and paid |
| Plan detection: clear "this is a paid Standard Notes feature" messages instead of creating paid-only items | Free and paid |
| Query frontmatter fields (e.g. `status: active`) with `notes_query` | Free |
| `[[Wikilinks]]` and backlinks, resolved by the server from note text | Free |
| Native Standard Notes note links (read for everyone; create on paid) | Read: Free / Create: Paid |
| Relevance-ranked search with fuzzy title matching | Free |
| Optional semantic search with a local model or Ollama (`SN_SEMANTIC`) — never a cloud service | Free |
| Templates from a `Templates` folder | Free |
| Weekly and monthly notes | Free |
| Attachments: list names and types for everyone; open and read files on paid | List: Free / Open: Paid |

## Auth lifecycle

- **Login** (`npm run setup` or `npm run login`): email, password and 2FA, once per machine. Master key derived in RAM; session stored in the OS keychain.
- **Every server start**: reads the keychain session — no password, no login round-trip.
- **Token expiry**: refreshed automatically.
- **`npm run logout`**: wipes the keychain session.

## Platform notes (Linux)

On Linux the session is stored in the **Secret Service** (usually gnome-keyring):

```bash
sudo apt install gnome-keyring libsecret-1-0   # Debian/Ubuntu/Mint
```

The keyring must be unlocked — a normal desktop login does this; headless/SSH sessions need `DBUS_SESSION_BUS_ADDRESS` and `gnome-keyring-daemon --unlock` (see [docs/troubleshooting.md](./docs/troubleshooting.md)). Coming from an old `keytar`-based install? Run `npm run login` again or see the migration steps in [docs/troubleshooting.md](./docs/troubleshooting.md).

## Development

```bash
npm run typecheck && npm run lint && npm test && npm run build   # full gate
npm test          # vitest
npm run dev       # tsx watch
```

## Troubleshooting & security

- [docs/troubleshooting.md](./docs/troubleshooting.md) — common errors and fixes
- [SECURITY.md](./SECURITY.md) — security posture and how to report vulnerabilities
- [docs/protocol-004.md](./docs/protocol-004.md) — encryption protocol notes
- [docs/self-hosted.md](./docs/self-hosted.md) — self-hosted server setup

## Credits & license

MIT. Based on [lozit/mcp-standardnotes](https://github.com/lozit/mcp-standardnotes) by Guillaume Ferrari. Cryptographic primitives by [libsodium](https://doc.libsodium.org). Developed in collaboration with [Lumo](https://lumo.proton.me), Proton's private AI assistant. Not affiliated with Standard Notes or Proton.
