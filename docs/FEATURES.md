# MailFerry features (v1.0)

## Migration wizard

A four-step flow designed for non-developers:

1. **Connect** — sign in to personal Gmail; in-app Google setup coach when OAuth isn’t configured yet  
2. **Open archive** — choose an Outlook **`.olm`** (Mac) or **`.pst`** (Windows) file  
3. **Choose** — migrate everything or selected folders; keep Outlook folder names as Gmail labels, or drop everything into one label  
4. **Migrate** — live progress, saved checkpoints, resume if interrupted  

While a migration runs, other wizard pages stay locked so you don’t accidentally change scope mid-flight.

## Outlook export coaching

Built-in guides for:

- **macOS** — **Help → Revert to Legacy Outlook**, then Export → Outlook for Mac Data File (`.olm`)  
- **Windows** — turn off **New Outlook** (classic), then Import/Export → Outlook Data File (`.pst`)  

## Gmail connection

- One-click **Connect with Google** when the publisher OAuth client is present  
- In-app **setup window** that walks through enabling the Gmail API and creating a Desktop OAuth client  
- Recovery help for common Testing-mode issues (e.g. add yourself as a Test user)  
- Sign-out / reconnect without leaving the app  

## Reliable import

- **Parallel uploads** to Gmail with adaptive concurrency  
- **Resume / checkpoint** — progress is saved on disk; unfinished jobs can continue after a quit or crash  
- **Skip / retry** — already-imported messages can be skipped; failed IDs can be retried  
- Destination options:
  - Preserve Outlook folders as labels like `MailFerry/Inbox`
  - Single destination label (e.g. `MailFerry Import`)

## Review mode

Optional advanced view to browse folders and preview messages (HTML/text) before or after deciding what to migrate.

## First Mate (BYOM)

Optional **Bring Your Own Model** assistant:

- OpenAI, Gemini, Anthropic, or any **OpenAI-compatible** endpoint (Ollama, Groq, LM Studio, …)  
- Keys stored only in local app userData  
- Grounded in live app state (auth, archive, migration) for setup and troubleshooting help  
- Also powers optional AI rewrites in the Google setup coach  

## Privacy posture

- Your Outlook archive **stays on your computer**  
- Mail is inserted into **your** Gmail via Google’s APIs — not uploaded to a MailFerry server  
- LLM keys (if used) never leave your machine except to the provider you configure  

## Feedback & community

- In-app **Feedback** link → GitHub issue chooser (bug / feature / comment)
- Issue templates for structured reports
- Email the author for private context
- See [FEEDBACK.md](./FEEDBACK.md) and [CONTRIBUTING.md](../CONTRIBUTING.md)

## Platforms

| Artifact | Platform |
|----------|----------|
| `MailFerry-1.0.0.dmg` | macOS |
| `MailFerry-Setup-1.0.0.exe` | Windows (NSIS installer) |
| Source (`npm start`) | macOS / Windows / Linux (dev) |
