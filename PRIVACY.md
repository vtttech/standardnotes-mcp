# Privacy Policy

This policy covers the `standardnotes-mcp` server and its Claude plugin package.

## Data collection

`standardnotes-mcp` runs entirely on your computer. It does not collect personal data for VTT Tech, does not include telemetry or analytics, and does not send your notes, email, credentials, or usage data to VTT Tech.

Configuration you provide (such as `SN_EMAIL`, `SN_CLIENT_NAME`, and optional tag scopes) is stored by the AI client in its own settings. The Claude plugin's configuration is stored in Claude's plugin settings.

## Use and storage

The server uses your Standard Notes email and a session stored in your operating system's keychain (Windows Credential Manager, macOS Keychain, or Linux Secret Service) to authenticate to your Standard Notes server, sync your encrypted vault, and decrypt notes in memory to answer tool calls from your AI client. The login password is used only during sign-in key derivation and is not stored. The session and encryption key live in the OS keychain. Decrypted notes are held in memory while the server runs and are not written to disk by the server; `vault_export` is disabled unless you explicitly enable it with `SN_ALLOW_EXPORT`.

## Third-party sharing

The server connects to your Standard Notes sync server, `https://api.standardnotes.com` by default or a self-hosted server you configure, and exchanges end-to-end encrypted data with it; that server sees ciphertext only. Content your AI client reads from the vault is sent to that AI provider as part of your conversation and is governed by that provider's privacy policy.

When installed through the Claude plugin, `npx` downloads the open-source `standardnotes-mcp` package and its dependencies from the public npm registry (`registry.npmjs.org`). Each other distribution channel (for example npm itself) has its own policies.

VTT Tech does not sell or share your data with third parties.

## Data retention

The keychain session remains until you run `standardnotes-mcp-logout <email>` or remove the entry from your OS keychain. Decrypted notes remain only in the server process's memory while it runs. Node and npm may retain downloaded packages in local caches until you clear them. Your AI client may retain conversations, logs, and plugin settings under its own policies.

## Contact

For questions about this policy, open an issue at <https://github.com/vtttech/standardnotes-mcp/issues>. Report security issues privately through GitHub Security Advisories as described in [SECURITY.md](./SECURITY.md).
