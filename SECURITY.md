# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.3.x | :white_check_mark: |
| < 1.3 | :x: — please upgrade; 1.1.0 resolved all known dependency advisories |

## Reporting a vulnerability

This is a personal, E2EE vault client. If you believe you have found a security issue — for example a way to leak note contents, bypass zero-knowledge encryption, escape a configured read scope, or escalate from an MCP client to the local session keys — please open a **private security advisory via GitHub Security Advisories** rather than a public issue.

Session tokens are stored in the OS keychain; never include them (or any note content) in a report. Dependency vulnerability reports are welcome too — run `npm audit` locally and reference the advisory ID (GHSA-…) in your report.

## Security posture

What this server does to protect the vault, by design:

**Encryption & credentials**
- Zero-knowledge intact: the password exists in RAM only during login key derivation (Argon2id); the server only ever sees ciphertext.
- Session tokens and the master key live in the OS keychain only — never in env vars, config files, or logs.
- stdio transport only. No HTTP listener, ever.
- Logs go to stderr through a redactor that masks passwords, keys, JWTs, and token-like strings.
- Crypto primitives from `libsodium-wrappers-sumo` (Argon2id + XChaCha20-Poly1305).

**Blast-radius controls (all opt-in via env)**
- `SN_READ_ONLY=true` — write tools are not registered at all; the MCP client never sees them.
- `SN_READ_TAGS` / `SN_DENY_TAGS` — tag-subtree read scope; out-of-scope notes are indistinguishable from nonexistent ones (no existence probing).
- `SN_DELETE_ELICITATION=true` — deletions require interactive user confirmation.
- `SN_ALLOW_EXPORT` — `vault_export` writes **decrypted plaintext to disk** and is therefore unregistered unless explicitly enabled; `SN_EXPORT_DIR` confines destinations.
- Frontmatter AI governance (`ai: read-only` / `ai: no-access`, plus per-client keys like `ai-claude: no-access`) is enforced in the client, not in prompts — refused content never enters the model's context. Client identity comes from operator-set `SN_CLIENT_NAME` (trusted) or the MCP handshake name (self-reported); a malicious client app is out of scope — that boundary requires separate SN credentials.

**Input hardening**
- All tool inputs validated with zod.
- User-supplied regexes (search, find-and-replace, Smart View predicates) are length-capped and rejected on nested quantifiers (ReDoS guard).
- SN "protected" notes are never decrypted into tool output: listings mask them, reads/writes refuse, exports skip them.

**Write integrity**
- Every mutation force-syncs the vault first, so an edit can never silently overwrite a newer revision made in another app; sync conflicts are retried once against the server's copy.
- Mutating tools return size deltas so an accidental clobber is visible without a re-read.

## Dependency policy

`npm audit` is part of release gating; advisories are fixed promptly (see the Security sections in CHANGELOG.md — e.g. v1.1.0 resolved all 24 open advisories including the zod 4 migration). Run `npm run audit` (audit level: high) before submitting changes.
