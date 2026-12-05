# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
- Closed a scope-write gap found in live testing: `notes_create` / `notes_create_many` performed no scope checks, so a tag-scoped client (e.g. `SN_READ_TAGS=WSD`) could create notes outside its scope — notes it could then neither see nor clean up. Under an allowlist scope, creates must now file the note under at least one in-scope tag (`scope_create_denied` otherwise), and denied tags are rejected.
- Same protection for retags: `notes_update` / `notes_update_many` with a `tags` patch must keep at least one in-scope tag, so a scoped client cannot untag an existing note out of its own scope (same orphaning vector).

## [2.1.1] - 2026-12-04

### Security
- Closed a tag-scope escape: `tags_attach` / `tags_detach` performed no scope or governance checks, so a tag-scoped client (e.g. `SN_READ_TAGS=WSD`) could attach an out-of-scope note to an allowed tag and then read it. Both tools now reject out-of-scope and `ai: no-access` notes as not-found, refuse `ai: read-only` notes, and reject denied (hidden) tags.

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
