# Search and links

## Search

*Every plan.* `notes_search` ranks results by relevance - notes where your words appear in the title or more often come first - and tolerates small typos ("resturant" finds "restaurant", "meeting notse" finds "Meeting Notes"). Hits found only approximately are marked `fuzzy`. Use `sort: "updated"` for newest first or `fuzzy: false` for exact words only; `mode: "regex"` is still available.

When you already know the title, ask for it exactly: `exactTitle: true` keeps only notes whose title *is* the query (case and extra spaces ignored), so `"Journal 2026-12-09"` returns that one note instead of every note that mentions those words. `titleOnly: true` matches titles alone, ignoring bodies. Ranking also puts an exact title above any note that merely repeats the words.

Each hit comes with **one** snippet by default (raise `maxMatchesPerHit` for more), taken from the note body: the title is already a field of the hit, so it isn't echoed again, and YAML frontmatter isn't searched at all - `org:`, `type:` or `ai:` lines never match a query or fill a snippet. Use `notes_query` with `frontmatter.<key>` when you actually want to filter on metadata.

**Previews.** A list row or search hit carries a one-line body `preview` - frontmatter skipped, whitespace collapsed - and, when the note has a frontmatter block, its keys as short fields: `{"status": "active", "focus": "deep work", "type": "daily", "client": "wsd", "date": "2026-12-10", "jira": "SMARTMEET, PINE369 +8"}`.

- **`status`, `focus`, `type`, `client`, `date` come first** and are never dropped for budget, so a long `jira` or `series` value can't hide the keys the status and focus systems run on.
- **Long lists read as their first two entries plus a count** (`SMARTMEET, PINE369 +8`); long scalar values are cut at 60 characters and end in `...`.
- **Keys that don't fit are counted** in `frontmatterMore` (say, `"frontmatterMore": 2`), so nothing disappears silently - read them with `notes_frontmatter`. At most 10 keys / about 160 characters are shown per note.
- A note with **no** frontmatter block has no `frontmatter` field - the quickest way to spot notes that still need one. A block with nothing displayable comes back as `{}`.
- `noteType` is left out when it is `unknown`, which only means the note opens in a custom editor (frontmatter-md-editor and friends); `notes_get` reports that `editor`.

`ai:` keys are operator rules, not note metadata, so they stay out of the fields **and are not counted in `frontmatterMore`** (`ai: ok` is the default and shows nothing); instead a note whose `ai:` (or matching `ai-<client>:` key) makes it read-only for this client carries `readOnly: true`, so you see it in the list instead of finding out by being refused when you edit. A `no-access` note never appears at all.

**Bulk scans.** Pass `preview: false` to `notes_list`, `notes_search` or `notes_query` to leave the preview out of every row - the biggest saving when you're scanning 150 notes. Exact frontmatter values are always available from `notes_frontmatter`.

Ranking uses only the notes the AI may see, so scores never reveal anything about hidden notes. Nothing is indexed to disk.

`notes_query` filters structurally, including on frontmatter properties: `{"keypath": "frontmatter.status", "operator": "=", "value": "active"}`, or `includes` for list fields like `frontmatter.tags`.

## Links and backlinks

*Every plan.* Write `[[Note Title]]` in any plain-text or markdown note (also `[[Note Title|alias]]` and `[[Note Title#Heading]]`). `notes_links` shows a note's outgoing links, its backlinks, links that point nowhere, and titles shared by several notes; `operation=add` links it to another note for you. Matching is by title, case-insensitive, and ignores links inside code.

Native Standard Notes links (made in the app, or Super note `@` mentions) are included too. On paid plans `operation=add` also creates a native link so it shows in the app's linked items.

A note the AI isn't allowed to see never appears as a backlink, and a link to it looks exactly like a link to a note that doesn't exist.
