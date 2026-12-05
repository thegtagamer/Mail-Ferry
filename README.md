# MailFerry

**v1.0.0** · Carry Outlook mail safely into Gmail.

[![License: MIT](https://img.shields.io/badge/License-MIT-3ecf8e.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1c2430.svg)](#downloads)
[![Open Source](https://img.shields.io/badge/open%20source-contributions%20welcome-2a8fd6.svg)](./CONTRIBUTING.md)

MailFerry is a desktop app that migrates Outlook archives — **`.olm` (macOS)** and **`.pst` (Windows)** — into your personal Gmail with a guided wizard.

Built by **[Abhishek Dey](https://github.com/thegtagamer)** · [abhishek.dhnbd@gmail.com](mailto:abhishek.dhnbd@gmail.com)

## Demo

Walkthrough of MailFerry — connect Gmail, open an Outlook archive, and migrate.

https://github.com/thegtagamer/Mail-Ferry/raw/master/docs/demo/mail-ferry.mp4

([Download demo](./docs/demo/mail-ferry.mp4) · [docs/demo/mail-ferry.mp4](./docs/demo/mail-ferry.mp4))

---

## The story (short)

I earned an M.S. in Computer Science & Machine Learning at **George Mason University**. As a Mason alum, I ran into the same change many alumni are seeing: the university is retiring full Microsoft 365 / Outlook mailboxes and offering an **alumni forwarding address** (`@gmualumni.org`) instead.

Forwarding is not a backup. After the institutional account is deactivated, you lose sign-in to the old mailbox — research threads, OpenReview / IEEE signups, community lists, years of mail — unless you exported first. I had too much mail to move by hand, and no clean path into Gmail.

**MailFerry was born out of that crisis:** export coaching for Outlook on Mac and Windows, guided Gmail connection, and a wizard that actually migrates the archive into labels you can browse forever.

It is **open source** so others in the same bind can use it, request features, and contribute. Full narrative: [docs/STORY.md](./docs/STORY.md).

> Clarification: Mason student/alumni mail runs on **Microsoft 365 (Outlook)**, not Google Workspace. The alumni forwarder only relays *new* messages to a personal inbox; it does not preserve the old mailbox.

---

## Downloads

**[v1.0.0 release](https://github.com/thegtagamer/Mail-Ferry/releases/tag/v1.0.0)** — grab an installer and go:

| Platform | Download |
|----------|----------|
| **macOS** (Apple Silicon) | [MailFerry-1.0.0.dmg](https://github.com/thegtagamer/Mail-Ferry/releases/download/v1.0.0/MailFerry-1.0.0.dmg) |
| **Windows** (x64) | [MailFerry-Setup-1.0.0.exe](https://github.com/thegtagamer/Mail-Ferry/releases/download/v1.0.0/MailFerry-Setup-1.0.0.exe) |

Unsigned first launch: on macOS you may need **System Settings → Privacy & Security → Open Anyway**. On Windows, SmartScreen may ask you to confirm.

Build locally anytime with `npm run dist:mac` / `npm run dist:win` → `release/`.

---

## Features

- **Wizard:** Connect → Open archive → Choose → Migrate  
- **OLM + PST** support with in-app export guides  
- **Gmail OAuth** + setup coach (Desktop client, test-user recovery)  
- **Parallel import**, **resume / checkpoints**, retry failed messages  
- **Destination labels:** keep Outlook folders or one Gmail folder  
- **Review mode** to preview mail before migrating  
- **First Mate** — optional Bring-Your-Own-Model assistant  

Details: [docs/FEATURES.md](./docs/FEATURES.md) · Walkthrough: [docs/USER_GUIDE.md](./docs/USER_GUIDE.md)

---

## Quick start (users)

1. Export Outlook → `.olm` (Mac) or `.pst` (Windows) — guides are inside the app  
2. Open MailFerry (DMG / EXE or `npm start`)  
3. **Connect with Google**  
4. Choose your archive → pick scope & destination → **Start migration**  
5. In Gmail, open labels such as `MailFerry/…` or the single folder you named  

Your archive stays on this computer. Mail goes straight into *your* Gmail.

---

## Run from source

```bash
git clone https://github.com/thegtagamer/Mail-Ferry.git
cd mailferry
npm install
npm start
```

Node.js **18+** required.

### Build installers

```bash
npm install
npm run dist:mac    # → release/*.dmg
npm run dist:win    # → release/*Setup*.exe  (from Windows, or CI)
npm run dist        # both targets when the host supports them
```

---

## For publishers (Google OAuth)

Ship a Desktop OAuth client so end users mostly click **Connect**:

1. Enable **Gmail API**  
2. OAuth consent screen (External) + test users while Testing  
3. Desktop client → `oauth-config.json` (see `oauth-config.example.json`)  
4. Google verification before a wide public launch (`gmail.insert` is restricted)  

### First Mate (BYOM)

Settings → enable First Mate → OpenAI / Gemini / Anthropic / OpenAI-compatible (Ollama, Groq, …) → Test → open **First Mate**.

Env fallbacks: `OPENAI_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_API_KEY`.

---

## Feedback, bugs & feature requests

Anyone can weigh in — no coding required:

| | |
|--|--|
| **Bug report** | [Open a bug issue](https://github.com/thegtagamer/Mail-Ferry/issues/new?template=bug_report.yml) |
| **Feature request** | [Suggest a feature](https://github.com/thegtagamer/Mail-Ferry/issues/new?template=feature_request.yml) |
| **Comment / suggestion** | [Leave feedback](https://github.com/thegtagamer/Mail-Ferry/issues/new?template=feedback.yml) |
| **All issues** | [github.com/thegtagamer/Mail-Ferry/issues](https://github.com/thegtagamer/Mail-Ferry/issues) |
| **Email** | [abhishek.dhnbd@gmail.com](mailto:abhishek.dhnbd@gmail.com) |

Details: [docs/FEEDBACK.md](./docs/FEEDBACK.md) · Contribute code: [CONTRIBUTING.md](./CONTRIBUTING.md)

## Open source

MailFerry is **MIT**-licensed. Feature requests, bug reports, comments, and PRs are all welcome.

If this saved your archive, star the repo and share it with classmates facing the same deadline.

---

## Project layout

```
electron/          # main process
  archive/         # unified .olm / .pst open
  olm/  pst/       # parsers
  gmail/           # OAuth, setup coach, migrate
  llm/             # First Mate (BYOM)
renderer/          # wizard UI
docs/              # story, features, user guide
release/           # DMG / EXE output (gitignored)
```

---

## License

[MIT](./LICENSE) © Abhishek Dey
