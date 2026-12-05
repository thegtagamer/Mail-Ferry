# Contributing to MailFerry

MailFerry is open source and born from a real need — university alumni losing mailbox access. Contributions of all kinds are welcome.

## Ways to help

You do **not** need to write code to contribute. Use the issue forms:

- **[Bug report](https://github.com/thegtagamer/Mail-Ferry/issues/new?template=bug_report.yml)** — include OS, archive type (`.olm` / `.pst`), version from the app footer, and steps to reproduce
- **[Feature request](https://github.com/thegtagamer/Mail-Ferry/issues/new?template=feature_request.yml)** — describe the problem and what would help
- **[Feedback / comment](https://github.com/thegtagamer/Mail-Ferry/issues/new?template=feedback.yml)** — suggestions, docs notes, questions, general comments
- **Pull requests** — fixes, docs, UX polish, new archive formats, better First Mate tools
- **Guides** — improve export steps for Outlook versions you use
- **Email** — [abhishek.dhnbd@gmail.com](mailto:abhishek.dhnbd@gmail.com) for private context (no secrets or mailbox dumps)

See also [docs/FEEDBACK.md](./docs/FEEDBACK.md).

## Development setup

```bash
git clone https://github.com/thegtagamer/Mail-Ferry.git
cd mailferry
npm install
npm start
```

Node.js 18+ required. Copy `oauth-config.example.json` → `oauth-config.json` with a Google Desktop OAuth client for Gmail insert (local testing).

## Project layout

| Path | Role |
|------|------|
| `electron/` | Main process: parsers, Gmail OAuth/migrate, First Mate |
| `renderer/` | Wizard UI |
| `docs/` | User-facing documentation |

## Pull request tips

1. Keep changes focused — one concern per PR when possible
2. Match existing style (plain JS, ESM in `electron/`, CJS preloads)
3. Do **not** commit secrets (`oauth-config.json`, tokens, API keys, `llm-config.json`)
4. Update docs if you change user-visible behavior
5. Test with a small `.olm` or `.pst` before opening a large PR

## Code of conduct

Be respectful. This tool helps people under time pressure (account shutdown deadlines). Assume good intent and keep discussion constructive.

## License

By contributing, you agree your work is licensed under the MIT License (see `LICENSE`).
