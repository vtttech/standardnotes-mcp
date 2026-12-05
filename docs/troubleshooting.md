# Troubleshooting

### "No session found. Run `npm run login` to authenticate first."

The keychain lookup (`service: mcp-standardnotes`, `username: SN_EMAIL`) found nothing. Make sure `SN_EMAIL` matches the email you used at login **exactly** (case-sensitive on some OSes).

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
    "mcp-standardnotes": {
      "command": "/Users/you/.nvm/versions/node/v22.13.1/bin/node",
      "args": ["/absolute/path/to/mcp-standardnotes/dist/index.js"],
      "env": { "SN_EMAIL": "you@example.com" }
    }
  }
}
```

Then quit the MCP client completely and relaunch.

Logs go to stderr - MCP clients capture and display them. Former location of the line: `the server log (MCP clients capture stderr)`.

### Rate limited (429) after repeated logins

Standard Notes caps auth at ~5/min. Wait a minute before retrying. Do **not** retry in a loop.

### Sync returns conflicts

On create/update, if the server returns conflicts, the MCP throws with the conflict payload instead of silently swallowing. For `notes_update`, the common cause is a stale `updated_at_timestamp` — fetch the note fresh (`notes_get`) and retry.

### Linux: keychain library won't load

As of v0.7.0 the keychain layer is `@napi-rs/keyring`, which ships prebuilt native binaries - there is no compile step and no libsecret headers needed. If loading fails, check your platform is supported (x64/arm64 glibc and musl Linux are covered) and that `node_modules/@napi-rs/keyring-*/keyring.*.node` exists after `npm install`; a corrupted cache is fixed by `rm -rf node_modules && npm install`.

### Linux: secret store fails or hangs, or MCP cannot read the session

keytar reaches the Secret Service over the D-Bus session bus, normally served by `gnome-keyring-daemon`. Check it is alive:

```bash
pgrep -a gnome-keyring-daemon || sudo apt install gnome-keyring libpam-gnome-keyring
```

Then log out of the desktop and back in so PAM unlocks the `login` keyring. Over SSH (no PAM unlock) either run `npm run login` from a desktop session instead, or export `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$UID/bus` and unlock the keyring with `gnome-keyring-daemon --unlock`.

### I want to switch accounts

Wipe the current session from the keychain, then re-login:

```bash
SN_EMAIL=old@example.com npm run logout
SN_EMAIL=new@example.com npm run login
```

### Migrating a keytar-era session (Linux)

Sessions written by old keytar builds use a different Secret Service attribute layout (`account` vs `username`). Either run `npm run login` again, or migrate in place:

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

### Migrating a keytar-era session (Linux)

Sessions written by old keytar builds use a different Secret Service attribute layout (`account` vs `username`). Either run `npm run login` again, or migrate in place:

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
        coll.create_item(f'keyring:{account}@mcp-standardnotes',
            {'service': 'mcp-standardnotes', 'username': account,
             'xdg:schema': 'org.freedesktop.Secret.Generic'}, secret)
        print(f'MIGRATED: {account}')
PYEOF
```
