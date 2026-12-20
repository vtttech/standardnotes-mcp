# Configuration

Every setting is an environment variable, set in that app's MCP config (the `env` object) or in the shell that starts the server. [.env.example](../.env.example) lists them all as a checklist.

| Variable | Default | Description |
|---|---|---|
| `SN_EMAIL` | required | Account email, as used at login (not case-sensitive) |
| `SN_CLIENT_NAME` | handshake name | Identity for `ai-<name>` rules - set per client |
| `SN_READ_TAGS` | unset | Allowlist of visible tag subtrees |
| `SN_DENY_TAGS` | unset | Hidden tag subtrees; deny wins |
| `SN_READ_ONLY` | `false` | `true` = write tools not registered |
| `SN_TOOLS` | core set | Tool groups added to the core set, comma-separated (`history,periodic`), or `all`; see [Tools](./tools.md) |
| `SN_GOVERNANCE` | `on` | Frontmatter `ai:` enforcement; `off` disables |
| `SN_TEMPLATES_TAG` | `Templates` | Tag whose notes are templates |
| `SN_SHARED_TEMPLATES` | `false` | `true` = this AI can use every note with that tag as a template, even outside `SN_READ_TAGS` (read-only, template tools only; see [Templates with tag scopes](./templates-and-daily.md#templates-with-tag-scopes)) |
| `SN_PERIODIC_TAG` | unset | Tag added to new daily/weekly/monthly notes |
| `SN_PERIODIC_TITLE` | unset | Title format for the **daily** journal note, e.g. `Today - {weekdayShort} {monthShort} {day}` for daily notes named `Today - Thu Dec 10`; the same format finds *and* creates the note. Placeholders: `{label}` (2026-12-10), `{date}`, `{year}`, `{month}`, `{monthShort}`, `{monthLong}`, `{day}`, `{weekdayShort}`, `{weekdayLong}`, `{isoWeek}`, `{week}` (English names). Unset: `Journal {label}`. Weekly and monthly notes keep `Week {label}` / `Month {label}`. Unknown placeholders are logged and ignored |
| `SN_NEW_NOTE_EDITOR` | unset | Editor new notes open in when the AI doesn't ask for a type, e.g. `frontmatter-md-editor` for a custom plugin. Paid accounts only, since Standard Notes doesn't let free accounts install custom plugins; free accounts keep plain text. The text stays plain markdown, so the note is still readable in other editors. Unset: Markdown on paid, plain text on free. The browser setup sets it to `frontmatter-md-editor` on a paid account when the app's config has no editor of its own, and leaves it unset on a free plan. |
| `SN_DELETE_CONFIRM` | `auto` | How deletes and trashing are confirmed. `auto`: the app's confirmation prompt, or the AI asks you in chat in apps without one (such as Lumo). `prompt`: only the app's prompt; apps without one can't delete. `off`: no confirmation. The older `SN_DELETE_ELICITATION=true` means `prompt`. |
| `SN_ALLOW_EXPORT` | `false` | `true` registers `vault_export` (writes decrypted plaintext to disk) |
| `SN_EXPORT_DIR` | unset | Confine exports to this directory |
| `SN_SERVER_URL` | `https://api.standardnotes.com` | Sync server (self-hosted: see [self-hosted.md](./self-hosted.md)) |
| `SN_CERT_FINGERPRINT` | unset | SHA-256 TLS certificate pin for self-hosted servers |
| `SN_CACHE_TTL_MS` | `30000` | Read-cache freshness window (`0` = sync before every read) |
| `SN_TIMEZONE` | your computer's timezone | Timezone for date filters, journal and periodic tools, and template dates (an IANA name such as `Europe/London`) |
| `KEYCHAIN_SERVICE` | `standardnotes-mcp` | Keychain service name (multiple accounts) |
| `SN_CLAUDE_CONFIG` | unset | **Setup/install only:** the Claude Desktop config file to write, same as `--config <path>`. For an install the tool can't find on its own |
