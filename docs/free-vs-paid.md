# Free vs paid in detail

Standard Notes reserves some features for its paid plans. This server reads your plan from the account roles Standard Notes reports (there is no setting to override it), and when a request needs a paid feature it either falls back cleanly or refuses with reason `paid_feature` and a free alternative. Reading anything already in your account always works.

| Standard Notes feature | Free | Paid | What this server does on a free account |
|---|---|---|---|
| Plain-text notes | Yes | Yes | Full support, including frontmatter rules. New notes default to plain text. |
| Markdown and other editors | No | Yes | Saved as plain text, with a notice. The text is unchanged, so markdown syntax still reads fine. Existing notes keep their type. |
| Super notes (rich text) | No (read-only in the app) | Yes | Readable. Creating them or editing their content is refused. |
| Tags | Yes | Yes | Full support |
| Nested tags | No | Yes | Existing ones work. Creating or moving a tag under another is refused; top-level tags are fine. |
| Note-to-note links | No | Yes | `[[Wikilinks]]` in note text work on every plan. Native links made in the app are read; new ones are created only on paid plans. |
| Smart Views | Not supported | Not supported | Saved searches aren't read or run on any plan; `notes_query` builds the same filter on demand. |
| Note history | Recent revisions only | Longer, by plan | Only revisions your plan may view are listed or opened - the same window the app shows. |
| Daily Notebook view | No | Yes | Daily, weekly and monthly notes are ordinary notes and work on every plan; the app's Daily Notebook view itself stays a paid feature. |
| Files / attachments | No (SN's server refuses them) | Yes | Not supported yet on any plan |

Check what was detected with the `server_status` tool or the `sn://status` resource (`plan.standardNotes` and `plan.degradedFeatures`). Self-hosted servers: see [self-hosted.md](./self-hosted.md#paid-features-on-a-self-hosted-server).
