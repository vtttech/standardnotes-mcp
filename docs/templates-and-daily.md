# Templates and daily notes

## Templates

*Every plan.* Tag template notes with **Templates** (or choose another tag with `SN_TEMPLATES_TAG`). `notes_create_from_template` copies one into a new note and fills placeholders:

`{{date}}` `{{time}}` `{{datetime}}` `{{title}}` `{{week}}` `{{month}}` `{{year}}`, plus any `{{name}}` you pass in `vars`.

The new note is tagged with the template's own tags that the client can see (never Templates). If there are none and the client is limited to one tag, it gets that tag; if it's limited to several, the AI is asked to pick one. Placeholders without a value are left in place and listed back. Substitution is plain text - templates never run code.

A template that lives in a plugin editor (e.g. `frontmatter-md-editor`) is copied **into that editor**, and the reply echoes `editor`. On a free plan the copy is plain text with the template's text unchanged, and one notice explains why (plugin editors need a paid plan). Markdown and Super templates keep their type; a plain template gets `SN_NEW_NOTE_EDITOR`, exactly like `notes_create`.

### Templates with tag scopes

On a free plan, tags can't be nested, so a Templates tag usually sits outside an AI's tag scope. There are two ways to make templates available:

| | How | Best for |
|---|---|---|
| **Also give each template the AI's tag** (default) | Tag the template with Templates *and* the AI's tag, e.g. Templates + Work. | One scoped AI, or templates only one AI should use. |
| **Shared templates** | Add `SN_SHARED_TEMPLATES=true` to that AI's config. It can use every template in Templates, whatever its tag scope. | Several AIs with different scopes sharing one set of templates. |

Shared templates are deliberately narrow:

- Reachable **only** through `templates_list` and `notes_create_from_template`. They don't appear in search, lists, reads, links or stats.
- **Read-only.** No tool can edit, retag or delete them for that AI.
- Still hidden when the template has an `SN_DENY_TAGS` tag or carries `ai: no-access` (or `ai-<name>: no-access` for that AI).
- The template's other tags are never shown or copied onto the new note, which is tagged inside the AI's own scope.
- Off by default and set per AI, in that AI's config.

**Keep Templates to boilerplate.** With shared templates on, any note tagged Templates can be read by that AI, so don't put private notes there.

## Daily, weekly and monthly notes

*Every plan.* `periodic_append` adds to the current period's note, creating it if needed: `Journal 2026-12-05`, `Week 2026-W49` (ISO weeks, Monday to Sunday) or `Month 2026-12`. `periodic_get` reads the period's note by date - `periodic_get` with no arguments is today's journal, `{"period": "week", "date": "2026-12-05"}` is that week's - and reports `found: false` instead of creating anything when the note doesn't exist yet, so no title pattern is needed. `periodic_list` shows everything created in a day, week or month. Without a period, all three use the daily journal. Set `SN_PERIODIC_TAG` to file new periodic notes under a tag.

**Your own title format.** If your daily notes aren't called `Journal 2026-12-05`, set `SN_PERIODIC_TITLE` to the format you use and the server works out the title itself - no more regex on titles in your prompts:

```
SN_PERIODIC_TITLE=Today - {weekdayShort} {monthShort} {day}
```

That resolves to `Today - Thu Dec 10`, and the same format is used to find the note *and* to create it, so the two can never disagree. Placeholders: `{date}` `{year}` `{month}` `{monthShort}` `{monthLong}` `{day}` `{weekdayShort}` `{weekdayLong}` `{label}` `{isoWeek}` `{week}` (English names; see the [configuration table](./configuration.md)). Weekly and monthly notes keep their `Week ...` / `Month ...` titles, so a day-style format can't clash with them. An unknown placeholder is logged and the default format kept.
