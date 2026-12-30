# Platforms

## macOS

- Node.js is not preinstalled. Install the LTS from [nodejs.org](https://nodejs.org/en/download) or with Homebrew (`brew install node`). If `npm install -g` fails with `EACCES`, either run it with `sudo` or use Homebrew's Node, which needs no sudo.
- The first time `node` reads the session, macOS asks whether it can use your login keychain. Choose **Always Allow**; **Deny** leaves the server with a credential access error instead of the session. See [troubleshooting](./troubleshooting.md#macos-keychain-access-denied-the-server-cant-read-the-session).
- Homebrew installs `node` under a versioned Cellar path (`/opt/homebrew/Cellar/node/23.11.0/bin/node`, or `/usr/local/Cellar/...` on Intel) that `brew upgrade node` removes. Setup writes Homebrew's stable link instead (`/opt/homebrew/bin/node` on Apple Silicon, `/usr/local/bin/node` on Intel) when it points at the same binary, so a later `brew upgrade node` does not break the config. If an older config already points at a removed path, re-run `standardnotes-mcp-setup`; see [troubleshooting](./troubleshooting.md#macos-claude-stopped-connecting-after-a-homebrew-node-upgrade).
- After setup, quit Claude Desktop with **Cmd+Q**, not just closing the window, or it keeps the old settings.

## Windows

- After installing Node.js, open a **new** terminal window so `node` and `npm` are found. If PowerShell refuses to run `standardnotes-mcp-setup` with "running scripts is disabled on this system", see [troubleshooting](./troubleshooting.md#windows-running-scripts-is-disabled-on-this-system).
- Claude Desktop's config goes to `%APPDATA%\Claude\claude_desktop_config.json` for the standard installer, or `%LOCALAPPDATA%\Claude-Data\<package family>\claude_desktop_config.json` for the Microsoft Store build: see [Claude Desktop](./clients.md#claude-desktop).
- `standardnotes-mcp-setup` writes the `"command": "node"` form for you. If you wrote the config by hand and the server doesn't start, see [troubleshooting](./troubleshooting.md#windows-the-client-cant-start-standardnotes-mcp).
- Run the tests from a path with an uppercase drive letter (`C:\...`); see [troubleshooting](./troubleshooting.md#windows-every-test-file-fails-before-running).

## Linux

On Linux the session is stored in the **Secret Service** (usually gnome-keyring):

```bash
sudo apt install gnome-keyring libsecret-1-0   # Debian/Ubuntu/Mint
```

The keyring must be unlocked; a normal desktop login does this. For headless or SSH sessions, see [troubleshooting](./troubleshooting.md#linux-secret-store-fails-or-hangs-or-mcp-cannot-read-the-session).
