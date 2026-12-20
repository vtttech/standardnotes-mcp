# Setup

## Browser setup

Setup can run as a page instead of the typed prompts - the same steps, the same config files and backups, in your browser. The page is served by your own computer on `127.0.0.1`.

```bash
standardnotes-mcp-setup --web      # connect or reconfigure AI clients (asks you to sign in if no session is stored)
standardnotes-mcp-login --web      # the same page, straight after logging in
npm run setup -- --web             # from a source checkout (runs from source; no build needed)
```

Both commands take the same flags:

| Flag | Effect |
|---|---|
| `--no-open` | print the link instead of opening your browser (handy over SSH or in a terminal you're already watching) |
| `--port N` | serve on a fixed port (default: any free port) |

**The link is one-time and time-limited.** It carries a random token that only that run accepts, so:

- it is valid for **10 minutes from the moment the command starts** - using the page does not extend it;
- pressing **Close** on the last page ends the run at once, and the command exits (a timeout also exits non-zero, after printing `timed out waiting; closing.`);
- **a new run makes a new link.** An earlier link answers `403 Bad or missing token` (belongs to a previous run) or `410 Link expired` (past the 10 minutes), or fails to connect if the command has already exited - start the command again rather than reloading;
- it listens on `127.0.0.1` only, so the browser must be on the same computer;
- with more than one account in the keychain the page asks which one first; `SN_EMAIL` preselects it.

The sign-in form on that page posts straight to Standard Notes; nothing else leaves the machine. **There is no MCP tool for this page** - `--web` (on `standardnotes-mcp-setup` or `standardnotes-mcp-login`) is the only way to open it, so an AI cannot trigger it on its own.

If the link stops answering, see [troubleshooting](./troubleshooting.md#the-browser-setup-link-stopped-working-403-or-410).

## From source

```bash
git clone https://github.com/vtttech/standardnotes-mcp.git
cd standardnotes-mcp
npm install
npm run build
npm run setup
```

In a source checkout the commands are `npm run setup`, `npm run login` and `npm run logout -- <email>`, and the server is `dist/index.js`. After pulling changes, run `npm run build` and restart your AI clients.

## Updating

`npm install -g standardnotes-mcp@latest`, then fully restart your AI clients. What changed in each version is in [CHANGELOG.md](../CHANGELOG.md).

## Auth lifecycle

- **Login** (`standardnotes-mcp-login`): email, password and 2FA, once per machine. The password is used once for key derivation and discarded; the master key is derived in RAM and the session stored in the OS keychain.
- **Every server start**: reads the keychain session - no password, no login round-trip.
- **Token expiry**: refreshed automatically.
- **`standardnotes-mcp-logout <email>`**: wipes the keychain session.
