# StrongFlow – how it runs

## Where it lives
- **App (screens):** `client/` (React + Vite), hosted on Vercel. Every push to `main` deploys.
- **Server and data:** `server/` (Express + Postgres), hosted on Railway (project "resilient-success"). Every push to `main` deploys.
- **Test copy:** Railway project "strongflow-test", its own database. Point it at a branch to try a change before merging.

## Server settings (Railway variables, names only)
| Variable | What it is for |
| --- | --- |
| `DATABASE_URL` | Postgres (set by Railway) |
| `JWT_SECRET` | Signs sign-in tokens |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Phone notifications |
| `APP_URL` | Address where the app is opened (password reset link) |
| `GOOGLE_SCRIPT_URL` | The owner's Google Apps Script (`server/backup/google-apps-script.gs`): nightly backup to Drive and the password reset email |
| `BACKUP_PASSWORD` | Locks the backup files. Only the owner keeps it; without it a backup can't be opened |
| `BACKUP_LABEL` | Optional start of backup file names |
| `CLINIC_TIMEZONE` | Optional; reminders use Israel time by default |
| `EMAIL_HOST`, `EMAIL_USER`, `EMAIL_PASS` … | Optional email account instead of the Google script |

The app on Vercel needs `VITE_API_URL` (the Railway server address).

## Backup and restore
- Every night after 03:00 Israel time the server saves one locked file with all tables to the Drive folder "StrongFlow backups"; copies older than 14 days go to the Drive trash. Logs show `[backup] saved …`.
- Check a file: `BACKUP_PASSWORD=… node server/scripts/restore-backup.js --check <file.enc>`
- Restore into a new, empty database: `BACKUP_PASSWORD=… DATABASE_URL=… node server/scripts/restore-backup.js <file.enc>` (it refuses a database that already has data).

## Weekly summary (read only)
- `GET` or `POST /api/summary/log?days=7&run=<id>` writes a summary of the last 7 days (Israel time) to the server log as `[summary] {...}` lines: who trained, missed planned days, pain / fatigue / wellbeing, session effort against target. No notes text, phone or diagnosis.
- The answer itself holds no patient data, only `{ ok, run }`. The summary is read from the Railway logs (kept 7 days, only the account owner can open them).
- It only reads the database. Limited to 6 calls per 10 minutes.

## Local development
```
npm run install:all
cd server && npm run dev      # http://localhost:4000
cd client && npm run dev      # http://localhost:5173
```
