# Installing with an AI assistant

This page is for an AI assistant that is helping someone install and connect standardnotes-mcp. It puts the steps in order, with a check after each one, and lists the rules the assistant must follow. A person can follow it too.

## Rules for the assistant

- **Never ask for the Standard Notes password or 2FA code in chat.** The person types them only into the setup page (`--web`) or the terminal prompt. The server never needs them again after login.
- **Never put a password, token or key in any config.** Client configs hold only `SN_EMAIL`, `SN_CLIENT_NAME` and optional scope settings. The session lives in the OS keychain.
- **The person runs the commands.** Give one command at a time, say what it should print, and wait for the result before the next step.
- **The assistant cannot restart its own app.** When a step needs a restart, tell the person to quit the app fully (Windows: system tray, Quit; macOS: Cmd+Q) and reopen it, then continue in the new session.
- **Do not guess paths.** Use what the commands print (`npm root -g`, the config path setup prints) rather than typical locations.

## Step 0: Which app is being connected?

Ask first. The answer decides where the config goes.

| App | Where setup writes | Details |
|---|---|---|
| Claude Desktop (installer build) | `%APPDATA%\Claude\claude_desktop_config.json` (Windows), `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) | [clients.md](./clients.md#claude-desktop) |
| Claude Desktop (Microsoft Store build) | `%LOCALAPPDATA%\Claude-Data\<package family>\claude_desktop_config.json` | [troubleshooting](./troubleshooting.md#windows-claude-desktop-never-shows-the-server) |
| Claude Code or the VS Code extension | `~/.claude.json` via `claude mcp add` | [clients.md](./clients.md#claude-code) |
| Cursor | `~/.cursor/mcp.json` | [clients.md](./clients.md#cursor) |
| Lumo | Fields pasted into Lumo's MCP settings | [clients.md](./clients.md#lumo-custom-mcp-settings) |
| Anything else | Printed JSON to paste | [clients.md](./clients.md#manual-json-config) |

Also ask which tags this app should see (or the whole vault). That becomes `SN_READ_TAGS`.

## Step 1: Node.js 20 or newer

Have the person run:

```bash
node --version
```

**Check:** it prints `v20` or higher. If `node` is not found or the version is older, install the LTS from [nodejs.org](https://nodejs.org/en/download) (macOS: Homebrew `brew install node` also works), then **open a new terminal window** so the new `node` and `npm` are on the PATH, and run the check again.

## Step 2: Install the package

```bash
npm install -g standardnotes-mcp
```

**Check:** it ends without `ERR!`. On macOS, `EACCES` means use Homebrew's Node or `sudo` (see [platforms](./platforms.md#macos)).

## Step 3: Sign in and connect the app

```bash
standardnotes-mcp-setup --web
```

A page opens in the browser, served by this computer on `127.0.0.1`. The person signs in there (email, password, 2FA if enabled), selects the app from Step 0 and the tags it may see, and finishes. Setup backs up the old config and shows what it wrote and where.

**Check:** the page or terminal shows the config path it wrote, and that path matches the app from Step 0.

If it fails:

- Windows PowerShell says `running scripts is disabled on this system`: see [troubleshooting](./troubleshooting.md#windows-running-scripts-is-disabled-on-this-system).
- The link answers `403` or `410`: run the command again and use the new link ([details](./troubleshooting.md#the-browser-setup-link-stopped-working-403-or-410)).
- No browser on this machine (for example over SSH): use `standardnotes-mcp-login`, which asks the same questions in the terminal.

## Step 4: Restart the app fully

Tell the person to quit the app completely and reopen it. Closing the window is not enough for Claude Desktop (it keeps running in the system tray on Windows and in the Dock on macOS). On macOS the first start may ask whether `node` can use the Keychain: choose **Always Allow**.

## Step 5: Confirm it works

In the newly started app, ask it to call `server_status` (for example: "What's the status of my Standard Notes connection?").

**Done when all of these are true:**

- `notes.total` is above zero.
- `policy.tagScope.readTags` lists the tags chosen in Step 0, and each entry in `policy.tagScopeStatus.readTags` shows `matched: true`. `matched: false` means a tag name doesn't exist in the vault: re-run `standardnotes-mcp-setup --web` and pick it from the list.
- `decryptFailures` shows zero notes and zero tags.
- `policy.clientIdentity` is the name you expect for this app (`claude`, `lumo`, `cursor`, ...).

If the app doesn't show the server at all, or `server_status` errors, go to [troubleshooting](./troubleshooting.md): "No session found", "Server disconnects immediately" and "Claude Desktop never shows the server" cover most first-run problems.

## Later

- Update: `npm install -g standardnotes-mcp@latest`, then restart the app fully.
- Change what an app may see: `standardnotes-mcp-setup --web` again; it shows each app's current scope.
- Revoke access: `standardnotes-mcp-logout <email>` wipes the keychain session without touching the Standard Notes password.
