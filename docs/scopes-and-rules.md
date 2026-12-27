# Scopes and AI rules

## Limiting an AI to tags (scopes)

*Every plan.* Scopes are tag-based. Set in the client's config, enforced in the server process:

| Variable | Effect |
|---|---|
| `SN_READ_TAGS=work` | **Allowlist.** The client sees only notes under the `work` tag *and its child tags*. Everything else behaves as if it doesn't exist. Creates must file under an in-scope tag; retags must keep one; tag changes only work inside the subtree; the scope root itself can't be changed by the client. |
| `SN_DENY_TAGS=journal,private` | **Blocklist.** Everything is visible *except* these tag subtrees. Deny wins over allow. |
| `SN_READ_ONLY=true` | Write tools are not registered at all - the AI only sees read tools. |

- "Out of scope" looks exactly like "doesn't exist" - in lists, search, stats, links, templates and every other tool. The one opt-in exception is [shared templates](./templates-and-daily.md#templates-with-tag-scopes).
- Combine freely: `SN_READ_TAGS` for the working set, `SN_DENY_TAGS` for carve-outs, `SN_READ_ONLY` for read-only clients.
- Entries match tag names (case-insensitive) or uuids. **An entry that matches no tag is skipped**: a misspelled `SN_READ_TAGS` leaves the AI seeing nothing, and a misspelled `SN_DENY_TAGS` hides nothing. `server_status` lists which entries matched, with a warning for any that didn't, and the AI is told about it at startup.
- Nested tags are a paid Standard Notes feature (the app calls them folders). On a free plan, use top-level tags; a note can carry several tags, so tagging it with one in-scope tag is enough to make it visible.

## Per-note rules (frontmatter)

*Every plan; plain-text and markdown notes.* A note can declare how AIs may treat it with a YAML block at the top of its text:

```yaml
---
ai: read-only        # every AI: readable, never editable
ai-claude: no-access # Claude specifically: invisible
ai-kimi: ok          # Kimi specifically: full access (per-client beats global)
---
```

| Key | Meaning |
|---|---|
| `ai: ok` (or absent) | Full access |
| `ai: read-only` | Readable; every AI write is refused (`governance_read_only`) |
| `ai: no-access` | Hidden everywhere; reads and writes fail as "not found" |
| `ai-<name>: <policy>` | Per-client override, matched case-insensitively against `SN_CLIENT_NAME` |

**Protected notes** (protected in the Standard Notes app, needing a password or biometrics to open) are always invisible to the AI, like `ai: no-access`, even with `SN_GOVERNANCE=off`. Nothing about them is exposed: no title, body, dates, tags, counts, search results or links. Every read and write answers "not found", exactly as for a note that doesn't exist. This also covers Super notes, which can't carry frontmatter.

- **Write order matters**: to protect a note with `ai: no-access` + `ai-<name>: ok`, write the allow key FIRST, then the deny.
- **Fail-safe pattern for sensitive notes**: `ai: no-access` + `ai-<name>: ok`. A name mismatch then keeps the note hidden instead of exposing it.
- **Super notes can't carry frontmatter** - protect them with tag scopes.
- Manage keys with the `notes_frontmatter` tool or by hand in the app. An AI can't remove governance keys from a note it isn't allowed to edit.
- `SN_GOVERNANCE=off` disables enforcement entirely (not recommended).

### Frontmatter MD Editor plugin

Standard Notes' own editors show frontmatter as raw text at the top of the note. [Frontmatter MD Editor](https://github.com/vtttech/standardnotes-frontmatter-md-editor) is a companion editor plugin. It shows markdown notes rendered, and folds the frontmatter into a one-line bar with the note's AI permissions as coloured badges. It reads frontmatter by the same rules as this server. Custom plugins are for paid Standard Notes accounts only, and the plugin is not required for the AI permissions to work - the server enforces frontmatter rules whether or not it is installed; on a free account frontmatter works the same, it just shows as text at the top of the note.

Install it in Standard Notes under **Preferences > Plugins > Install Custom Plugin** with:

```
https://vtttech.com/plugins/frontmatter-md-editor.json
```

That address serves the plugin's manifest. It is not the plugin's GitHub Pages address: Standard Notes downloads a custom plugin's manifest with credentials, and a browser refuses a credentialed response from GitHub Pages (which answers `Access-Control-Allow-Origin: *`); installing straight from Pages ends in "Error downloading package details. Please check the extension link and try again.". The plugin's own files still come from GitHub Pages - the editor loads in an iframe, which this does not affect.

This server keeps a note in that editor when the AI edits it. To have new notes open in it too, set `SN_NEW_NOTE_EDITOR=frontmatter-md-editor`, or let the AI name one per note with `editor` on `notes_create` - one call, so the note never exists briefly in another editor. To move existing notes, ask the AI to switch them: it sets `editor` with `notes_update`, up to 50 notes at a time, and the text is not changed. The browser setup sets `SN_NEW_NOTE_EDITOR=frontmatter-md-editor` for you on a paid account when the app's config has no editor of its own (an existing `SN_NEW_NOTE_EDITOR` is kept), and leaves it unset on a free plan. If the plugin is not installed yet, those notes open in Standard Notes' Plain editor until it is - the text is intact and they switch to the plugin once it is installed.
