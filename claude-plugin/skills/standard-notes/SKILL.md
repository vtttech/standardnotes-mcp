---
name: standard-notes
description: Work with the user's Standard Notes vault through the Standard Notes MCP server. Use when the user asks to search, read, create, edit, tag, link, or check the status of their Standard Notes notes.
---

The Standard Notes MCP server connects to the user's end-to-end encrypted vault. Its tools are scoped by the server, so follow these practices:

1. Start with `server_status` in a new conversation or after a configuration change. It reports the connected account, active client identity, tag scope, and whether each configured tag matched. If the server is not connected, tell the user the plugin needs Node.js 20+, a one-time `standardnotes-mcp-login` sign-in, and a restart of Claude Code or Cowork; never ask for their Standard Notes password or 2FA code in chat.
2. Notes are addressed by UUID, not title. Find the note first with `notes_search` or `notes_list`, then pass the UUID to `notes_get`, `notes_update`, `notes_append`, `notes_replace_in`, `notes_frontmatter`, or another note tool. Never guess a UUID.
3. A "not found" answer can mean the note does not exist, is outside the tag scope, or carries `ai: no-access` for this client. Do not probe or retry to work around it; tell the user it is unavailable to this client.
4. Respect per-note rules. `ai: read-only` notes are readable but every write is refused, and `ai: no-access` notes are hidden. Do not try to remove or edit governance keys on a note you are not allowed to edit.
5. Prefer targeted edits. Read the note with `notes_get`, then use `notes_append` or `notes_replace_in` for small changes; use `notes_update` only when replacing the whole note or its metadata is intended.
6. Before creating a note, check the target tag and any relevant template. Use `notes_create` with the tag and the `editor` field when the user has a preferred editor.
7. Deletes and trashing require confirmation. Call the delete tool as needed and follow its confirmation flow; never bypass or fake a confirmation token.
8. When the user asks about links, use `notes_links`; for frontmatter-based queries use `notes_query`; for templates use `templates_list` and `notes_create_from_template`.

Available documentation: https://github.com/vtttech/standardnotes-mcp
