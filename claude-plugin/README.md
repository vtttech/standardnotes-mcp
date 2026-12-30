# Standard Notes (community MCP)

Connect Claude to your end-to-end encrypted Standard Notes vault. This plugin bundles the local `standardnotes-mcp` MCP server, which syncs your vault on this computer, decrypts notes in memory, and enforces per-client tag scopes and per-note AI rules in the server. It bundles a `standard-notes` skill that explains how to use the tools safely.

This is an independent, community-built plugin. It is not affiliated with, endorsed by, or sponsored by Standard Notes or Proton.

## Requirements

- Node.js 20 or newer on your computer.
- A Standard Notes account on protocol 004 (free or paid).
- A working OS keychain (Windows Credential Manager, macOS Keychain, or Linux Secret Service) for the login session.

The local server runs in Claude Code and in Cowork sessions that run on your computer. Chat on claude.ai does not start local servers.

In Claude Code, install the plugin from this repository's marketplace:

```text
/plugin install standardnotes-mcp --marketplace vtttech/standardnotes-mcp
```

## Sign in once

Before enabling the plugin, sign in in a terminal so the session is stored in your OS keychain:

```bash
npx -y -p standardnotes-mcp@3.5.3 standardnotes-mcp-login --no-setup
```

Enter your email and password at the prompt (and a 2FA code if your account uses one). Never give your Standard Notes password or 2FA code to Claude. To sign out later, run:

```bash
npx -y -p standardnotes-mcp@3.5.3 standardnotes-mcp-logout <your-email>
```

Prefer a browser page? `npx -y -p standardnotes-mcp@3.5.3 standardnotes-mcp-setup --web` signs in and can also write other clients' configs.

## Configure

When you enable the plugin, Claude asks for these values:

| Setting | Environment variable | Purpose |
|---|---|---|
| Standard Notes email | `SN_EMAIL` | The account you signed in with (required). |
| Client name | `SN_CLIENT_NAME` | This client's identity for `ai-<name>:` rules. Default `claude`. |
| Visible tags | `SN_READ_TAGS` | Comma-separated tag allowlist; empty means the whole vault. |
| Hidden tags | `SN_DENY_TAGS` | Comma-separated hidden subtrees; deny wins over allow. |
| Read only | `SN_READ_ONLY` | On registers read tools only. |
| Tool groups | `SN_TOOLS` | Empty for the core set (default); add groups such as `history,periodic`, or `all` for every tool. |
| New note editor | `SN_NEW_NOTE_EDITOR` | Optional editor for new notes, e.g. `frontmatter-md-editor` (paid Standard Notes accounts). |

Per-note rules live in a note's frontmatter (`ai: read-only`, `ai: no-access`, `ai-claude: no-access`) and are enforced by the server, not by prompting Claude.

## Use it

Ask Claude things like:

- "What's the status of my Standard Notes connection?" (calls `server_status`, which shows the active scope and client identity).
- "Search my Standard Notes notes for meeting decisions."
- "Read the note about the Q1 plan and add a summary section."
- "Create a new note tagged Projects with today's outline."

Claude finds a note with a search or list tool first, then reads or edits it by UUID. Deletes and destructive changes need confirmation and are refused when they fall outside the configured tag scope or a note's AI rules.

## What it runs and fetches

The plugin starts `npx -y standardnotes-mcp@3.5.3`, which downloads that exact version of the open-source server and its dependencies from the public npm registry (`registry.npmjs.org`) into npm's local cache and runs it over stdio. The server is not bundled in this plugin folder.

At runtime the server connects only to your Standard Notes sync server, `https://api.standardnotes.com` by default, over HTTPS. It syncs and decrypts notes on your computer, keeps the login session and encryption key in the OS keychain, and keeps decrypted notes in memory only. It does not open a network port, write a note index to disk, or send telemetry to VTT Tech. Whatever Claude reads from the vault is sent to your AI provider under that provider's policy. Documentation is at [github.com/vtttech/standardnotes-mcp](https://github.com/vtttech/standardnotes-mcp).

## Privacy Policy

- **Data collection:** This plugin and the `standardnotes-mcp` server do not collect personal data for VTT Tech and send no telemetry. The plugin's configuration stores your Standard Notes email, client name, and optional scope settings in Claude's plugin settings. Your notes are fetched from your Standard Notes server and decrypted locally.
- **Use and storage:** The server uses your email and the keychain session to sync your vault, decrypt it in memory, and answer Claude's tool calls. The session and encryption key are stored in your OS keychain. Decrypted notes are not written to disk by the server and are discarded when the server process exits.
- **Third-party sharing:** Your notes are synced with Standard Notes (or your self-hosted server), which sees ciphertext only. Content Claude reads is shared with your AI provider as part of the conversation. VTT Tech does not receive your notes, email, session, or usage data. The npm registry sees the package download.
- **Retention:** The keychain session remains until you run `standardnotes-mcp-logout <email>` or remove it from your OS keychain. Node and npm may keep the downloaded package in their local caches. Claude may retain conversation content and logs under its own policies, and the plugin configuration remains until you remove it.
- **Contact:** Questions or requests can be opened at [github.com/vtttech/standardnotes-mcp/issues](https://github.com/vtttech/standardnotes-mcp/issues). Report security issues privately through GitHub Security Advisories as described in [SECURITY.md](https://github.com/vtttech/standardnotes-mcp/blob/main/SECURITY.md).

## License

MIT. See [LICENSE](./LICENSE).
