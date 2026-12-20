# The security model

What each layer stops:

1. **The AI model** - fully bound. Refused content never enters its context; no prompt, injection, or persuasion changes what the server serves.
2. **The client app** - mostly bound. Scopes and identity come from config *you* wrote. Check the `server_status` tool (or `sn://status` resource) for the active identity and policy.
3. **Code running as your OS user**: not bound. Any program running as you, including an AI agent with shell access, can still read your keychain or this server's memory and decrypt the vault without going through the MCP. This is a known limitation of keychain-based local tools. For a hard boundary, run AI agents that execute commands under a separate OS user, or point them at a test Standard Notes account.

**Things to know:**

- **Client identity is not verified.** Per-client rules (`ai-claude: ...`) trust `SN_CLIENT_NAME` from the client's config. Anything that can edit that config file can claim another client's name. If `SN_CLIENT_NAME` is unset, the client names itself in the MCP handshake, which any app can fake. Always set it, and treat AI client config files as sensitive.
- **Deletes can be permanent.** An AI with write tools can permanently delete notes, and Standard Notes cannot recover them. For clients that don't need to delete, use `SN_READ_ONLY=true` or a narrow scope. Every delete, including moving a note to the trash, asks you first: in the AI app's confirmation prompt if it has one, otherwise the AI has to ask you in chat and can only delete after you say yes (`SN_DELETE_CONFIRM`).
- **Decrypted notes live in memory.** While running, the server holds decrypted notes in RAM, which the OS can write to swap or hibernation files. Full-disk encryption (BitLocker, FileVault, LUKS) covers this.
- **Self-hosted servers need HTTPS.** The server does not refuse `http://` URLs. Use `https://` for anything other than `localhost`; see [self-hosted.md](./self-hosted.md).

**What the AI provider sees.** End-to-end encryption ends at this server, by design: it decrypts notes locally so the AI can read them. Whatever the AI reads is sent to that AI's provider - Lumo keeps chats under Proton's zero-access encryption; other providers keep them under their own policies. Tag scopes and `ai: no-access` decide what the AI ever sees.

Enforcement bounds what a tool call can **do** - it can't stop an agent from following bad instructions hidden in text it **reads** (prompt injection). Keep untrusted reading and sensitive sending (web, email, file tools) out of the same session.

Reporting a vulnerability: [SECURITY.md](../SECURITY.md).
