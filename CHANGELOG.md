# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-11-28

First stable release.

### Changed
- Replaced `keytar` with `@napi-rs/keyring` for OS-keychain session storage; `keytar` is unmaintained (deprecated upstream repository).
- Added Linux support.

### Fixed
- Batch note creation (`notes_create_many`) now reliably saves all notes in a single sync push, with explicit error reporting when the server fails to save one or more notes in the batch.
