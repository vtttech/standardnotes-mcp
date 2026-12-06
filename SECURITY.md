# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 3.0.x | Yes |
| < 3.0 | No, please upgrade |

## Reporting a vulnerability

This is a personal, E2EE vault client. If you believe you have found a security issue — for example a way to leak note contents, bypass zero-knowledge encryption, escape a configured read scope, or escalate from an MCP client to the local session keys — please open a **private security advisory via GitHub Security Advisories** rather than a public issue.

Session tokens are stored in the OS keychain; never include them (or any note content) in a report. Dependency vulnerability reports are welcome too — run `npm audit` locally and reference the advisory ID (GHSA-…) in your report.

## Security posture

What this server does to protect the vault, by design:

**Encryption & credentials**
- Zero-knowledge intact: the password exists in RAM only during login key derivation (Argon2id); the Standard Notes server only ever sees ciphertext.
- Session tokens and the master key live in the OS keychain only — never in env vars, config files, or logs.
- stdio transport only. No HTTP listener, ever.
- Logs go to stderr through a redactor that masks passwords, keys, JWTs, and token-like strings.
- Crypto primitives from `libsodium-wrappers-sumo` (Argon2id + XChaCha20-Poly1305).

**Blast-radius controls (all opt-in via env)**
- `SN_READ_ONLY=true` — write tools are not registered at all; the MCP client never sees them.
- `SN_READ_TAGS` / `SN_DENY_TAGS` — tag-subtree read scope; out-of-scope notes are indistinguishable from nonexistent ones (no existence probing).
- `SN_SHARED_TEMPLATES=true` — the one opt-in widening of `SN_READ_TAGS`: notes with the templates tag (`SN_TEMPLATES_TAG`) become readable to that client even outside its scope, but only through `templates_list` and `notes_create_from_template`. Every other read and every write still treats them as out of scope; `SN_DENY_TAGS`, `ai: no-access` and per-client `ai-<name>: no-access` still hide them; their out-of-scope tags are never revealed. Off by default. Anything filed in the templates tag is readable by clients that enable it.
- Delete confirmation (on by default, `SN_DELETE_CONFIRM`) — every delete and trash needs the user's OK. Apps with MCP confirmation prompts show one. In apps without them, the first call deletes nothing and returns a one-time token; the AI must ask the user in chat and repeat the call with the token. A token covers exactly those notes and that trash/permanent choice, works once and expires after 10 minutes. This relies on the AI asking honestly: it stops accidental deletes, not an AI determined to delete. `SN_DELETE_CONFIRM=prompt` (or `SN_DELETE_ELICITATION=true`) accepts only the app's prompt and refuses deletes without one. Use `SN_READ_ONLY` where deletion must be impossible.
- `SN_ALLOW_EXPORT` — `vault_export` writes **decrypted plaintext to disk** and is therefore unregistered unless explicitly enabled; `SN_EXPORT_DIR` confines destinations.
- Frontmatter AI governance (`ai: read-only` / `ai: no-access`, plus per-client keys like `ai-claude: no-access`) is enforced in the client, not in prompts — refused content never enters the model's context. Client identity comes from operator-set `SN_CLIENT_NAME` (trusted) or the MCP handshake name (self-reported); a malicious client app is out of scope — that boundary requires separate SN credentials.

**Input hardening**
- All tool inputs validated with zod.
- User-supplied regexes (search, find-and-replace, Smart View predicates) are length-capped and rejected on nested quantifiers (ReDoS guard).
- SN "protected" notes are fully invisible to the AI: no titles, bodies, counts, tags, links or search results, and direct reads or writes answer "not found", exactly as for a note that doesn't exist.

**Write integrity**
- Every mutation force-syncs the vault first, so an edit can never silently overwrite a newer revision made in another app; sync conflicts are retried once against the server's copy.
- Mutating tools return size deltas so an accidental clobber is visible without a re-read.

## Known limitations

These are outside what the server can enforce:

- **Code running as your OS user.** Any program running as you, including an AI agent with shell or file access, can still read the keychain entry or this server's memory and decrypt the vault without going through the MCP. This is a known limitation of keychain-based local tools. For a hard boundary, run such agents under a separate OS user, or point them at a test Standard Notes account.
- **Client identity is trust-on-config.** `SN_CLIENT_NAME` is trusted because it comes from a config file you wrote; anything that can edit that file can claim another client's identity. Without it, the self-reported handshake name is used, which any app can fake.
- **What the AI provider sees.** End-to-end encryption ends at this server by design. Anything the AI reads is sent to that AI's provider and kept under the provider's policy. Scopes and `ai: no-access` control what the AI can read.
- **Prompt injection.** Enforcement limits what a tool call can do, not what an agent does with text it reads. Notes written by others (shared or imported content) can carry instructions aimed at the AI.
- **Plaintext on disk.** Decrypted notes held in RAM can reach swap or hibernation files; use full-disk encryption. `vault_export`, when enabled, writes plaintext files by design.
- **Plain HTTP.** `SN_SERVER_URL` is not forced to `https://`. Over `http://` the note contents stay encrypted, but login exchanges and session tokens do not. Use HTTPS for anything other than `localhost`.

## Dependency policy

`npm audit` is part of release gating; advisories are fixed promptly (see the Security sections in CHANGELOG.md). Run `npm run audit` (audit level: high) before submitting changes.
