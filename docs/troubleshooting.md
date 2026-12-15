# Troubleshooting

### "No session found. Run `standardnotes-mcp-login` to authenticate first."

The keychain lookup (`service: standardnotes-mcp`, `username: SN_EMAIL`) found nothing. (Sessions saved by versions before 3.0.0 under the old name `mcp-standardnotes` are moved over automatically on first start.) Make sure `SN_EMAIL` is the email you used at login. Capitals don't matter (since 3.1.0), but spelling and spaces do. `standardnotes-mcp-login` again if in doubt.

### "Account is not on protocol 004..."

Legacy 003 accounts are rejected. Upgrade via the official Standard Notes app (Preferences → Security → Upgrade Encryption).

### Notes created via MCP don't appear in the official SN app

This was a known bug fixed in early 2026: the AAD `kp` field must be omitted for items-key-encrypted notes/tags (it's only included for items_keys encrypted under the root key). If you're on an old revision of this project and see this symptom, update.

### Server disconnects immediately in the MCP client

Logs show `SyntaxError: Unexpected token '??='`?

The MCP client does not inherit your shell's `nvm` setup — it's resolving `node` to an old version from its own PATH. Use an **absolute path** to a Node ≥ 20 binary in the `command` field:

```json
{
  "mcpServers": {
    "standardnotes-mcp": {
      "command": "/Users/you/.nvm/versions/node/v22.13.1/bin/node",
      "args": ["/Users/you/.nvm/versions/node/v22.13.1/lib/node_modules/standardnotes-mcp/dist/index.js"],
      "env": { "SN_EMAIL": "you@example.com" }
    }
  }
}
```

The `args` path is the server inside your global npm folder (`npm root -g` prints it); for a source checkout, use its `dist/index.js`. Then quit the MCP client completely and relaunch.

Logs go to stderr; MCP clients capture and display them.

### Windows: the client can't start `standardnotes-mcp`

Many clients can't start npm's `.cmd` command wrappers, so `"command": "standardnotes-mcp"` fails silently. Use `"command": "node"` with `"args": ["<path>\\standardnotes-mcp\\dist\\index.js"]`, where `<path>` is the output of `npm root -g` (for a source checkout, the path to its `dist\index.js`). `standardnotes-mcp-setup` writes this form for you. Restart the client fully afterwards.

### Lumo: the server fails to add or answer

- **Lumo can't find `node`:** put the full path from `where node` / `which node` in **Command**.
- **"Cannot find module":** check **Args**. Re-run `npm root -g` and append `\standardnotes-mcp\dist\index.js`; in a source checkout, run `npm run build` first.
- **Auth error:** run `standardnotes-mcp-login` and check `SN_EMAIL` matches the email you logged in with.

### Tools fail with `sn_unavailable`

Standard Notes isn't responding (a 5xx error or a timeout). The server keeps running and retries in the background; try again in a minute or two. If it lasts, check whether the Standard Notes web app can sync.

### Rate limited (429) after repeated logins

Standard Notes caps auth at ~5/min. Wait a minute before retrying. Do **not** retry in a loop.

### Sync returns conflicts

On create/update, if the server returns conflicts, the MCP throws with the conflict payload instead of silently swallowing. For `notes_update`, the common cause is a stale `updated_at_timestamp` — fetch the note fresh (`notes_get`) and retry.

### Linux: keychain library won't load

As of v0.7.0 the keychain layer is `@napi-rs/keyring`, which ships prebuilt native binaries - there is no compile step and no libsecret headers needed. If loading fails, check your platform is supported (x64/arm64 glibc and musl Linux are covered) and that `node_modules/@napi-rs/keyring-*/keyring.*.node` exists after installing; a corrupted install is fixed by reinstalling (`npm install -g standardnotes-mcp`, or `rm -rf node_modules && npm install` in a source checkout).

### Linux: secret store fails or hangs, or MCP cannot read the session

The keychain library reaches the Secret Service over the D-Bus session bus, normally served by `gnome-keyring-daemon`. Check it is alive:

```bash
pgrep -a gnome-keyring-daemon || sudo apt install gnome-keyring libpam-gnome-keyring
```

Then log out of the desktop and back in so PAM unlocks the `login` keyring. Over SSH (no PAM unlock) either run `standardnotes-mcp-login` from a desktop session instead, or export `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$UID/bus` and unlock the keyring with `gnome-keyring-daemon --unlock`.

### The AI sees no notes, or fewer than expected

Ask it to run the `server_status` tool. Under `policy.tagScopeStatus` it lists each `SN_READ_TAGS` and `SN_DENY_TAGS` entry and whether it matched a tag, with a warning for any that did not. An entry that matches no tag is skipped: a misspelled `SN_READ_TAGS` leaves the AI seeing nothing, and a misspelled `SN_DENY_TAGS` hides nothing. Fix the spelling in the client config (or re-run `standardnotes-mcp-setup`, which checks tag names against your vault) and restart the client.

### The AI says there are no templates

With a tag scope (`SN_READ_TAGS`), templates outside that scope are hidden by default, and on a free plan the Templates tag usually is outside it. Either tag each template with the AI's tag as well (e.g. Templates + Work), or add `SN_SHARED_TEMPLATES=true` to that AI's config and restart it. See [Templates with tag scopes](../README.md#templates-with-tag-scopes). Templates in an `SN_DENY_TAGS` tag or marked `ai: no-access` stay hidden either way.

### I want to switch accounts

Wipe the current session from the keychain, then re-login:

```bash
standardnotes-mcp-logout old@example.com
SN_EMAIL=new@example.com standardnotes-mcp-login
```

### Windows: Claude Desktop never shows the server

`standardnotes-mcp-setup` writes `%APPDATA%\Claude\claude_desktop_config.json`, which is where the **standard installer's** Claude Desktop reads its config. The **Microsoft Store (MSIX) build** keeps its data under `%LOCALAPPDATA%\Claude-Data\<package family>` (for example `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`) and never reads the `%APPDATA%` file: the write succeeds, no error appears, and the server is never launched (and `mcp-server-standardnotes-mcp.log` is never created).

Since **3.4.1** setup looks for the Store build's data folder first and writes there (the full path is printed), and says so when the config folder had to be created — the sign the location was a guess. To check or fix by hand:

1. In Claude Desktop open **Settings → Developer → Edit Config**: that is the file Claude actually reads.
2. If the `standardnotes-mcp` entry isn't in it, re-run setup with that path: `standardnotes-mcp-setup --config "<that file>"` (or `standardnotes-mcp-install desktop --config "<that file>"`, or set `SN_CLAUDE_CONFIG` to it).
3. Quit Claude Desktop from the system tray and reopen it. A server that still fails to start then leaves a log in `%LOCALAPPDATA%\Claude\logs`.

On older versions, copy the entry across by hand and delete the stray `%APPDATA%\Claude\claude_desktop_config.json` (and that folder if it is left empty).

### Windows: every test file fails before running

Running `npm test` from a path with a lowercase drive letter (`c:\...`, which some terminals and editors use) makes Vitest load its own modules twice, and every test file fails with `Cannot read properties of undefined (reading 'config')`. Start from an uppercase one: in PowerShell, `Set-Location C:\path\to\standardnotes-mcp` before `npm test`.

### Migrating a keytar-era session (Linux)

Sessions written by old keytar builds use a different Secret Service attribute layout (`account` vs `username`). Either run `standardnotes-mcp-login` again, or migrate in place:

```bash
pip install secretstorage
python3 - << 'PYEOF'
import secretstorage
conn = secretstorage.dbus_init()
coll = secretstorage.get_default_collection(conn)
for item in coll.get_all_items():
    attrs = item.get_attributes()
    if attrs.get('service') == 'mcp-standardnotes' and 'account' in attrs:
        account = attrs['account']
        secret = item.get_secret()
        item.delete()
        coll.create_item(f'keyring:{account}@standardnotes-mcp',
            {'service': 'standardnotes-mcp', 'username': account,
             'xdg:schema': 'org.freedesktop.Secret.Generic'}, secret)
        print(f'MIGRATED: {account}')
PYEOF
```
