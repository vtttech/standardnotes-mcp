# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
