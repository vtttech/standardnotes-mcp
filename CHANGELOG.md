# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `standardnotes-mcp-setup --web` (and `standardnotes-mcp-login --web`): the same setup in the browser. A page served by your own computer (`127.0.0.1`, one-time link, `--no-open` prints the link instead of opening it, `--port N` fixes the port) walks through the steps: sign in (skipped when a keychain session is already stored), tick the AI apps (found ones pre-ticked), give each a name and its tag scope — tags are checkboxes from your vault, with the current settings prefilled — then it writes the same configs as the terminal flow (timestamped backups, the Microsoft Store config-path detection, the `--config` override). A re-run shows what every app currently sees ("connected — name claude, sees only WSD") and only changes what you change. Same functions underneath as the terminal setup; no new dependencies.

## [3.4.1] - 2026-12-13

### Changed
- Docs: `notes_list` and `notes_search` now say plainly that `ai:` / `ai-<client>:` frontmatter keys never appear in the short fields and are **not** counted in `frontmatterMore`. They are policy, not metadata: `ai: ok` is the default and shows nothing, `ai: read-only` shows as `readOnly: true`, and a `no-access` note never appears at all.

### Fixed
- `notes_revisions` no longer returns each version's `requiredRole` (`CORE_USER` / `PLUS_USER` / `PRO_USER`) - an entitlement label the server uses internally to decide which versions this account may see, not a property of the version.
- `notes_create` with `notes` (several notes at once) is no longer refused with "also got text" when no top-level `text` was sent: the tool schema carried `text` with a default, and the MCP SDK applies schema defaults before the tool handler runs, so every batch call looked like it also passed one note's fields. The default now lives only in the schema the handler parses with, so `{ notes: [...] }` works and a real mix is still refused.
- `notes_create_from_template` now copies the template's **editor**. A template that lives in a plugin editor (`frontmatter-md-editor`) used to produce a note with `noteType: "unknown"` and no `editorIdentifier` — a note with no editor at all — and `SN_NEW_NOTE_EDITOR` was silently ignored, because the template path always passed an explicit note type and `getTemplate` never returned the editor. A template with an editor is now created in that editor (paid plans; a free account keeps the text as plain text and gets one notice explaining why), and the reply echoes `editor`. Markdown and Super templates keep their own type; a plain template is created without a type, so `SN_NEW_NOTE_EDITOR` applies exactly as it does for `notes_create`. Now stated in the tool description and README.
- `standardnotes-mcp-setup` / `standardnotes-mcp-install` wrote Claude Desktop's config to `%APPDATA%\Claude\claude_desktop_config.json` on Windows, but the **Microsoft Store (MSIX)** build reads `%LOCALAPPDATA%\Claude-Data\<package family>\claude_desktop_config.json` (e.g. `claude_pzs8sxrjxfjjc`). The write succeeded, no error appeared, and Claude never launched the server. The Store build is now detected — by its data folder, or by its package family before it has run — and its config is written there; a machine with the standard installer is unchanged (it has no data folder under `Claude-Data`). Setup prints the full path it wrote, warns when it had to create the folder (the sign the location was a guess), and `--config <path>` (or `SN_CLAUDE_CONFIG`) writes to a file you name, on setup, install and login alike. The `%APPDATA%` config is never created blindly for the Store build; see troubleshooting, "Windows: Claude Desktop never shows the server".

## [3.4.0] - 2026-12-10

### Added
- `notes_frontmatter` works on several notes at once: `uuids` (up to 50) applies the same key and value to every one, so a day's status updates or focus markers are one call instead of one per note. Each note's result carries its own `ok`/`error` (a missing, locked or protected note fails only for itself), the batch syncs once at the end, and `operation=get` returns each note's value. Mixing `uuid` with `uuids` is refused; the single-note shapes are unchanged.
- `notes_create` takes `editor`: the new note opens straight in a plugin editor (e.g. `frontmatter-md-editor`) instead of being created in one editor and moved in a second call. One call means no window in which the note exists in the wrong editor, and batch creates (`notes`) can set it per note. Paid accounts only (free accounts can't install plugins); refused together with `noteType` or with spreadsheet `rows`, and the identifier is validated the same way as `notes_update`. `notes_create` echoes the `editor` it applied.
- `notes_search` takes `exactTitle`: keep only notes whose title *is* the query (case and extra spaces ignored), so searching a known title such as "Journal 2026-12-09" returns that note instead of every note that mentions the words. Text mode only; combining it with `mode: "regex"` is refused with `invalid_input`.
- `notes_search` takes `titleOnly`: match titles alone, in text and regex mode.
- `SN_PERIODIC_TITLE`: the title format for the daily journal note, so `periodic_get`/`periodic_append` find vaults that name their daily notes differently — `SN_PERIODIC_TITLE="Today - {weekdayShort} {monthShort} {day}"` resolves to `Today - Thu Dec 10`. Placeholders: `{label}` (2026-12-10), `{date}`, `{year}`, `{month}`, `{monthShort}`, `{monthLong}`, `{day}`, `{weekdayShort}`, `{weekdayLong}`, `{isoWeek}`, `{week}` (English names). The same format is used to find the note and to create it, so they can't drift apart; weekly and monthly notes keep their `Week {label}` / `Month {label}` titles, so a day-style format can't clash with them. Unset keeps `Journal {label}`; an unknown placeholder is logged and the default kept.
- `periodic_get` (in the `periodic` group): read the period's note by date — today's journal, a week's, a month's — so the AI no longer has to build a title pattern out of `notes_search`/`notes_list`. Returns `found` plus the note's uuid, title and text, or `found: false` with what to do next; it never creates or appends anything.

### Removed (breaking)
- **The Smart View tools are gone:** `smartviews_list` and `smartviews_notes` are no longer registered. Standard Notes' saved searches are also no longer decrypted during sync (less work on every sync, a smaller cache), since nothing exposed them any more. `notes_query` runs the same kind of filter on demand and is the tool to reach for ("archived markdown notes", "notes where frontmatter status is active"). Its result is now just `{ notes, totalCount }`: the `view` field was always `null` for ad-hoc queries.
- **Duplicate tools are gone; the surviving tool takes an `operation`.** The core set drops from 24 to 21 tools and the `history` group from three tools to one:
  - `tags_attach` / `tags_detach` → `notes_update` with `addTags` / `removeTags` (one way to file a note; same scope and governance checks).
  - `notes_stats` → `server_status`, which already returned the same counts, note types, largest/oldest/newest note and sync health.
  - `notes_history` / `notes_revision_get` / `notes_revision_restore` → `notes_revisions` with `operation=list` / `get` / `restore` (in the `history` group). In read-only mode `list` and `get` still work and `restore` is refused, where before the whole tool was hidden.
  - `notes_link` → `notes_links` with `operation=list` (default) or `operation=add` (needs `target`); read-only mode keeps `list` and refuses `add`.

### Changed
- `notes_list` and `notes_search` previews are now the note's **body**: a YAML frontmatter block used to fill the whole 120-character preview ("--- org: wsd type: daily ...", 150 times in one list). Whitespace is collapsed to one line, so a preview is one readable line.
- The note's frontmatter comes back next to the preview as short fields — `{"type": "daily", "client": "wsd", "status": "active"}` — values flattened and cut at 60 characters (a cut value ends in `…`), at most 10 keys (about 160 characters). A note whose frontmatter has no displayable keys comes back as `{}`; a note with **no** frontmatter block has no `frontmatter` field at all, so a listing shows which notes still need one. Exact values stay available from `notes_frontmatter`, and `notes_query` still filters on `frontmatter.<key>`.
- `ai:` / `ai-<client>:` keys stay out of those fields (they are operator rules, not metadata), but a note they make read-only for this client now carries `readOnly: true` in `notes_list` and `notes_search`, so you see it while scanning instead of finding out by being refused. `no-access` notes still never appear.
- Frontmatter fields are **ordered, and the important ones can't be crowded out**: `status`, `focus`, `type`, `client`, `date` come first and are never dropped for budget, so a 60-character `jira` value can no longer hide a note's `status`. Long list values read as their first two entries plus a count (`SMARTMEET, PINE369 +8`) instead of 60 characters of comma-separated keys.
- Frontmatter keys the size budget leaves out are counted in `frontmatterMore` (`"frontmatterMore": 2`) instead of vanishing, so a listing says when to call `notes_frontmatter`.
- `noteType` is left out of summaries when it is `unknown` — the constant every note in a frontmatter-md-editor vault used to repeat; the custom editor is still reported by `notes_get`.
- `notes_list`, `notes_search` and `notes_query` take `preview: false`, which leaves the body preview out of every row — the real saving when scanning 150 notes. Previews are on by default.
- `notes_search` returns **one** snippet per hit by default (was 3 — three near-identical windows of the same text). `maxMatchesPerHit` still takes up to 50 for the rare note you want several spots from.
- Search snippets are taken from the note body: the title is already a field of every hit, so it is no longer repeated as a snippet. YAML frontmatter is no longer searched either, so `org: wsd` / `type: daily` / `ai:` lines stop matching queries and stop filling snippets; use `notes_query` with `frontmatter.<key>` for metadata.
- Search hits no longer carry `totalMatches` (it counted every word occurrence — "totalMatches: 185" said nothing useful) or `truncated`, which only reported that the count was bigger than the snippets shown.
- `tags_list` no longer returns each tag's `updatedAt`: a vault with 69 tags was sending 69 timestamps the AI never used, on every call. A tag in that list is now exactly `uuid`, `title`, `noteCount` and `parentUuid` — what the tool description already promised. `tags_get` still returns the full item, dates included, for the one tag it is asked about.
- Search ranking puts a note whose title *is* the query above every other hit, so a note that merely repeats the words in its body (or matches fuzzily) no longer competes with the note the user meant.

- Docs: the Frontmatter MD Editor install link points at the current manifest (`frontmatter-md-editor.json`), and the changelog no longer names the retired identifier, so the README and the identifier this server asks for agree.
- `server.json`, which is what the MCP Registry listing shows, now advertises `SN_PERIODIC_TAG` and `SN_PERIODIC_TITLE` next to the existing settings.

## [3.3.1] - 2026-12-08

### Changed
- Docs: example tag names in the README, troubleshooting guide and changelog now use `Work`.

## [3.3.0] - 2026-12-07

A shorter tool list. Every tool's name and description is sent to the AI with every message, so a long list takes context away from your notes and makes small models pick the wrong tool.

### Changed (breaking)
- **Three less-used tool groups are off by default:** `periodic` (`periodic_list`, `periodic_append`), `history` (`notes_history`, `notes_revision_get`, `notes_revision_restore`) and `vault` (`notes_stats`, `sync`). Every other tool is in the core set, which each AI app gets by default (26 tools). Turn the groups on per app with `SN_TOOLS` (see Added). **To keep every tool, add `SN_TOOLS=all` to the app's MCP settings.**
- **The batch tools are merged into the single ones.** `notes_create_many`, `notes_update_many` and `notes_delete_many` are gone: `notes_create` takes `notes` (up to 50), `notes_update` takes `updates`, and `notes_delete` takes `uuids`. Giving the list together with one note's fields is refused (`invalid_input`) instead of silently ignoring either. List entries are described briefly in the tool list but still validated in full before anything is written.
- A delete confirmation for several notes now tells the AI to call `notes_delete` or `notes_update` again, not the removed batch tools.

### Added
- `SN_TOOLS`: tool groups added to the core set, comma-separated, or `all` for every tool. Groups: `periodic` (journal, weekly and monthly notes), `history` (past versions), `vault` (`notes_stats`, `sync`). Single tool names work too. Unknown entries are logged and reported by `server_status`. `vault_export` still needs `SN_ALLOW_EXPORT=true` and isn't affected.
- When some groups are off, the AI is told which ones and what each is for, so it can tell the user what to add instead of guessing. `server_status` lists the groups that are off.

### Fixed
- The server no longer exits when Standard Notes can't be reached at startup. An outage (a 5xx error, a timeout or a network failure) used to end the process, so the AI app dropped the server until it was restarted. Now the server starts, retries the sync in the background (after 5 s, 15 s, 30 s, 1 min, then every 2 min), and tool calls return `sn_unavailable` ("Standard Notes isn't responding right now") until it answers. Other first-sync failures also no longer stop the server; tool calls report them.
- Requests to Standard Notes time out after 30 seconds instead of waiting forever.
- An outage during a token refresh no longer says to log in again.
- Overlapping tool calls share one sync instead of running several over the same data.
- Before the first sync, `server_status` no longer warns that every `SN_READ_TAGS` entry matches no tag.

## [3.2.0] - 2026-12-07

### Added
- `notes_update` / `notes_update_many` take `editor`: move a note to a plugin editor by its identifier (such as `frontmatter-md-editor`) without touching its text, so existing notes can be switched in bulk. Paid accounts only, since free accounts can't install custom plugins. Super notes are refused (their text isn't markdown). To go back to a built-in editor, set `noteType`.
- `notes_get` shows the note's `editor` when it names one, so plugin notes (which read back as type `unknown`) can be told apart.
- Spreadsheet notes (#26). `notes_create` / `notes_create_many` with `noteType: "spreadsheet"` take the cells as `rows` (one array per row) or as CSV, TSV or a markdown table in `text`, and write the spreadsheet editor's own format, so the sheet shows its data instead of an empty grid. Text cells are kept as text (dates and values like `007` aren't turned into numbers); plain numbers stay numbers; the grid grows past 75 x 26 when needed. `notes_get` returns a spreadsheet as `sheets` of rows of cells instead of the raw document. `notes_update` `rows` (or CSV in `text`) replaces the cells of the active sheet and keeps its other sheets and settings. Free accounts, which don't have the spreadsheet editor, get the cells as a markdown table in a plain-text note. Formulas are read back as `=...` but written as text.

### Changed
- Editor identifiers (`editor`, `SN_NEW_NOTE_EDITOR`) no longer need a dot, so plugins with a plain identifier such as `frontmatter-md-editor` (the Frontmatter MD Editor's identifier) are accepted.

### Fixed
- Asking for a spreadsheet note no longer creates an empty grid: the editor ignored the plain text it was given (#26).
- `notes_append`, `notes_replace_in` and other text edits refuse spreadsheet notes instead of breaking the sheet; the error points to `notes_update` `rows`.
- Changing a spreadsheet note to another type keeps its cells as a markdown table instead of leaving the editor's raw data in the note.

## [3.1.0] - 2026-12-06

### Changed
- Faster syncs on large vaults: after the first sync, each sync decrypts only the notes, tags and Smart Views that changed since the last one (plus any that failed before), instead of the whole vault. A change to an items key still decrypts everything.
- `standardnotes-mcp-login` now walks a new install through everything: after logging in it asks which AI clients to connect, then writes their config or shows the settings to paste. `--no-setup` (or a non-interactive run) logs in only.
- Setup prints Lumo's settings field by field in the order of Lumo's Add MCP server form, each value flush left on its own line so it copies cleanly, instead of a JSON snippet.
- Setup's closing tip points to the `server_status` tool (works in clients without resource support, such as Lumo).
- Much less of the AI's context window used. The tool list the AI receives with every message is about 37% smaller (about 8,700 → 5,500 tokens): tighter tool and field descriptions that keep example phrases, the order of steps and "use X instead" pointers, a short working guide in the startup instructions, and no repeated uuid regex, `$schema` or default `execution` fields in the schemas (inputs are still validated in full). Tool results are compact JSON, and note flags (trashed, archived, pinned, locked, protected) appear only when true.
- Smaller default results: `notes_list` and `smartviews_notes` return 25 notes (was 50), `notes_search` returns 3 snippets per note (was 10), and note previews are 120 characters (was 200). The AI can still ask for more (`limit` up to 200, `maxMatchesPerHit` up to 50). On a real vault a default list is about 57% smaller and a default search about 64% smaller.
- Free accounts are no longer reminded of paid plans. The plain-text fallback is explained once per session instead of on every note, link results drop the paid-feature note, refusals say a feature "isn't available on this account's plan" without naming plans, and the AI is told not to suggest upgrading unless asked.
- Setup no longer asks for each app's name: it keeps the name already in the app's config or uses the app's default, and explains names once in the summary. Only "Other" asks.
- Pressing Enter at setup's app list now connects the apps found on this computer instead of skipping; type 0 to skip.

### Fixed
- The printed Claude Code command put `--env` after the server path, where it could be passed to the server instead of to `claude`, and had no scope, so the server was added only for the current folder. It now uses `claude mcp add --scope user --env ... standardnotes-mcp -- <node> <server>`.
- `SN_EMAIL` no longer has to match the capitals used at login: the stored session is found whatever the case (`Me@example.com` and `me@example.com` are the same account), and logging in again with different capitals updates the existing session instead of adding a second one. The email sent to Standard Notes is unchanged, so existing logins keep working.
- Re-running setup no longer drops settings added by hand to a client's config (such as `SN_DENY_TAGS` or `SN_READ_ONLY`); only the email, client name and tag scope are replaced.
- Frontmatter edits no longer bring back the heading bug. Standard Notes doesn't read frontmatter, so a line directly above the closing `---` displays as a heading; a blank line before the fence prevents that. `notes_frontmatter` now adds new keys above that blank line instead of below it, keeps it when deleting a key, and includes it when creating a new frontmatter block.
- Appending table rows (`notes_append`, with or without `section`) no longer inserts a blank line that splits the table in two.
- Templates work with a tag scope. The Templates tag may sit outside `SN_READ_TAGS` (on a free plan it can't be nested under the scope tag); templates tagged with both it and an in-scope tag are offered. Templates outside the scope stay hidden, denied tags never match, and the out-of-scope tag is still not listed or copied onto new notes.
- Deletes are confirmed by default, in every AI app. `notes_delete`, `notes_delete_many` and trashing through `notes_update` / `notes_update_many` (`trashed=true`) ask the user first: in the app's confirmation prompt when it has one, otherwise the call deletes nothing and returns a question and a one-time `confirmToken`, and the AI repeats the call with the token only after the user says yes. Set with `SN_DELETE_CONFIRM` (`auto` default, `prompt`, `off`); the older `SN_DELETE_ELICITATION=true` means `prompt`, which refuses deletes (`confirmation_unavailable`) when the app can't show a prompt.
- `notes_update` can no longer wipe a note's tags by accident. New `addTags` / `removeTags` change only those tags (also in `notes_update_many`); `tags` still replaces all of them but now needs `replaceTags=true`.
- Replacing a note's tags no longer removes tags outside the AI's tag scope, which it can't see.
- Editing a note no longer switches it to a different editor. Every save used to rewrite the note's editor from its type, so notes in a custom plugin, Markdown Visual or the checklist editor went back to the default editor (or none) after any AI edit. A note now keeps its editor unless its type is changed on purpose.

### Added
- `SN_NEW_NOTE_EDITOR`: the editor new notes open in when the AI doesn't ask for a type, such as a custom plugin (`frontmatter-md-editor`). Paid accounts only, since free accounts can't install custom plugins; free accounts keep plain text.
- `SN_SHARED_TEMPLATES=true` (opt-in, per client): use every note with the templates tag even when it sits outside the client's `SN_READ_TAGS` scope, so AIs with different scopes can share one set of templates on a free plan without retagging each template into each scope. Shared templates are read-only and reachable only through `templates_list` and `notes_create_from_template`; denied tags and `ai: no-access` still hide them. `server_status` reports the setting.
- `notes_create_from_template` tags the new note with the client's scope tag when the template brings no usable tag, and asks for one (`tag_required`) when the scope has several.
- Setup finds Claude Desktop, Claude Code and Cursor on this computer, marks them in the app list, and connects them when you press Enter (type 0 to skip).
- Setup can add the server to Claude Code itself (`claude mcp add --scope user`, so it works in every project), replacing an existing entry; it falls back to printing the command.
- Setup asks which tags each AI client may see, checks the names against your vault (listing your tags, matching case-insensitively), and writes them as `SN_READ_TAGS`. Enter means the whole vault; when re-running for a client that already has tags set, Enter keeps them and `all` removes the limit.
- `server_status` / `sn://status` report which `SN_READ_TAGS` and `SN_DENY_TAGS` entries matched a tag, with warnings for any that didn't, and those warnings are included in the instructions the AI receives at startup (#18).

### Removed
- `daily_list` and `daily_append`. Use `periodic_list` and `periodic_append`, which default to the daily journal when no period is given.

## [3.0.1] - 2026-12-05

Fixes for installing from npm.

### Added
- `standardnotes-mcp-setup` command: the guided setup (login, then connect AI clients) is now available after `npm install -g`.
- `server_status` reports the server version.

### Fixed
- `standardnotes-mcp-login`, `-setup` and `-install` did nothing when installed globally on macOS and Linux (npm starts them through a symlink, which the start check didn't follow).
- Error messages pointed npm users at `npm run login` / `npm run build`, which only exist in a source checkout; they now name the installed commands.
- The version reported to MCP clients is read from package.json instead of being hard-coded.
- Minimum `@modelcontextprotocol/sdk` raised to the version the server actually needs.

### Changed
- README, self-hosted and troubleshooting docs lead with the npm install; building from source is a separate section.
- The npm package no longer ships source maps (they pointed at source files that aren't included) or a missing banner image.

## [3.0.0] - 2026-12-05

Built for free Standard Notes accounts: Obsidian-style links, search, templates and periodic notes that work on every plan, plus plan awareness so this server never creates a paid-only Standard Notes feature for a free account.

### Added
- **Plan awareness.** The account's plan is read from the roles Standard Notes reports on every response (`CORE_USER` = free, `PLUS_USER`/`PRO_USER` = paid); there is deliberately no override. On free accounts: new notes default to plain text, other paid editor types are saved as plain text with a notice, Super notes and nested folders are refused with reason `paid_feature`, Super note content is read-only, and note history only shows revisions the plan may view (matching the official app). `sn://status` reports the plan and which features are degraded.
- **Links and backlinks:** `notes_links` (outgoing, backlinks, unresolved and ambiguous `[[wikilinks]]`, plus native Standard Notes links and Super bubbles) and `notes_link` (adds a `[[wikilink]]` on every plan, and a native link on paid plans).
- **Relevance-ranked, typo-tolerant search.** `notes_search` text mode now ranks by relevance (BM25 over title and body with a fuzzy title boost) and tolerates small typos; new `sort` (`relevance`/`updated`) and `fuzzy` options, and hits flag `fuzzy` when they matched only approximately. Ranking statistics come only from notes the client may see.
- **Frontmatter queries:** `notes_query` accepts `frontmatter.<key>` keypaths (e.g. `frontmatter.status = "active"`, `frontmatter.tags includes "client"`).
- **Templates:** `templates_list` and `notes_create_from_template`, using notes in a `Templates` folder (`SN_TEMPLATES_TAG`) with `{{date}}`, `{{time}}`, `{{datetime}}`, `{{title}}`, `{{week}}`, `{{month}}`, `{{year}}` and custom `{{vars}}`. Plain substitution only, never code.
- **`server_status` tool:** the same data as the `sn://status` resource (detected plan, limited features, active policy, sync health), for clients like Lumo that can call tools but not read resources.
- **Weekly and monthly notes:** `periodic_list` and `periodic_append` (`Week 2026-W49`, `Month 2026-12`, and the daily `Journal YYYY-MM-DD`); optional `SN_PERIODIC_TAG` folder for new periodic notes.

### Changed
- **Timezone defaults to your computer's.** When `SN_TIMEZONE` isn't set, dates (search filters, journals, periodic notes, template `{{date}}`/`{{time}}`) now use the timezone of the machine running the server instead of a hard-coded `America/Los_Angeles`, falling back to UTC if the system reports none. `notes_create_from_template` now returns the `timezone` it used.
- **Renamed to `standardnotes-mcp` everywhere.** The MCP server name is now `StandardNotes-MCP`; CLI commands are `standardnotes-mcp`, `standardnotes-mcp-login`, `standardnotes-mcp-logout`, `standardnotes-mcp-install`; the config key written by setup is `standardnotes-mcp` (the old `mcp-standardnotes` entry is replaced, not duplicated); the keychain service is `standardnotes-mcp`, and sessions stored under the old name are moved over automatically on first start, so no re-login is needed; the User-Agent is `standardnotes-mcp/<version>`.
- `smartviews_list` now returns `{ smartViews, notice? }` instead of a bare array.
- `daily_append` creates the journal note with the plan's default type instead of always markdown, and its description no longer promises the SN Daily view (a paid feature).

### Fixed
- **Protected notes are now fully invisible.** A note protected in the Standard Notes app used to show up as a `[Protected]` placeholder, and its title still leaked through `notes_stats` (largest/oldest/newest). Its body was also still searchable and queryable, tasks were listed, and tag counts included it. It is now treated exactly like a note that doesn't exist, on every read and write path: no title, body, dates, tags, counts, search ranking, links, or "this note is protected" error. Tag note counts and note lists likewise count only notes the AI may see (also excluding `ai: no-access` and out-of-scope notes). `vault_export` no longer reports a skipped-protected count.
- **Edits no longer strip links.** Every MCP edit used to drop the note's references (links to other notes and attached files made in the SN app) and any app data this server doesn't model (editor settings, extension data). They're now preserved byte-for-byte.
- **Changes from other clients carried by a write's response are no longer dropped.** A write's sync response can include edits and deletions made in the SN app since the last sync; they were discarded while the sync position moved past them, so those notes and folders stayed visible until the server restarted. They're now applied.
- **Creation-date matching.** Standard Notes timestamps are microseconds; `daily_list` compared them with milliseconds and never matched, and `updatedBefore` in search excluded everything. Both now convert correctly.

### Security
- `notes_stats` no longer reveals `ai: no-access` notes (their titles could surface as the largest/oldest/newest note, and they were counted), and scoped clients now see only their own tag count and no vault-wide decrypt diagnostics. The `sync` tool's counts are likewise limited to what the client can see.
- Links, backlinks, frontmatter queries, ranked search and templates all apply the same scope and governance rules: a hidden note is indistinguishable from a missing one. New privacy tests cover each.
- Documented known limitations in README and SECURITY.md: other programs running as your OS user can read the keychain, `SN_CLIENT_NAME` is trust-on-config, `SN_DELETE_ELICITATION` falls back to deleting without asking in clients without elicitation, decrypted notes can reach swap, and `http://` server URLs expose session tokens. The npm package no longer includes the `dump-note` debug script.

## [2.1.5] - 2026-12-04

### Changed
- README rewritten top to bottom: quick start via `npm run setup`, connecting AI clients, a dedicated "Limiting an AI to folders" section (scopes), frontmatter governance with the write-order and fail-safe patterns, an honest three-layer security model (model / client app / OS user), grouped tool tables, and consolidated configuration. Linux keychain details moved to platform notes; the keytar migration script moved to docs/troubleshooting.md.

## [2.1.4] - 2026-12-04

### Security
- Closed the last two orphan vectors (found in live testing): `tags_detach` now refuses to remove a note's LAST in-scope tag (`scope_orphan`), and `tags_delete` on an in-scope tag refuses while the tag still holds notes with no other in-scope tag OR child tags (deleting a mid-level tag would drop its children — and their notes — out of scope). Both errors carry remediation hints (re-file first, then detach/delete).

## [2.1.3] - 2026-12-04

### Security
- Closed a read-escalation via tag writes (found in live testing): `tags_update` let a scoped client re-parent ANY tag under an allowed one, exposing every note in it — converting write access into full read access. Tag mutations (`tags_create`/`tags_update`/`tags_delete`) now only operate on tags inside the allowlist scope; re-parenting to a parent outside the scope or to top level is refused; new tags must nest under an in-scope tag.
- Scope roots (the tags named in `SN_READ_TAGS`) are now immutable to the scoped client — they cannot be renamed, moved, or deleted (`scope_tag_root`).
- `tags_list` / `tags_get` / tag filters no longer reveal tags outside the allowlist scope (previously all tag titles were visible, leaking vault structure).

## [2.1.2] - 2026-12-04

### Security
- Closed a scope-write gap found in live testing: `notes_create` / `notes_create_many` performed no scope checks, so a tag-scoped client (e.g. `SN_READ_TAGS=Work`) could create notes outside its scope — notes it could then neither see nor clean up. Under an allowlist scope, creates must now file the note under at least one in-scope tag (`scope_create_denied` otherwise), and denied tags are rejected.
- Same protection for retags: `notes_update` / `notes_update_many` with a `tags` patch must keep at least one in-scope tag, so a scoped client cannot untag an existing note out of its own scope (same orphaning vector).

## [2.1.1] - 2026-12-04

### Security
- Closed a tag-scope escape: `tags_attach` / `tags_detach` performed no scope or governance checks, so a tag-scoped client (e.g. `SN_READ_TAGS=Work`) could attach an out-of-scope note to an allowed tag and then read it. Both tools now reject out-of-scope and `ai: no-access` notes as not-found, refuse `ai: read-only` notes, and reject denied (hidden) tags.

## [2.1.0] - 2026-12-04

### Added
- `npm run setup` now runs the login flow inline when no usable keychain session exists (none stored, or none matching `SN_EMAIL`), then continues into client wiring — a fresh machine needs only this one command. With a session already stored, setup goes straight to wiring, making it the tool for changing client configs later. `npm run login` remains for re-login or adding another account.

### Fixed
- The password prompt no longer crashes on piped/non-TTY stdin (`stdin.setRawMode is not a function`); it falls back to a normal line prompt, which is safe because a pipe has no terminal echo to suppress.

## [2.0.3] - 2026-12-04

### Fixed
- `npm run setup` on Windows consoles where the npm wrapper detaches the TTY: line editing (backspace) was silently unavailable. Setup now detects a non-terminal stdin and prints the direct invocation (`node dist/cli/setup.js`) that restores editing.

## [2.0.2] - 2026-12-04

### Changed
- `npm run setup` identity step rewritten for clarity: each client now explains what the governance name does with a concrete frontmatter example, and asks a plain "Use the name X? [Y/n]" (typing a different name directly also works) instead of the bare "Identity name [x]:" prompt.

## [2.0.1] - 2026-12-04

### Fixed
- `npm run setup` (and the installer run via tsx from `src/`) failed with "Server entrypoint not found": `resolvePaths()` assumed the built `dist/cli` layout. It now always resolves the server entrypoint to `dist/index.js` regardless of where the CLI runs from.

## [2.0.0] - 2026-12-03

Obsidian-parity round two: Smart Views, batch operations, frontmatter with per-AI governance, journal tools, vault-wide tasks, export, note history, and guided multi-client setup.

Major bump because response shapes changed relative to 1.1.0 (the 1.2.0/1.3.0 headings below were internal milestones, never tagged or published; their changes are all part of this release).

### Breaking (relative to 1.1.0)
- `notes_search` returns `{ hits, totalCount, nextCursor }` instead of a bare array of summaries.
- `notes_get` default (`format=content`) returns `{ uuid, title, text, noteType }`; the previous full shape is available via `format=full`.
- `zod` is now v4 (dependency-level; tool behavior unchanged).

### Added
- **Smart Views**: your SN saved searches are decrypted and runnable — `smartviews_list` (with readable filter summaries) and `smartviews_notes` (evaluate a view locally). `notes_query` runs ad-hoc SN predicate JSON (and/or/not trees; =, !=, comparisons, startsWith, includes, ReDoS-guarded matches, in).
- **Batch tools**: `notes_update_many` / `notes_delete_many` — up to 50 notes in one sync push, per-note failure reporting, single batch delete confirmation under `SN_DELETE_ELICITATION`.
- **Frontmatter**: `notes_frontmatter` get/set/delete on markdown YAML blocks via line surgery (only the target key's lines change).
- **AI governance**: `ai: read-only` / `ai: no-access` frontmatter is enforced in the client — read-only notes reject all writes; no-access notes are hidden everywhere. `SN_GOVERNANCE=off` disables.
- **Per-AI governance**: `ai-<name>: <policy>` frontmatter keys apply per AI client (e.g. `ai-claude: no-access`, `ai-kimi: ok`). Client identity from operator-set `SN_CLIENT_NAME` or the MCP handshake name; matching per-client keys override the global `ai` key.
- **Guided setup**: `npm run setup` — interactive, client-agnostic MCP wiring (Claude Desktop/Code, ChatGPT, Kimi Code, Lumo, Cursor, or custom) that pins each client's governance identity in its config. `sn://status` now reports the active client identity.
- **Daily journal**: `daily_list` / `daily_append`, interoperating with the SN Daily view (notes grouped by creation date; appends create today's `Journal YYYY-MM-DD` note, which appears in the app's Daily view).
- **Tasks**: `notes_tasks` finds markdown checkboxes across the vault (filter by tag/note, open-only by default); `notes_task_toggle` checks them off.
- **Export**: `vault_export` writes decrypted notes as markdown + `index.json`. Opt-in via `SN_ALLOW_EXPORT`, confinable with `SN_EXPORT_DIR`; protected notes are never exported.
- **Note history**: `notes_history`, `notes_revision_get`, `notes_revision_restore` — list, read, and restore server-kept revisions (subscription-gated upstream).
- Notes now expose and preserve `archived` and `pinned` (settable via `notes_update`).

### Fixed
- `archived`/`pinned` flags were silently stripped when a note was edited via MCP (content is rebuilt on encrypt; the flags are now carried through).

### Changed
- SECURITY.md rewritten: supported versions updated, accidentally pasted `npm audit` dump removed, and the full security posture documented (blast-radius controls, governance enforcement, ReDoS guard, write-integrity invariants). README security section expanded to match.
- `.env.example` documents all current env vars (cache TTL, timezone, safety rails, governance, export).

### Removed
- Dead "reserved for future" code in the client (unused `generateItemsKeyRaw` import kept alive with `void`, unused `StoredSession` re-export).

## [1.2.0] - 2026-12-03

Robustness pass modeled on the leading Obsidian MCP servers: surgical edits, real search, safety rails, and MCP resources/prompts. All new behavior is opt-in; defaults are unchanged.

### Added
- `notes_append`: insert text into a note without resending its body. Optional `section` targets a markdown heading (`"Heading"` or `"Parent::Child"`, ambiguity reported with candidates); `position` append/prepend.
- `notes_replace_in`: literal or regex find-and-replace inside one note, rules applied in order, per-rule replacement counts. Regex input is length-capped and rejected on nested quantifiers (ReDoS guard).
- `notes_update` accepts `trashed` — notes can now be restored from trash (`trashed: false`).
- `notes_search` overhaul: `text` mode (every token must match) or `regex` mode; filters for tag (+`includeDescendants`), noteType, `updatedAfter`/`updatedBefore`, `includeTrashed`; snippet windows around each match; cursor pagination with `totalCount`.
- `notes_get` formats: `content` (default), `full`, `outline` (heading map), `section` (one heading's body).
- Size deltas (`previousSizeInBytes`/`currentSizeInBytes`) on every mutating note tool.
- Safety rails via env: `SN_READ_ONLY` (write tools not registered), `SN_READ_TAGS`/`SN_DENY_TAGS` (tag-subtree read scope; out-of-scope notes appear as not found), `SN_DELETE_ELICITATION` (confirm deletes via MCP elicitation).
- Structured tool errors: `{ reason, message, recoveryHint }` so agents can self-correct.
- MCP resources `sn://notes/{uuid}`, `sn://tags`, `sn://status`; prompts `summarize-note`, `weekly-review`, `inbox-triage`.
- `SN_TIMEZONE` (default `America/Los_Angeles`): date-only search filters are interpreted in this timezone instead of UTC.

### Changed
- Tool descriptions rewritten in intent-routing style ("Use this when… / Do NOT use for…").
- Protected-note masking now also blanks search snippets.

## [1.1.0] - 2026-12-03

Repo renamed to `standardnotes-mcp`; internal tooling cleaned up accordingly.

### Security
- Resolved all 24 `npm audit` vulnerabilities (14 moderate, 8 high, 2 critical → 0): `@modelcontextprotocol/sdk` → 1.32.2, `undici` → 7.30.3, `vitest`/`vite` → latest, `@typescript-eslint` → v8, and **zod 3 → 4.6.7** (memory-exhaustion DoS advisory). The zod 4 migration changed one internal API usage (`.refine()` schemas now expose `.shape` directly); tool behavior is unchanged.

### Removed
- Claude Desktop setup prompt at the end of `npm run login`. Login now exits after storing the keychain session. This is a Lumo-facing MCP; Claude onboarding does not belong in the login flow. (The `mcp-standardnotes-install` command remains available for anyone who still wants it.)

### Changed
- Package name and all repo URLs (`homepage`, `bugs`, `repository`, `mcpName`) updated from `vtt-standardnotes-mcp` / `vtttech-standardnotes-mcp` to `standardnotes-mcp`, matching the GitHub repo rename.
- README clone URL and all example paths updated to the new folder name.

## [1.0.0] - 2026-11-28

First stable release.

### Changed
- Replaced `keytar` with `@napi-rs/keyring` for OS-keychain session storage; `keytar` is unmaintained (deprecated upstream repository).
- Added Linux support.

### Fixed
- Batch note creation (`notes_create_many`) now reliably saves all notes in a single sync push, with explicit error reporting when the server fails to save one or more notes in the batch.
