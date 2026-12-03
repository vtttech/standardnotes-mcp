# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
