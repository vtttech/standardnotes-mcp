# Connecting AI clients

The app step (in `standardnotes-mcp-login`, or later `standardnotes-mcp-setup`) offers Claude Desktop, Claude Code, ChatGPT, Kimi Code, Lumo, Cursor, or any custom client. Claude Desktop, Claude Code and Cursor are marked when they're found on this computer, and pressing Enter connects those. For Claude Desktop and Cursor it writes the config directly, with a timestamped backup. For Claude Code it offers to run `claude mcp add --scope user ...` for you (the server is then available in every project), and prints the command instead if you decline or it fails. For the rest it prints ready-to-paste settings with the exact paths for your machine. Type 0 at the app list to skip that part.

Prefer a page to the prompts? **[Browser setup (`--web`)](./setup.md#browser-setup)** opens the same steps in your browser: sign in (skipped when a session is already stored), select the check box for each app to connect and for each tag it may see from your vault, and it writes the same configs - including on a re-run, where every connected app shows what it currently sees. The page is served by your own computer on `127.0.0.1` with a one-time link that lasts 10 minutes; nothing is sent anywhere except the sign-in you type, straight to Standard Notes.

Each app gets a name (`SN_CLIENT_NAME`) that per-note rules such as `ai-lumo: no-access` match. Setup doesn't ask: it keeps the name already in the app's config, or uses the app's default (`claude`, `lumo`, `cursor`, ...); only "Other" asks for one. To change it, edit `SN_CLIENT_NAME` in the app's MCP settings.

For each client it asks which tags it may see, checks the names against your vault, and writes them as `SN_READ_TAGS` (see [scopes and AI rules](./scopes-and-rules.md#limiting-an-ai-to-tags-scopes)). Press Enter for the whole vault. When re-running setup for a client that already has tags set, Enter keeps them and `all` removes the limit. Settings you added by hand, such as `SN_DENY_TAGS` or `SN_READ_ONLY`, are kept.

## Claude Desktop

Claude Desktop's config is written to the file **that build reads**: `%APPDATA%\Claude\claude_desktop_config.json` for the standard Windows installer, `%LOCALAPPDATA%\Claude-Data\<package family>\claude_desktop_config.json` for the Microsoft Store build (which never reads the `%APPDATA%` file), and `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS. The full path written is always printed, and if its folder didn't exist setup says so rather than assuming - see [troubleshooting](./troubleshooting.md#windows-claude-desktop-never-shows-the-server) if the server doesn't appear. `--config <path>` (or `SN_CLAUDE_CONFIG`) writes to the file you name instead.

## Claude Code

Claude Code's entry is the top-level `mcpServers` entry in `~/.claude.json`, which the **Claude extension for VS Code** reads too - one entry, so the CLI and VS Code share the same name and tag scope, and VS Code sessions are recorded under the CLI's `SN_CLIENT_NAME` as well. Restart any open Claude Code sessions after adding it.

## Cursor

Cursor's config is written directly, with a timestamped backup, to `~/.cursor/mcp.json`. Restart Cursor after the change.

## Lumo (Custom MCP settings)

Run `standardnotes-mcp-login` and pick Lumo: it prints these fields with the exact values for your machine. To fill them in by hand, choose **Add MCP server** in Lumo's MCP settings:

| Lumo field | Value |
|---|---|
| **ID** | `standardnotes-mcp` |
| **Display name** | `Standard Notes` |
| **Description (optional)** | `Search, read and edit notes in my Standard Notes vault.` - Lumo is sent this text; never put credentials in it. |
| **Transport** | `Local (command)` |
| **Command** | `node` (if Lumo can't find it, use the full path from `where node` / `which node`) |
| **Args (one per line)** | The absolute path to the server: run `npm root -g` and append `/standardnotes-mcp/dist/index.js` (Windows: `\standardnotes-mcp\dist\index.js`). That is the source of truth for your machine; typically `C:\Users\you\AppData\Roaming\npm\node_modules\standardnotes-mcp\dist\index.js` on Windows, `/opt/homebrew/lib/node_modules/standardnotes-mcp/dist/index.js` on Apple Silicon with Homebrew Node, `/usr/local/lib/node_modules/standardnotes-mcp/dist/index.js` on Intel macOS and Linux. In a source checkout, `dist/index.js`. One line, no quotes |
| **Environment** | `SN_EMAIL=you@example.com` and `SN_CLIENT_NAME=lumo`, one per line; optionally `SN_READ_TAGS=...`, `SN_DENY_TAGS=...`, `SN_READ_ONLY=true`, `SN_TOOLS=...` |
| **Secret environment** | Leave empty. Your session is in the OS keychain. Never put your Standard Notes password anywhere. |

Click **Add server**, then ask Lumo "how many notes are in my vault?" - the answer comes from `server_status` and reflects your scope. If it fails, see [troubleshooting](./troubleshooting.md#lumo-the-server-fails-to-add-or-answer).

## ChatGPT

ChatGPT does not read a config file on this computer: MCP connectors are added in ChatGPT's own settings (Plugins / Connectors) and take a hosted URL. This server runs locally over stdio. To use it with ChatGPT you would bridge it to a URL (for example with `npx -y mcp-remote`), or pick an app that runs local servers: Claude Desktop, Cursor, Claude Code or Cline. The entry printed by setup is what such a bridge or client would run.

## Kimi Code (CLI)

Kimi keeps its MCP servers in its own folder, `~/.kimi/` - for example `~/.kimi/mcp.json` on macOS and Linux, `C:\Users\<you>\.kimi\mcp.json` on Windows. Save the JSON below as `mcp.json` there and start Kimi with `kimi --mcp-config-file <that file>`, or add the server from a terminal: `kimi mcp add --transport stdio standardnotes-mcp -- <node> <dist/index.js>`.

## Manual JSON config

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

- `SN_EMAIL`: which account (the email you logged in with; capitals don't matter).
- `SN_CLIENT_NAME`: the client's **governance identity**; per-note rules like `ai-claude: ...` match against it. Set it explicitly so it comes from a config *you* wrote.
- `SN_READ_TAGS`: optional **tag scope** (see [scopes and AI rules](./scopes-and-rules.md#limiting-an-ai-to-tags-scopes)). Omit for full-vault access.

**Windows:** `standardnotes-mcp-setup` writes the `"command": "node"` form for you. If you wrote the config by hand and the server doesn't start, see [troubleshooting](./troubleshooting.md#windows-the-client-cant-start-standardnotes-mcp).

Restart the client fully after changing its config.

