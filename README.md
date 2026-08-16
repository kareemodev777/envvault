# EnvVault

EnvVault is a small local-first vault for development and production environment variables.

It is designed for solo developers who want one place to keep:
- API keys
- access keys
- database credentials
- production secrets
- project-specific `.env` sets

## Why this stack

- No framework install required for the MVP
- Runs on plain Node.js 22+
- Uses SQLite from `node:sqlite`
- Uses AES-256-GCM for secret encryption
- Has a browser UI and a small CLI for agents

## What it does

- Create projects like `brix-crm`, `madarx-os`, or `client-site`
- Keep secrets grouped by environment: `dev`, `staging`, `prod`
- Import and export `.env` text
- Reveal or copy secrets on demand
- Create scoped agent tokens for Claude Code, Codex, and scripts

## Quick start

```bash
node server.mjs
```

Open the app at the printed local URL.

## CLI

```bash
node bin/envvault.mjs get OPENAI_API_KEY --project madarx-os --environment dev
node bin/envvault.mjs export --project madarx-os --environment prod
node bin/envvault.mjs run --project madarx-os --environment dev -- claude code
```

Set a token once:

```bash
node bin/envvault.mjs token set <token>
```

The token is stored in your local config directory.

## Security notes

- This is local-first by default.
- Secrets are encrypted at rest with a master password.
- Unlocking happens on the machine where the vault runs.
- If you share the vault, use a private network or a tunnel.

## Open source note

This repo is intentionally small so developers can fork it, audit it, and wire it into their own tooling.
