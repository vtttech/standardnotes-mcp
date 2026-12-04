# standardnotes-mcp

Private stdio MCP server giving Lumo (or any MCP client) end-to-end encrypted read/write access to a [Standard Notes](https://standardnotes.com) vault.

## Why

- **No credentials in your MCP client settings.** A one-time interactive `login` stores an encrypted session in the OS keychain (Windows Credential Manager, macOS Keychain, or Linux Secret Service via gnome-keyring). The MCP client config only ever holds your email - nothing secret.
- **E2EE intact.** Password and master key never leave this machine's RAM. Standard Notes' servers see ciphertext only, same as the official apps.
- **Local stdio only.** No network port is opened. Ever.
- **Single repo, complete package.** Clone, install, build, login, connect. Nothing else to fetch.

## Requirements

- Node.js >= 20
- Windows / macOS / Linux with a working OS keychain (Linux needs gnome-keyring or another Secret Service provider, plus libsecret)
- A Standard Notes account on protocol 004 (any account created or upgraded since 2020)

## Setup

```bash
git clone https://github.com/vtttech/standardnotes-mcp.git
cd standardnotes-mcp
npm install
npm run build
```

### One-time login (per machine)

```bash
npm run login
```

Prompts for email, password, and 2FA code. Derives your master key in RAM via Argon2id, signs in, and stores the session in the OS keychain. The password is discarded immediately after key derivation - never written to disk, never stored anywhere.

After login, the server resumes from the keychain session automatically on every start. No password needed again until the session is revoked or you run `logout`.

`npm run setup` runs this login flow automatically when no session is stored, so on a fresh machine you can skip straight to setup. Run `npm run login` standalone to re-login or add another account.

### Linux specifics

The code is identical on every platform. The keychain layer (`@napi-rs/keyring`) handles the backend swap automatically: on Windows it uses the Credential Manager, on Linux it talks to the **Secret Service** (D-Bus API), normally provided by `gnome-keyring`. Your session lands there instead of the Windows Credential Vault - same schema, same login flow.

**Packages needed (Debian/Ubuntu/Mint):**

```bash
sudo apt install gnome-keyring libsecret-1-0
```

- `gnome-keyring` - runs the Secret Service daemon that stores the session
- `libsecret-1-0` - the D-Bus library the prebuilt keyring binary talks to
- `build-essential` + `python3` - only needed if you develop or rebuild from source; the release binary ships prebuilt, no compilation on `npm install`

Other distros: install `gnome-keyring` and `libsecret` from your package manager (Fedora: `gnome-keyring libsecret`; Arch: `libsecret` and a Secret Service implementation such as `gnome-keyring` or `keepassxc`).

**Verify the keychain works before logging in (optional but recommended):**

```bash
secret-tool store --service=vtt-sn-mcp-test account probe  # type a password, then
secret-tool lookup --service=vtt-sn-mcp-test account probe  # should echo it back
secret-tool clear --service=vtt-sn-mcp-test account probe   # cleanup
```

If `secret-tool` hangs or errors, the Secret Service is not running (common on headless/Wayland-started-without-keyring setups). On Mint/Cinnamon, GNOME session keyring is started by `libpam-gnome-keyring` at login; if your session was restored by a display-manager restart the daemon may not be active - see `docs/troubleshooting.md`.

**Headless / SSH notes:**

- The keyring must be unlocked to store/retrieve the session. Logging into your desktop normally unlocks the `login` keyring automatically; over SSH there is no PAM keyring unlock, so `npm run login` may prompt for a keyring password or fail to reach the D-Bus session bus. Run `npm run login` from a normal desktop session.
- If you truly cannot run a desktop session, export `DBUS_SESSION_BUS_ADDRESS` pointing at the user bus (`unix:path=/run/user/<uid>/bus`) and unlock the keyring with `gnome-keyring-daemon --unlock`, entering the keyring password at the prompt.

**MCP client paths on Linux:** the Windows example above uses `C:\path\...`; on Linux it is simply `/home/<user>/path/to/standardnotes-mcp/dist/index.js`.

```json
{
  "mcpServers": {
    "standard-notes": {
      "type": "stdio",
      "command": "node",
      "args": ["/home/<user>/standardnotes-mcp/dist/index.js"],
      "env": { "SN_EMAIL": "you@example.com" }
    }
  }
}
```

**Keychain library.** As of v0.7.0 this project uses `@napi-rs/keyring` (Rust bindings to keyring-rs, actively maintained) instead of the abandoned `keytar` package. Benefits: prebuilt native binaries per platform, so no node-gyp and no ABI mismatch on Node upgrades. Existing sessions written by old keytar builds use a different Secret Service attribute layout (`account` vs `username`); run the one-time migration below, or simply `npm run login` again.

**One-time migration of an existing keytar session (Linux):**

```bash
pip install secretstorage
python3 - << 'EOF'
import secretstorage
conn = secretstorage.dbus_init()
coll = secretstorage.get_default_collection(conn)
for item in coll.get_all_items():
    attrs = item.get_attributes()
    if attrs.get('service') == 'mcp-standardnotes' and 'account' in attrs:
        account = attrs['account']
        secret = item.get_secret()
        item.delete()
        coll.create_item(f'keyring:{account}@mcp-standardnotes',
            {'service': 'mcp-standardnotes', 'username': account,
             'xdg:schema': 'org.freedesktop.Secret.Generic'}, secret)
        print(f'MIGRATED: {account}')
EOF
```


### Wire it into Lumo

In Lumo's MCP server settings, add a server:

- **ID:** `standard-notes`
- **Display name:** `Standard Notes`
- **Transport:** Local (command)
- **Command:** `node`
- **Args:** `"C:\path\to\standardnotes-mcp\dist\index.js"` (wherever the repo lives on this machine)
- **Environment:** `SN_EMAIL=you@example.com`
- **Secret environment:** leave empty

### Guided setup (any client)

```bash
npm run setup
```

Interactive, client-agnostic wiring: pick one or more AI clients (Claude Desktop, Claude Code, ChatGPT, Kimi Code, Lumo, Cursor, or a custom name), choose each one's governance identity (`SN_CLIENT_NAME`, used by `ai-<name>` frontmatter rules), and the config is written or printed ready to paste.

If no keychain session exists yet (or none matches `SN_EMAIL`), setup runs the login flow first — so a fresh machine only needs this one command. With a session already stored, setup goes straight to wiring, which makes it the tool for changing client configs later.

At the identity step you can press Enter/Y to accept the suggested name, answer `n`, or simply type a different name at the prompt. Two things worth knowing:

- **The name never affects whether the client connects.** The server accepts every connection regardless; the name is only used to decide which `ai-<name>:` frontmatter rules match. Naming Claude `workclaude` breaks nothing — you'd just write `ai-workclaude:` rules for it instead of `ai-claude:`.
- **A name mismatch fails open** (rules silently don't apply), so for sensitive notes use the default-deny pattern from the governance section below — then a mismatched name keeps the note hidden instead of exposing it.

### Other MCP clients

```json
{
  "mcpServers": {
    "standard-notes": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/standardnotes-mcp/dist/index.js"],
      "env": { "SN_EMAIL": "you@example.com" }
    }
  }
}
```

## Tools

| Tool | What it does |
|---|---|
| `notes_list` | Browse notes, most recently updated first (filter by folder with `tag: "<uuid-or-title>"`, `includeDescendants` for subtrees) |
| `notes_search` | Full-text search: `text` mode (all words must match) or `regex` mode; filters for tag, noteType, updatedAfter/Before, trashed; snippet windows around matches; cursor pagination |
| `notes_get` | Read one note. `format`: `content` (default), `full` (tags/timestamps/flags), `outline` (heading map), `section` (one heading's body) |
| `notes_create` / `notes_create_many` | Create one note, or up to 50 in one sync push (markdown, super, code, rich-text, task, spreadsheet, plain-text) |
| `notes_update` | Replace a note's body/title/type/tags, or restore it from trash (`trashed: false`) |
| `notes_append` | Insert text without resending the body — whole note or one markdown heading section (`"Parent::Child"`), append or prepend |
| `notes_replace_in` | Find-and-replace inside one note: literal or regex, per-rule case/replace-all, replacement counts in the result |
| `notes_delete` | Trash a note (recoverable) or purge with `permanent: true` |
| `notes_stats` | Vault stats: counts, sizes, oldest/newest/largest note, decrypt failures |
| `notes_update_many` / `notes_delete_many` | Patch or trash up to 50 notes in one sync push, per-note failure reporting |
| `notes_frontmatter` | Get/set/delete YAML frontmatter keys (line-surgery; the rest of the block is preserved byte-for-byte) |
| `smartviews_list` / `smartviews_notes` | List your SN Smart Views (saved searches) and run one — the saved predicate is evaluated locally |
| `notes_query` | Ad-hoc structured queries with SN's predicate JSON (keypath/operator/value trees over title, text, trashed, archived, pinned, noteType, tagsCount…) |
| `daily_list` / `daily_append` | Journal tools that interop with the SN Daily view (which groups notes by creation date): list a day's notes, append to today's journal note or create it |
| `notes_tasks` / `notes_task_toggle` | Find markdown checkbox tasks across the vault (open by default, filter by tag/note) and check them off |
| `notes_history` / `notes_revision_get` / `notes_revision_restore` | List server-kept revisions of a note, read a past version, or restore it (requires a subscription tier with note history) |
| `vault_export` | Export decrypted notes as markdown files + index.json. Only registered when `SN_ALLOW_EXPORT=true` |
| `tags_list` / `tags_get` / `tags_create` / `tags_update` / `tags_delete` | Full tag (folder) CRUD, including nesting via `parent` |
| `tags_attach` / `tags_detach` | Link/unlink tags to notes |
| `sync` | Force a sync with the server |

Mutating note tools return `previousSizeInBytes` / `currentSizeInBytes` so an accidental clobber is visible without a re-read. Section-targeted tools work on plain-text/markdown bodies; `super` (rich-text JSON) notes are whole-body-only.

## Resources & prompts

- `sn://notes/{uuid}` — full note by uuid
- `sn://tags` — uncapped tag snapshot with note counts
- `sn://status` — sync state, cache age, decrypt failures, active policy
- Prompts: `summarize-note`, `weekly-review`, `inbox-triage`

## Configuration

| Variable | Default | Description |
|---|---|---|
| `SN_EMAIL` | required | Account email. Must match the email used at `npm run login` exactly. |
| `SN_SERVER_URL` | `https://api.standardnotes.com` | Sync server. Change for self-hosted. |
| `KEYCHAIN_SERVICE` | `mcp-standardnotes` | Keychain service name (useful for multiple accounts). |
| `SN_CERT_FINGERPRINT` | unset | SHA-256 TLS cert pin for self-hosted servers. See docs/self-hosted.md. |
| `SN_CACHE_TTL_MS` | `30000` | Read-cache freshness window. `0` = re-sync before every read, `-1` = never. Writes always sync first regardless. |
| `SN_TIMEZONE` | `America/Los_Angeles` | IANA timezone for date-only search filters (`updatedAfter`/`updatedBefore`). |
| `SN_READ_ONLY` | `false` | `true` = write tools are not registered at all; the agent only sees read tools. |
| `SN_READ_TAGS` | unset | Comma-separated tag titles/uuids. When set, ONLY notes under these tags (and their subtrees) are readable. |
| `SN_DENY_TAGS` | unset | Comma-separated tag titles/uuids to withhold from reads (subtree-aware). Deny wins over `SN_READ_TAGS`. Out-of-scope notes appear as "not found". |
| `SN_DELETE_ELICITATION` | `false` | `true` = `notes_delete` asks the user to confirm via an elicitation prompt (needs a client that supports elicitation; without one, delete stays immediate). |
| `SN_GOVERNANCE` | `on` | Frontmatter AI governance: notes with `ai: read-only` reject every AI write; notes with `ai: no-access` are hidden entirely (filtered from list/search/query, read as "not found"). `off` disables enforcement. |
| `SN_ALLOW_EXPORT` | `false` | `true` registers `vault_export` — it writes DECRYPTED notes to disk, so it is opt-in. |
| `SN_EXPORT_DIR` | unset | Confine `vault_export` destinations to this directory tree. |
| `SN_CLIENT_NAME` | handshake name | Explicit AI client identity for per-client governance keys (`ai-<name>`). Set per client in each MCP config for the strongest guarantee. |

## AI governance

Any note can declare how the AI may treat it via a YAML frontmatter key:

```yaml
---
ai: read-only        # every AI: readable, not editable
ai-claude: no-access # Claude only: invisible
ai-kimi: ok          # Kimi: full access (per-client keys override `ai`)
---
```

- `ai: ok` (or absent) — full access.
- `ai: read-only` — readable; every write path (including batch tools) refuses with a `governance_read_only` error.
- `ai: no-access` — hidden: filtered from list/search/query results; reads and writes fail as "not found".
- `ai-<name>: <policy>` — per-client rule. `<name>` matches the caller's identity case-insensitively by substring (`ai-claude` matches a client identifying as `claude-desktop`). A matching per-client key overrides the global `ai` key.

The caller's identity comes from `SN_CLIENT_NAME` — set it per client in each MCP config, e.g. `"env": { "SN_EMAIL": "...", "SN_CLIENT_NAME": "claude" }` — and when unset, from the name the client reports in the MCP handshake. Set it explicitly for the strongest guarantee: the identity is then anchored in a config file you wrote, not self-reported.

Enforcement lives in the client, not in prompts — the refused content never enters the model's context, so it holds no matter what the agent is instructed to do. (One honest limit: this defends against the AI model and against accidents. A deliberately malicious client *app* could ignore this server entirely and read the keychain itself; the boundary against that is a separate SN account, not any MCP rule.) Combined with `SN_READ_TAGS`/`SN_DENY_TAGS` (which control *where* the AI can go), this controls *what it may do* once there.

## Auth lifecycle

- **`npm run login`** - one-time, interactive: email + password + 2FA. Session lands in the OS keychain.
- **Every server start** - reads the keychain session, no login round-trip, decrypts locally with the stored master key.
- **Access token expiry** - refreshed automatically from the stored refresh token. Invisible to you.
- **`npm run logout`** - wipes the keychain session. Use this to revoke MCP access without touching your SN password.

## Security

- Password exists in RAM only during login key derivation. Never logged, never stored.
- Session tokens and master key hex live in the OS keychain only.
- stdio transport. No HTTP listener.
- Logs go to stderr through a redactor that masks passwords, keys, JWTs, and token-like strings.
- All tool inputs validated with zod; user-supplied regexes are length-capped and ReDoS-guarded.
- Crypto primitives from `libsodium-wrappers-sumo` (Argon2id + XChaCha20-Poly1305).
- Blast-radius controls: `SN_READ_ONLY`, tag read scope (`SN_READ_TAGS`/`SN_DENY_TAGS`), delete confirmation (`SN_DELETE_ELICITATION`), and frontmatter AI governance (see above) — all enforced server-side, not by prompt.
- `vault_export` writes decrypted plaintext to disk and is therefore opt-in (`SN_ALLOW_EXPORT`), with optional directory confinement (`SN_EXPORT_DIR`). Protected notes are never exported.
- Every write force-syncs first, so the AI can never silently overwrite a newer edit made in another app.

See [SECURITY.md](./SECURITY.md) for the full security posture and how to report vulnerabilities.

## Troubleshooting

See [docs/troubleshooting.md](./docs/troubleshooting.md).

## Credits & license

MIT. Based on [lozit/mcp-standardnotes](https://github.com/lozit/mcp-standardnotes) by Guillaume Ferrari. Cryptographic primitives by [libsodium](https://doc.libsodium.org). Developed in collaboration with [Lumo](https://lumo.proton.me), Proton's private AI assistant.
