# standardnotes-mcp

[![npm](https://img.shields.io/npm/v/standardnotes-mcp)](https://www.npmjs.com/package/standardnotes-mcp) [![standardnotes-mcp MCP server](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp/badges/score.svg)](https://glama.ai/mcp/servers/vtttech/standardnotes-mcp)

A private [MCP](https://modelcontextprotocol.io) server that implements the **Standard Notes protocol 004 (end-to-end encryption)** and gives AI assistants (Lumo, Claude, Kimi, or any MCP client) access to your [Standard Notes](https://standardnotes.com) vault — with per-client tag scopes and per-note rules enforced in the server, not by asking the AI nicely.

**Built for free Standard Notes accounts.** Standard Notes includes end-to-end encryption on its free plan, so you get a private, AI-connected notes vault — with links, backlinks, ranked search, templates and weekly notes — without paying for a subscription. Paid Standard Notes features work when your account has them.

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
| Nested tags, Super notes | No — paid SN features ([details](#free-vs-paid-in-detail)) | Yes |
| Attachments | Not supported yet ([Roadmap](#roadmap)) | Not supported yet |

## Why

- **No credentials in your AI client's settings.** A one-time login stores the session in the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service). Client configs hold only your email and a name — nothing secret.
- **E2EE intact.** Your password is used once at login and discarded; the derived encryption key is stored only in your OS keychain. Standard Notes' servers see ciphertext only, same as the official apps.
- **Per-AI control.** Confine each AI client to specific tags, mark notes read-only or invisible per client, and know that every rule is enforced server-side — a misbehaving or prompt-injected model cannot reach what the server refuses to serve.
- **Local only.** stdio transport, no network port opened by the server, no model or index on disk. Search, links and templates all run in memory on this machine. (The optional [`--web` setup page](#browser-setup---web) briefly listens on `127.0.0.1` while it runs; the MCP server itself opens no port.)

## Requirements

- [Node.js](https://nodejs.org/en/download) 20 or newer (the LTS download is fine). Check with `node --version` in a terminal.
- Windows / macOS / Linux with a working OS keychain (Linux: see [Platform notes](#platform-notes-linux))
- A Standard Notes account on protocol 004 (any account created or upgraded since 2020) — free or paid

## Quick start

```bash
npm install -g standardnotes-mcp
standardnotes-mcp-login
```

`standardnotes-mcp-login` walks you through everything: it logs you in (email, password, 2FA — the password is used once for key derivation and discarded), shows which AI apps it found on this computer (press Enter to connect those, or pick others), asks which tags each may see (Enter for the whole vault), then sets each one up: it writes the config for Claude Desktop and Cursor, adds the server to Claude Code with the `claude` CLI, and shows the exact settings to paste for the rest (field by field for Lumo). Type 0 at the app list to skip that part.

| Command | What it does |
|---|---|
| `standardnotes-mcp-login` | Log in, then connect AI clients. `--no-setup` logs in only (re-login, or add another account) |
| `standardnotes-mcp-setup` | Connect or reconfigure AI clients later (logs in first if no session exists) |
| `standardnotes-mcp-setup --web` | The same setup in your browser: sign in, pick apps, select the check box for each tag an app may see, write the configs. One-time link, good for 10 minutes: `--no-open` prints it instead of opening it, `--port N` fixes the port. [Details](#browser-setup---web) |
| `standardnotes-mcp-logout <email>` | Wipe the keychain session — revokes MCP access without touching your SN password |
| `standardnotes-mcp-install [desktop] [code]` | Non-interactive: add the server to Claude Desktop and/or print the Claude Code command |
| `standardnotes-mcp` | The MCP server itself; AI clients start it, you don't need to |

**Updating:** `npm install -g standardnotes-mcp@latest`, then fully restart your AI clients. What changed in each version is in [CHANGELOG.md](./CHANGELOG.md).

### From source

```bash
git clone https://github.com/vtttech/standardnotes-mcp.git
cd standardnotes-mcp
npm install
npm run build
npm run setup
```

In a source checkout the commands are `npm run setup`, `npm run login` and `npm run logout -- <email>`, and the server is `dist/index.js`. After pulling changes, run `npm run build` and restart your AI clients.

### Browser setup (`--web`)

Setup can run as a page instead of the typed prompts — the same steps, the same config files and backups, in your browser. The page is served by your own computer on `127.0.0.1`.

```bash
standardnotes-mcp-setup --web      # connect or reconfigure AI clients (asks you to sign in if no session is stored)
standardnotes-mcp-login --web      # the same page, straight after logging in
npm run setup -- --web             # from a source checkout (runs from source; no build needed)
```

Both commands take the same flags:

| Flag | Effect |
|---|---|
| `--no-open` | print the link instead of opening your browser (handy over SSH or in a terminal you're already watching) |
| `--port N` | serve on a fixed port (default: any free port) |

**The link is one-time and time-limited.** It carries a random token that only that run accepts, so:

- it is valid for **10 minutes from the moment the command starts** — using the page does not extend it;
- pressing **Close** on the last page ends the run at once, and the command exits (a timeout also exits non-zero, after printing `timed out waiting; closing.`);
- **a new run makes a new link.** An earlier link answers `403 Bad or missing token` (belongs to a previous run) or `410 Link expired` (past the 10 minutes), or fails to connect if the command has already exited — start the command again rather than reloading;
- it listens on `127.0.0.1` only, so the browser must be on the same computer;
- with more than one account in the keychain the page asks which one first; `SN_EMAIL` preselects it.

The sign-in form on that page posts straight to Standard Notes; nothing else leaves the machine. **There is no MCP tool for this page** — `--web` (on `standardnotes-mcp-setup` or `standardnotes-mcp-login`) is the only way to open it, so an AI cannot trigger it on its own.

If the link stops answering, see [troubleshooting](./docs/troubleshooting.md#the-browser-setup-link-stopped-working-403-or-410).

## Connecting AI clients

The app step (in `standardnotes-mcp-login`, or later `standardnotes-mcp-setup`) offers Claude Desktop, Claude Code, ChatGPT, Kimi Code, Lumo, Cursor, or any custom client. Claude Desktop, Claude Code and Cursor are marked when they're found on this computer, and pressing Enter connects those. For Claude Desktop and Cursor it writes the config directly, with a timestamped backup. For Claude Code it offers to run `claude mcp add --scope user ...` for you (the server is then available in every project), and prints the command instead if you decline or it fails. For the rest it prints ready-to-paste settings with the exact paths for your machine.

Claude Desktop's config is written to the file **that build reads**: `%APPDATA%\Claude\claude_desktop_config.json` for the standard Windows installer, and `%LOCALAPPDATA%\Claude-Data\<package family>\claude_desktop_config.json` for the Microsoft Store build (which never reads the `%APPDATA%` file). The full path written is always printed, and if its folder didn't exist setup says so rather than assuming — see [troubleshooting](./docs/troubleshooting.md#windows-claude-desktop-never-shows-the-server) if the server doesn't appear. `--config <path>` (or `SN_CLAUDE_CONFIG`) writes to the file you name instead.

Prefer a page to the prompts? **[Browser setup (`--web`)](#browser-setup---web)** opens the same steps in your browser: sign in (skipped when a session is already stored), select the check box for each app to connect and for each tag it may see from your vault, and it writes the same configs — including on a re-run, where every connected app shows what it currently sees. The page is served by your own computer on `127.0.0.1` with a one-time link that lasts 10 minutes; nothing is sent anywhere except the sign-in you type, straight to Standard Notes.

Each app gets a name (`SN_CLIENT_NAME`) that per-note rules such as `ai-lumo: no-access` match. Setup doesn't ask: it keeps the name already in the app's config, or uses the app's default (`claude`, `lumo`, `cursor`, ...); only "Other" asks for one. To change it, edit `SN_CLIENT_NAME` in the app's MCP settings. Claude Code's entry is the top-level `mcpServers` entry in `~/.claude.json`, which the **Claude extension for VS Code** reads too — one entry, so the CLI and VS Code share the same name and tag scope, and VS Code sessions are recorded under the CLI's `SN_CLIENT_NAME` as well.

For each client it asks which tags it may see, checks the names against your vault, and writes them as `SN_READ_TAGS` (see [scopes](#limiting-an-ai-to-tags-scopes)). Press Enter for the whole vault. When re-running setup for a client that already has tags set, Enter keeps them and `all` removes the limit. Settings you added by hand, such as `SN_DENY_TAGS` or `SN_READ_ONLY`, are kept.

To configure a client by hand, with the package installed globally:

```json
{
  "mcpServers": {
    "standardnotes-mcp": {
      "command": "standardnotes-mcp",
      "env": {
        "SN_EMAIL": "you@example.com",
        "SN_CLIENT_NAME": "claude",
        "SN_READ_TAGS": "some-tag"
      }
    }
  }
}
```

- `SN_EMAIL` — which account (the email you logged in with; capitals don't matter).
- `SN_CLIENT_NAME` — the client's **governance identity**; per-note rules like `ai-claude: ...` match against it. Set it explicitly so it comes from a config *you* wrote.
- `SN_READ_TAGS` — optional **tag scope** (see [scopes](#limiting-an-ai-to-tags-scopes)). Omit for full-vault access.

**Windows:** `standardnotes-mcp-setup` writes the `"command": "node"` form for you. If you wrote the config by hand and the server doesn't start, see [troubleshooting](./docs/troubleshooting.md#windows-the-client-cant-start-standardnotes-mcp).

Restart the client fully after changing its config.

### Connecting Lumo (Custom MCP settings)

Run `standardnotes-mcp-login` and pick Lumo: it prints these fields with the exact values for your machine. To fill them in by hand, choose **Add MCP server** in Lumo's MCP settings:

| Lumo field | Value |
|---|---|
| **ID** | `standardnotes-mcp` |
| **Display name** | `Standard Notes` |
| **Description (optional)** | `Search, read and edit notes in my Standard Notes vault.` — Lumo is sent this text; never put credentials in it. |
| **Transport** | `Local (command)` |
| **Command** | `node` (if Lumo can't find it, use the full path from `where node` / `which node`) |
| **Args (one per line)** | The absolute path to the server: the output of `npm root -g` followed by `/standardnotes-mcp/dist/index.js` — on Windows that is `\standardnotes-mcp\dist\index.js` (e.g. `C:\Users\you\AppData\Roaming\npm\node_modules\standardnotes-mcp\dist\index.js`), on macOS/Linux `/usr/local/lib/node_modules/standardnotes-mcp/dist/index.js` — or `dist/index.js` in a source checkout. One line, no quotes |
| **Environment** | `SN_EMAIL=you@example.com` and `SN_CLIENT_NAME=lumo`, one per line; optionally `SN_READ_TAGS=...`, `SN_DENY_TAGS=...`, `SN_READ_ONLY=true`, `SN_TOOLS=...` |
| **Secret environment** | Leave empty. Your session is in the OS keychain. Never put your Standard Notes password anywhere. |

Click **Add server**, then ask Lumo "how many notes are in my vault?" — the answer comes from `server_status` and reflects your scope. If it fails, see [troubleshooting](./docs/troubleshooting.md#lumo-the-server-fails-to-add-or-answer).

## Free vs paid in detail

Standard Notes reserves some features for its paid plans. This server reads your plan from the account roles Standard Notes reports (there is no setting to override it), and when a request needs a paid feature it either falls back cleanly or refuses with reason `paid_feature` and a free alternative. Reading anything already in your account always works.

| Standard Notes feature | Free | Paid | What this server does on a free account |
|---|---|---|---|
| Plain-text notes | Yes | Yes | Full support, including frontmatter rules. New notes default to plain text. |
| Markdown and other editors | No | Yes | Saved as plain text, with a notice. The text is unchanged, so markdown syntax still reads fine. Existing notes keep their type. |
| Super notes (rich text) | No (read-only in the app) | Yes | Readable. Creating them or editing their content is refused. |
| Tags | Yes | Yes | Full support |
| Nested tags | No | Yes | Existing ones work. Creating or moving a tag under another is refused; top-level tags are fine. |
| Note-to-note links | No | Yes | `[[Wikilinks]]` in note text work on every plan. Native links made in the app are read; new ones are created only on paid plans. |
| Smart Views | Not supported | Not supported | Saved searches aren't read or run on any plan; `notes_query` builds the same filter on demand. |
| Note history | Recent revisions only | Longer, by plan | Only revisions your plan may view are listed or opened — the same window the app shows. |
| Daily Notebook view | No | Yes | Daily, weekly and monthly notes are ordinary notes and work on every plan; the app's Daily Notebook view itself stays a paid feature. |
| Files / attachments | No (SN's server refuses them) | Yes | Not supported yet on any plan |

Check what was detected with the `server_status` tool or the `sn://status` resource (`plan.standardNotes` and `plan.degradedFeatures`). Self-hosted servers: see [docs/self-hosted.md](./docs/self-hosted.md#paid-features-on-a-self-hosted-server).

## Links and backlinks

*Every plan.* Write `[[Note Title]]` in any plain-text or markdown note (also `[[Note Title|alias]]` and `[[Note Title#Heading]]`). `notes_links` shows a note's outgoing links, its backlinks, links that point nowhere, and titles shared by several notes; `operation=add` links it to another note for you. Matching is by title, case-insensitive, and ignores links inside code.

Native Standard Notes links (made in the app, or Super note `@` mentions) are included too. On paid plans `operation=add` also creates a native link so it shows in the app's linked items.

A note the AI isn't allowed to see never appears as a backlink, and a link to it looks exactly like a link to a note that doesn't exist.

## Search

*Every plan.* `notes_search` ranks results by relevance — notes where your words appear in the title or more often come first — and tolerates small typos ("resturant" finds "restaurant", "meeting notse" finds "Meeting Notes"). Hits found only approximately are marked `fuzzy`. Use `sort: "updated"` for newest first or `fuzzy: false` for exact words only; `mode: "regex"` is still available.

When you already know the title, ask for it exactly: `exactTitle: true` keeps only notes whose title *is* the query (case and extra spaces ignored), so `"Journal 2026-12-09"` returns that one note instead of every note that mentions those words. `titleOnly: true` matches titles alone, ignoring bodies. Ranking also puts an exact title above any note that merely repeats the words.

Each hit comes with **one** snippet by default (raise `maxMatchesPerHit` for more), taken from the note body: the title is already a field of the hit, so it isn't echoed again, and YAML frontmatter isn't searched at all — `org:`, `type:` or `ai:` lines never match a query or fill a snippet. Use `notes_query` with `frontmatter.<key>` when you actually want to filter on metadata.

**Previews.** A list row or search hit carries a one-line body `preview` — frontmatter skipped, whitespace collapsed — and, when the note has a frontmatter block, its keys as short fields: `{"status": "active", "focus": "deep work", "type": "daily", "client": "wsd", "date": "2026-12-10", "jira": "SMARTMEET, PINE369 +8"}`.

- **`status`, `focus`, `type`, `client`, `date` come first** and are never dropped for budget, so a long `jira` or `series` value can't hide the keys the status and focus systems run on.
- **Long lists read as their first two entries plus a count** (`SMARTMEET, PINE369 +8`); long scalar values are cut at 60 characters and end in `…`.
- **Keys that don't fit are counted** in `frontmatterMore` (say, `"frontmatterMore": 2`), so nothing disappears silently — read them with `notes_frontmatter`. At most 10 keys / about 160 characters are shown per note.
- A note with **no** frontmatter block has no `frontmatter` field — the quickest way to spot notes that still need one. A block with nothing displayable comes back as `{}`.
- `noteType` is left out when it is `unknown`, which only means the note opens in a custom editor (frontmatter-md-editor and friends); `notes_get` reports that `editor`.

`ai:` keys are operator rules, not note metadata, so they stay out of the fields **and are not counted in `frontmatterMore`** (`ai: ok` is the default and shows nothing); instead a note whose `ai:` (or matching `ai-<client>:` key) makes it read-only for this client carries `readOnly: true`, so you see it in the list instead of finding out by being refused when you edit. A `no-access` note never appears at all.

**Bulk scans.** Pass `preview: false` to `notes_list`, `notes_search` or `notes_query` to leave the preview out of every row — the biggest saving when you're scanning 150 notes. Exact frontmatter values are always available from `notes_frontmatter`.

Ranking uses only the notes the AI may see, so scores never reveal anything about hidden notes. Nothing is indexed to disk.

`notes_query` filters structurally, including on frontmatter properties: `{"keypath": "frontmatter.status", "operator": "=", "value": "active"}`, or `includes` for list fields like `frontmatter.tags`.

## Templates

*Every plan.* Tag template notes with **Templates** (or choose another tag with `SN_TEMPLATES_TAG`). `notes_create_from_template` copies one into a new note and fills placeholders:

`{{date}}` `{{time}}` `{{datetime}}` `{{title}}` `{{week}}` `{{month}}` `{{year}}`, plus any `{{name}}` you pass in `vars`.

The new note is tagged with the template's own tags that the client can see (never Templates). If there are none and the client is limited to one tag, it gets that tag; if it's limited to several, the AI is asked to pick one. Placeholders without a value are left in place and listed back. Substitution is plain text — templates never run code.

A template that lives in a plugin editor (e.g. `frontmatter-md-editor`) is copied **into that editor**, and the reply echoes `editor`. On a free plan the copy is plain text with the template's text unchanged, and one notice explains why (plugin editors need a paid plan). Markdown and Super templates keep their type; a plain template gets `SN_NEW_NOTE_EDITOR`, exactly like `notes_create`.

### Templates with tag scopes

On a free plan, tags can't be nested, so a Templates tag usually sits outside an AI's tag scope. There are two ways to make templates available:

| | How | Best for |
|---|---|---|
| **Also give each template the AI's tag** (default) | Tag the template with Templates *and* the AI's tag, e.g. Templates + Work. | One scoped AI, or templates only one AI should use. |
| **Shared templates** | Add `SN_SHARED_TEMPLATES=true` to that AI's config. It can use every template in Templates, whatever its tag scope. | Several AIs with different scopes sharing one set of templates. |

Shared templates are deliberately narrow:

- Reachable **only** through `templates_list` and `notes_create_from_template`. They don't appear in search, lists, reads, links or stats.
- **Read-only.** No tool can edit, retag or delete them for that AI.
- Still hidden when the template has an `SN_DENY_TAGS` tag or carries `ai: no-access` (or `ai-<name>: no-access` for that AI).
- The template's other tags are never shown or copied onto the new note, which is tagged inside the AI's own scope.
- Off by default and set per AI, in that AI's config.

**Keep Templates to boilerplate.** With shared templates on, any note tagged Templates can be read by that AI, so don't put private notes there.

## Daily, weekly and monthly notes

*Every plan.* `periodic_append` adds to the current period's note, creating it if needed: `Journal 2026-12-05`, `Week 2026-W49` (ISO weeks, Monday–Sunday) or `Month 2026-12`. `periodic_get` reads the period's note by date — `periodic_get` with no arguments is today's journal, `{"period": "week", "date": "2026-12-05"}` is that week's — and reports `found: false` instead of creating anything when the note doesn't exist yet, so no title pattern is needed. `periodic_list` shows everything created in a day, week or month. Without a period, all three use the daily journal. Set `SN_PERIODIC_TAG` to file new periodic notes under a tag.

**Your own title format.** If your daily notes aren't called `Journal 2026-12-05`, set `SN_PERIODIC_TITLE` to the format you use and the server works out the title itself — no more regex on titles in your prompts:

```
SN_PERIODIC_TITLE=Today - {weekdayShort} {monthShort} {day}
```

That resolves to `Today - Thu Dec 10`, and the same format is used to find the note *and* to create it, so the two can never disagree. Placeholders: `{date}` `{year}` `{month}` `{monthShort}` `{monthLong}` `{day}` `{weekdayShort}` `{weekdayLong}` `{label}` `{isoWeek}` `{week}` (English names; see the [configuration table](#configuration)). Weekly and monthly notes keep their `Week …` / `Month …` titles, so a day-style format can't clash with them. An unknown placeholder is logged and the default format kept.

## Limiting an AI to tags (scopes)

*Every plan.* Scopes are tag-based. Set in the client's config, enforced in the server process:

| Variable | Effect |
|---|---|
| `SN_READ_TAGS=work` | **Allowlist.** The client sees only notes under the `work` tag *and its child tags*. Everything else behaves as if it doesn't exist. Creates must file under an in-scope tag; retags must keep one; tag changes only work inside the subtree; the scope root itself can't be changed by the client. |
| `SN_DENY_TAGS=journal,private` | **Blocklist.** Everything is visible *except* these tag subtrees. Deny wins over allow. |
| `SN_READ_ONLY=true` | Write tools are not registered at all — the AI only sees read tools. |

- "Out of scope" looks exactly like "doesn't exist" — in lists, search, stats, links, templates and every other tool. The one opt-in exception is [shared templates](#templates-with-tag-scopes).
- Combine freely: `SN_READ_TAGS` for the working set, `SN_DENY_TAGS` for carve-outs, `SN_READ_ONLY` for read-only clients.
- Entries match tag names (case-insensitive) or uuids. **An entry that matches no tag is skipped**: a misspelled `SN_READ_TAGS` leaves the AI seeing nothing, and a misspelled `SN_DENY_TAGS` hides nothing. `server_status` lists which entries matched, with a warning for any that didn't, and the AI is told about it at startup.
- Nested tags are a paid Standard Notes feature (the app calls them folders). On a free plan, use top-level tags; a note can carry several tags, so tagging it with one in-scope tag is enough to make it visible.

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
- **Super notes can't carry frontmatter** — protect them with tag scopes.
- Manage keys with the `notes_frontmatter` tool or by hand in the app. An AI can't remove governance keys from a note it isn't allowed to edit.
- `SN_GOVERNANCE=off` disables enforcement entirely (not recommended).

### Frontmatter MD Editor plugin

Standard Notes' own editors show frontmatter as raw text at the top of the note. [Frontmatter MD Editor](https://github.com/vtttech/standardnotes-frontmatter-editor) is a companion editor plugin. It shows markdown notes rendered, and folds the frontmatter into a one-line bar with the note's AI permissions as coloured badges. It reads frontmatter by the same rules as this server. Custom plugins are for paid Standard Notes accounts only, and the plugin is not required for the AI permissions to work — the server enforces frontmatter rules whether or not it is installed; on a free account frontmatter works the same, it just shows as text at the top of the note.

Install it in Standard Notes under **Preferences > Plugins > Install Custom Plugin** with:

```
https://vtttech.github.io/standardnotes-frontmatter-editor/frontmatter-md-editor.json
```

This server keeps a note in that editor when the AI edits it. To have new notes open in it too, set `SN_NEW_NOTE_EDITOR=frontmatter-md-editor`, or let the AI name one per note with `editor` on `notes_create` — one call, so the note never exists briefly in another editor. To move existing notes, ask the AI to switch them: it sets `editor` with `notes_update`, up to 50 notes at a time, and the text is not changed. The browser setup sets `SN_NEW_NOTE_EDITOR=frontmatter-md-editor` for you on a paid account when the app's config has no editor of its own (an existing `SN_NEW_NOTE_EDITOR` is kept), and leaves it unset on a free plan. If the plugin is not installed yet, those notes open in Standard Notes' Plain editor until it is — the text is intact and they switch to the plugin once it is installed.

## The security model — what each layer stops

1. **The AI model** — fully bound. Refused content never enters its context; no prompt, injection, or persuasion changes what the server serves.
2. **The client app** — mostly bound. Scopes and identity come from config *you* wrote. Check the `server_status` tool (or `sn://status` resource) for the active identity and policy.
3. **Code running as your OS user**: not bound. Any program running as you, including an AI agent with shell access, can still read your keychain or this server's memory and decrypt the vault without going through the MCP. This is a known limitation of keychain-based local tools. For a hard boundary, run AI agents that execute commands under a separate OS user, or point them at a test Standard Notes account.

**Things to know:**

- **Client identity is not verified.** Per-client rules (`ai-claude: ...`) trust `SN_CLIENT_NAME` from the client's config. Anything that can edit that config file can claim another client's name. If `SN_CLIENT_NAME` is unset, the client names itself in the MCP handshake, which any app can fake. Always set it, and treat AI client config files as sensitive.
- **Deletes can be permanent.** An AI with write tools can permanently delete notes, and Standard Notes cannot recover them. For clients that don't need to delete, use `SN_READ_ONLY=true` or a narrow scope. Every delete, including moving a note to the trash, asks you first: in the AI app's confirmation prompt if it has one, otherwise the AI has to ask you in chat and can only delete after you say yes (`SN_DELETE_CONFIRM`).
- **Decrypted notes live in memory.** While running, the server holds decrypted notes in RAM, which the OS can write to swap or hibernation files. Full-disk encryption (BitLocker, FileVault, LUKS) covers this.
- **Self-hosted servers need HTTPS.** The server does not refuse `http://` URLs. Use `https://` for anything other than `localhost`; see [docs/self-hosted.md](./docs/self-hosted.md).

**What the AI provider sees.** End-to-end encryption ends at this server, by design: it decrypts notes locally so the AI can read them. Whatever the AI reads is sent to that AI's provider — Lumo keeps chats under Proton's zero-access encryption; other providers keep them under their own policies. Tag scopes and `ai: no-access` decide what the AI ever sees.

Enforcement bounds what a tool call can **do** — it can't stop an agent from following bad instructions hidden in text it **reads** (prompt injection). Keep untrusted reading and sensitive sending (web, email, file tools) out of the same session.

## Tools

Every tool's name and description is sent to the AI with every message. Each app gets the **core set** of 21 tools by default: everything for finding, reading, writing, linking, tagging and querying notes, templates and tasks. Three less-used groups are off unless you add them: daily/weekly/monthly notes, version history, and forcing a re-sync.

Add them with `SN_TOOLS` in that app's MCP settings, as a comma-separated list of the groups (or single tool names) below, or `SN_TOOLS=all` for everything. Restart the app after changing it. The AI is told which groups are off, so when you ask for something it can't do, it tells you which group to add.

```
SN_TOOLS=history,periodic
```

All tools validate input. Mutating note tools return size deltas so an accidental overwrite is visible without a re-read. **Plan** column: **Free** = works on free accounts; **Limited** = works on free with the restriction noted; **Paid** = needs a paid SN plan.

**Core (always on)**

| Tool | What it does | Plan |
|---|---|---|
| `notes_search` | Relevance-ranked, typo-tolerant full-text search, or regex; filters for tag, note type, date range, trashed; `titleOnly` / `exactTitle` for "I know the title"; snippets and paging; `preview: false` for bulk scans | Free |
| `notes_list` | Browse notes, newest-updated first; filter by tag (`includeDescendants` for child tags). Each note: uuid, title, updatedAt, body preview and its frontmatter as short fields (`readOnly: true` when the note's own rules make it read-only); `preview: false` for bulk scans | Free |
| `notes_get` | Read one note: full content, an outline of its headings, or one heading's section. Spreadsheets come back as rows of cells | Free |
| `notes_create` | Create a note, or up to 50 at once (`notes`). Spreadsheets from `rows`, CSV or a markdown table. `editor` opens it straight in a plugin editor, with no follow-up update | Limited — plain text on free (spreadsheets become a markdown table); Super refused; plugin editors paid |
| `notes_update` | Change text, title, type, or move to a plugin editor (`editor`, paid); file or unfile a note with `addTags` / `removeTags` (or replace them all with `tags` plus `replaceTags=true`); replace a spreadsheet's cells (`rows`); archive, pin, trash or restore. Up to 50 notes at once with `updates` | Limited — Super content read-only on free |
| `notes_append` | Add text to a note or to one heading's section, at the end or start | Free |
| `notes_replace_in` | Find and replace inside one note (literal or regex) | Free |
| `notes_tasks` | Find markdown checkbox tasks across the vault | Free |
| `notes_task_toggle` | Check or uncheck a task | Free |
| `notes_frontmatter` | Get, set or remove frontmatter keys (including `ai:` rules), leaving the rest untouched — one note (`uuid`) or up to 50 at once (`uuids`, same key and value) | Free (plain-text and markdown notes) |
| `notes_delete` | Move to trash, or delete permanently; one note or up to 50 (`uuids`) | Free |
| `notes_query` | Structured filters (and/or/not over title, text, flags, note type, tag count, and `frontmatter.<key>`), in Standard Notes' predicate format; `preview: false` for bulk scans | Free |
| `notes_links` | `operation=list` (default): outgoing links, backlinks, unresolved and ambiguous `[[wikilinks]]`; `operation=add`: link it to another note (`target`), plus a native link on paid plans | Free (native link: Paid) |
| `templates_list` | List the notes tagged Templates | Free |
| `notes_create_from_template` | Create a note from a template, filling placeholders | Limited — Super templates refused on free |
| `tags_list` / `tags_get` | Tag lookup with note counts: `tags_list` returns uuid, title, note count and parent per tag (other tools take tag uuids from here); `tags_get` adds the note uuids for one tag | Free |
| `tags_create` / `tags_update` / `tags_delete` | Create, rename, move or delete tags | Limited — top-level tags on free; nesting is paid |
| `server_status` | Detected plan, limited features, active policy and tool groups, note counts, largest/oldest/newest note, sync health (same as `sn://status`, for clients without resource support) | Free |

**Optional groups (`SN_TOOLS`)**

| Group | Tools | What it adds | Plan |
|---|---|---|---|
| `periodic` | `periodic_get`, `periodic_list`, `periodic_append` | Read, list or extend the daily journal, weekly and monthly notes | Free |
| `history` | `notes_revisions` | `operation=list` / `get` / `restore` past versions kept by Standard Notes | Limited — recent revisions on free; longer history on paid |
| `vault` | `sync` | Force a full re-sync when results look out of date | Free |

`vault_export` (export decrypted notes as markdown files) isn't part of `SN_TOOLS`: it's registered only when `SN_ALLOW_EXPORT=true`.

**Resources & prompts:** `sn://notes/{uuid}`, `sn://tags`, `sn://status` (sync state, active identity and policy, detected plan); prompts `summarize-note`, `weekly-review`, `inbox-triage`.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `SN_EMAIL` | required | Account email, as used at login (not case-sensitive) |
| `SN_CLIENT_NAME` | handshake name | Identity for `ai-<name>` rules — set per client |
| `SN_READ_TAGS` | unset | Allowlist of visible tag subtrees |
| `SN_DENY_TAGS` | unset | Hidden tag subtrees; deny wins |
| `SN_READ_ONLY` | `false` | `true` = write tools not registered |
| `SN_TOOLS` | core set | Tool groups added to the core set, comma-separated (`history,periodic`), or `all`; see [Tools](#tools) |
| `SN_GOVERNANCE` | `on` | Frontmatter `ai:` enforcement; `off` disables |
| `SN_TEMPLATES_TAG` | `Templates` | Tag whose notes are templates |
| `SN_SHARED_TEMPLATES` | `false` | `true` = this AI can use every note with that tag as a template, even outside `SN_READ_TAGS` (read-only, template tools only; see [Templates with tag scopes](#templates-with-tag-scopes)) |
| `SN_PERIODIC_TAG` | unset | Tag added to new daily/weekly/monthly notes |
| `SN_PERIODIC_TITLE` | unset | Title format for the **daily** journal note, e.g. `Today - {weekdayShort} {monthShort} {day}` for daily notes named `Today - Thu Dec 10`; the same format finds *and* creates the note. Placeholders: `{label}` (2026-12-10), `{date}`, `{year}`, `{month}`, `{monthShort}`, `{monthLong}`, `{day}`, `{weekdayShort}`, `{weekdayLong}`, `{isoWeek}`, `{week}` (English names). Unset: `Journal {label}`. Weekly and monthly notes keep `Week {label}` / `Month {label}`. Unknown placeholders are logged and ignored |
| `SN_NEW_NOTE_EDITOR` | unset | Editor new notes open in when the AI doesn't ask for a type, e.g. `frontmatter-md-editor` for a custom plugin. Paid accounts only, since Standard Notes doesn't let free accounts install custom plugins; free accounts keep plain text. The text stays plain markdown, so the note is still readable in other editors. Unset: Markdown on paid, plain text on free. The browser setup sets it to `frontmatter-md-editor` on a paid account when the app's config has no editor of its own, and leaves it unset on a free plan. |
| `SN_DELETE_CONFIRM` | `auto` | How deletes and trashing are confirmed. `auto`: the app's confirmation prompt, or the AI asks you in chat in apps without one (such as Lumo). `prompt`: only the app's prompt; apps without one can't delete. `off`: no confirmation. The older `SN_DELETE_ELICITATION=true` means `prompt`. |
| `SN_ALLOW_EXPORT` | `false` | `true` registers `vault_export` (writes decrypted plaintext to disk) |
| `SN_EXPORT_DIR` | unset | Confine exports to this directory |
| `SN_SERVER_URL` | `https://api.standardnotes.com` | Sync server (self-hosted: see [docs/self-hosted.md](./docs/self-hosted.md)) |
| `SN_CERT_FINGERPRINT` | unset | SHA-256 TLS certificate pin for self-hosted servers |
| `SN_CACHE_TTL_MS` | `30000` | Read-cache freshness window (`0` = sync before every read) |
| `SN_TIMEZONE` | your computer's timezone | Timezone for date filters, journal and periodic tools, and template dates (an IANA name such as `Europe/London`) |
| `KEYCHAIN_SERVICE` | `standardnotes-mcp` | Keychain service name (multiple accounts) |
| `SN_CLAUDE_CONFIG` | unset | **Setup/install only:** the Claude Desktop config file to write, same as `--config <path>`. For an install the tool can't find on its own |

## Roadmap

Planned for the next release:

| Feature | Plan |
|---|---|
| Attachments: list names and types for everyone; open and read files on paid plans | List: Free / Open: Paid |
| Optional semantic search with a local model or Ollama (`SN_SEMANTIC`) — never a cloud service | Free |
| Link map: find notes nothing links to, and suggest related notes to link | Free and paid |
| One-click install for Claude Desktop (a desktop extension bundle), so setup doesn't need a terminal | Free and paid |
| Use from your phone: a remote mode protected by an access token, reached through a private tunnel, for AI apps that can connect to a server by web address (such as Lumo mobile, if Proton adds support, or a model you run yourself) | Free and paid |
| Early warning when Standard Notes changes its API requirements | Free and paid |

## Auth lifecycle

- **Login** (`standardnotes-mcp-login`): email, password and 2FA, once per machine. Master key derived in RAM; session stored in the OS keychain.
- **Every server start**: reads the keychain session — no password, no login round-trip.
- **Token expiry**: refreshed automatically.
- **`standardnotes-mcp-logout <email>`**: wipes the keychain session.

## Platform notes (Linux)

On Linux the session is stored in the **Secret Service** (usually gnome-keyring):

```bash
sudo apt install gnome-keyring libsecret-1-0   # Debian/Ubuntu/Mint
```

The keyring must be unlocked; a normal desktop login does this. For headless or SSH sessions, see [troubleshooting](./docs/troubleshooting.md#linux-secret-store-fails-or-hangs-or-mcp-cannot-read-the-session).

## Development

From a [source checkout](#from-source):

```bash
npm run typecheck && npm run lint && npm test && npm run build   # full gate
npm run dev       # tsx watch
```

**Windows:** run the tests from a path with an uppercase drive letter (`C:\...`); see [troubleshooting](./docs/troubleshooting.md#windows-every-test-file-fails-before-running).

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

MIT. This project implements the Standard Notes protocol 004 (end-to-end encryption) — see [docs/protocol-004.md](./docs/protocol-004.md). Cryptographic primitives by [libsodium](https://doc.libsodium.org). Developed in collaboration with [Lumo](https://lumo.proton.me), Proton's private AI assistant. Not affiliated with Standard Notes or Proton.
