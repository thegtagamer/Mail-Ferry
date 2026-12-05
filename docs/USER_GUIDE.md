# MailFerry user guide (v1.0)

## Before you start

1. **Act before the mailbox dies** — once an institutional Microsoft 365 / Outlook account is deactivated, historical mail is usually gone. Alumni forwarding (`@gmualumni.org` at Mason, or similar elsewhere) only forwards *new* mail to a personal address; it does not restore the old inbox.
2. Install **Outlook** (Mac or Windows) long enough to export, if you still have access.
3. Have a **personal Gmail** account ready as the destination.

## Demo

Watch the [demo walkthrough](./demo/mail-ferry.mp4) for a quick tour of Connect → archive → migrate.

## Install

### Prebuilt (recommended)

From the [v1.0.0 release](https://github.com/thegtagamer/Mail-Ferry/releases/tag/v1.0.0):

- **macOS:** [MailFerry-1.0.0.dmg](https://github.com/thegtagamer/Mail-Ferry/releases/download/v1.0.0/MailFerry-1.0.0.dmg) — open, drag to Applications, launch  
- **Windows:** [MailFerry-Setup-1.0.0.exe](https://github.com/thegtagamer/Mail-Ferry/releases/download/v1.0.0/MailFerry-Setup-1.0.0.exe) — run the installer  

> First launch on macOS may require **System Settings → Privacy & Security** → Open Anyway if the build is unsigned.

### From source

```bash
git clone https://github.com/thegtagamer/Mail-Ferry.git
cd mailferry
npm install
npm start
```

## Step-by-step migration

### 1. Export from Outlook

**Important:** full `.olm` / `.pst` export needs the older desktop Outlook experience. The “new” Outlook apps often cannot export a complete mailbox archive.

**Mac (`.olm`) — switch to Legacy Outlook first**

1. Open the Outlook desktop app  
2. **Help → Revert to Legacy Outlook** (required)  
3. If prompted to try the new Outlook, choose **Not Now**  
4. **File → Export** (or **Tools → Export**)  
5. Choose the mail (and items) you want  
6. Select **Outlook for Mac Data File (.olm)**  
7. Save somewhere easy to find (Desktop / Downloads)  

**Windows (`.pst`) — switch to classic Outlook first**

1. Open the Outlook desktop app  
2. Turn **off** the **New Outlook** toggle (top-right) → **Switch back to classic Outlook** (required)  
3. **File → Open & Export → Import/Export**  
4. **Export to a file** → **Outlook Data File (.pst)**  
5. Select your mailbox / folders (include subfolders)  
6. Finish and save the `.pst`  

Optional but recommended on classic Windows Outlook: **File → Account Settings → Account Name and Sync Settings** → set **Download email for the past** to **All**, so older mail is on the machine before export.

Large mailboxes take time — leave Outlook open until export finishes.

### 2. Connect Gmail

1. Open MailFerry  
2. On step **Connect**, click **Connect with Google**  
3. If the app asks you to create Google credentials, follow the in-app coach (Gmail API + Desktop OAuth client). Add yourself as a **Test user** while the Google Cloud project is in Testing  
4. Sign in with the Gmail that should *receive* your archive  

### 3. Open your archive

Choose the `.olm` or `.pst` file you exported. MailFerry reads it locally and shows a short summary.

### 4. Choose what and where

- **What:** everything, or specific folders  
- **Where:**
  - Keep Outlook folder names → labels under `MailFerry/…`
  - One Gmail folder/label → name it (e.g. `Mason Archive`)

Optional: **Review mail** to preview messages before migrating.

### 5. Migrate

Start migration and watch progress. You can quit and **Resume** later if needed. When finished, open Gmail and look under the labels you chose.

## First Mate

1. Open **Settings**  
2. Enable **First Mate**, pick a provider, paste an API key, choose a model  
3. **Test connection**, then open **First Mate** from the top bar  

Use it for export questions, Google connection issues, and migration troubleshooting. Your key stays on this computer.

## Troubleshooting

| Symptom | What to try |
|---------|-------------|
| `access_denied` / Google blocked sign-in | Add your Gmail as a Cloud Console **Test user**, then retry |
| Can’t find archive to resume | Re-open the same `.olm` / `.pst` path, then Resume |
| Migration feels stuck | Check the progress detail line; large attachments and rate limits slow inserts — progress is checkpointed |
| First Mate offline | Settings → enable + valid key/model → Test |

## Privacy

Archives never leave your machine for a MailFerry backend. Gmail inserts go to Google’s API for *your* account. See [FEATURES.md](./FEATURES.md) for details.
