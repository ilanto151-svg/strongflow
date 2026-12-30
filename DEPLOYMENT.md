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
- `GET /api/summary/week?key=<SUMMARY_KEY>&days=7`: last 7 days (Israel time) per active patient: planned days, workouts, missed planned days, days with high pain / fatigue / effort or low wellbeing. No notes text, phone or diagnosis. Only SELECT queries; nothing about patients goes to the log.
- `SUMMARY_KEY` (Railway variable, 32+ characters, separate for test and production). Not set = the route answers 404.
- A key works once per server start and only in the first 60 minutes after it. Claude sets a fresh random key (the server restarts, about a minute), asks once, then sets another random key without a restart.
- Limited to 5 calls per 10 minutes.

## Usage records (patients)
- The patient app records how it is used (`client/src/utils/usage.js`) and sends it to `POST /api/usage` (patient sign-in only). Table `usage_events`: patient id, time, a fixed action name (list in `server/routes/usage.js`), an optional fixed detail word and, for leaving the screen, seconds on screen. No free text and nothing the patient typed; unknown actions or words are dropped. Nothing about the records goes to the log.
- Records wait on the phone (also offline) and go in batches of up to 50. The weekly summary adds per patient: opens, active days, minutes on screen, time of day, tabs, timer, Finish workout opened vs sent, ticks, home-screen icon and notifications.

## Local development
```
npm run install:all
cd server && npm run dev      # http://localhost:4000
cd client && npm run dev      # http://localhost:5173
```

## Automated checks
- Every pull request runs **Checks** on GitHub: the server tests (login, a patient can't open another patient, reports, copying exercises) against an empty test database, and a build of the app screens. Merge only when it is green.
- To run the server tests yourself: `cd server && DATABASE_URL=postgres://…/strongflow_test npm test` (the database name must contain "test"; the tests empty it first).
