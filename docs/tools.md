# Tools

Every tool's name and description is sent to the AI with every message. Each app gets the **core set** of 21 tools by default: everything for finding, reading, writing, linking, tagging and querying notes, templates and tasks. Three less-used groups are off unless you add them: daily/weekly/monthly notes, version history, and forcing a re-sync.

Add them with `SN_TOOLS` in that app's MCP settings, as a comma-separated list of the groups (or single tool names) below, or `SN_TOOLS=all` for everything. Restart the app after changing it. The AI is told which groups are off, so when you ask for something it can't do, it tells you which group to add.

```
SN_TOOLS=history,periodic
```

All tools validate input. Mutating note tools return size deltas so an accidental overwrite is visible without a re-read. **Plan** column: **Free** = works on free accounts; **Limited** = works on free with the restriction noted; **Paid** = needs a paid SN plan.

**Core (always on)**

| Tool | What it does | Plan |
|---|---|---|
| `notes_search` | Relevance-ranked, typo-tolerant full-text search, or regex; filters for tag, note type, date range, trashed; `titleOnly` / `exactTitle` for "I know the title"; snippets and paging; `preview: false` for bulk scans | Free |
| `notes_list` | Browse notes, newest-updated first; filter by tag (`includeDescendants` for child tags). Each note: uuid, title, updatedAt, body preview and its frontmatter as short fields (`readOnly: true` when the note's own rules make it read-only); `preview: false` for bulk scans | Free |
| `notes_get` | Read one note: full content, an outline of its headings, or one heading's section. Spreadsheets come back as rows of cells | Free |
| `notes_create` | Create a note, or up to 50 at once (`notes`). Spreadsheets from `rows`, CSV or a markdown table. `editor` opens it straight in a plugin editor, with no follow-up update | Limited - plain text on free (spreadsheets become a markdown table); Super refused; plugin editors paid |
| `notes_update` | Change text, title, type, or move to a plugin editor (`editor`, paid); file or unfile a note with `addTags` / `removeTags` (or replace them all with `tags` plus `replaceTags=true`); replace a spreadsheet's cells (`rows`); archive, pin, trash or restore. Up to 50 notes at once with `updates` | Limited - Super content read-only on free |
| `notes_append` | Add text to a note or to one heading's section, at the end or start | Free |
| `notes_replace_in` | Find and replace inside one note (literal or regex) | Free |
| `notes_tasks` | Find markdown checkbox tasks across the vault | Free |
| `notes_task_toggle` | Check or uncheck a task | Free |
| `notes_frontmatter` | Get, set or remove frontmatter keys (including `ai:` rules), leaving the rest untouched - one note (`uuid`) or up to 50 at once (`uuids`, same key and value) | Free (plain-text and markdown notes) |
| `notes_delete` | Move to trash, or delete permanently; one note or up to 50 (`uuids`) | Free |
| `notes_query` | Structured filters (and/or/not over title, text, flags, note type, tag count, and `frontmatter.<key>`), in Standard Notes' predicate format; `preview: false` for bulk scans | Free |
| `notes_links` | `operation=list` (default): outgoing links, backlinks, unresolved and ambiguous `[[wikilinks]]`; `operation=add`: link it to another note (`target`), plus a native link on paid plans | Free (native link: Paid) |
| `templates_list` | List the notes tagged Templates | Free |
| `notes_create_from_template` | Create a note from a template, filling placeholders | Limited - Super templates refused on free |
| `tags_list` / `tags_get` | Tag lookup with note counts: `tags_list` returns uuid, title, note count and parent per tag (other tools take tag uuids from here); `tags_get` adds the note uuids for one tag | Free |
| `tags_create` / `tags_update` / `tags_delete` | Create, rename, move or delete tags | Limited - top-level tags on free; nesting is paid |
| `server_status` | Detected plan, limited features, active policy and tool groups, note counts, largest/oldest/newest note, sync health (same as `sn://status`, for clients without resource support) | Free |

**Optional groups (`SN_TOOLS`)**

| Group | Tools | What it adds | Plan |
|---|---|---|---|
| `periodic` | `periodic_get`, `periodic_list`, `periodic_append` | Read, list or extend the daily journal, weekly and monthly notes | Free |
| `history` | `notes_revisions` | `operation=list` / `get` / `restore` past versions kept by Standard Notes | Limited - recent revisions on free; longer history on paid |
| `vault` | `sync` | Force a full re-sync when results look out of date | Free |

`vault_export` (export decrypted notes as markdown files) isn't part of `SN_TOOLS`: it's registered only when `SN_ALLOW_EXPORT=true`.

**Resources & prompts:** `sn://notes/{uuid}`, `sn://tags`, `sn://status` (sync state, active identity and policy, detected plan); prompts `summarize-note`, `weekly-review`, `inbox-triage`.
