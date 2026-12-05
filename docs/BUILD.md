# Building MailFerry installers (v1.0)

## Prerequisites

- Node.js 18+
- `npm install` at the repo root

## macOS → DMG

```bash
npm run dist:mac
```

Output: `release/MailFerry-1.0.0.dmg`

## Windows → EXE (NSIS)

On a Windows machine (or CI with Windows runners):

```bash
npm run dist:win
```

Output: `release/MailFerry-Setup-1.0.0.exe`

> Cross-building Windows installers from macOS often needs Wine and can fail. Prefer a Windows host or GitHub Actions `windows-latest` for the `.exe`.

## Both (when the host supports them)

```bash
npm run dist
```

## Notes

- Unsigned builds: Gatekeeper / SmartScreen may warn on first open — expected until you code-sign.
- Do not bundle real `oauth-config.json` secrets into public releases unless you intend that OAuth client for all users.
- Version is read from `package.json` (`1.0.0`).
