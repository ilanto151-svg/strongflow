// StrongFlow helper: a Google Apps Script that runs in your own Google account.
// Paste it into a new project at script.google.com, then Deploy > New deployment >
// Web app, Execute as: Me, Who has access: Anyone. Put the web app URL in the
// Railway variable GOOGLE_SCRIPT_URL.
// It does only two things:
//  - saves backup files (already locked with your BACKUP_PASSWORD) in the Drive
//    folder "StrongFlow backups" and moves copies older than 14 days to the trash
//  - emails a StrongFlow password-reset link to you (your own Gmail), nobody else
// It never lists or sends your files to anyone.

var FOLDER_NAME = 'StrongFlow backups';
var KEEP_DAYS = 14;
var MAX_BYTES = 40 * 1024 * 1024;

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.type === 'reset') return sendReset(body);
    if (body.type === 'backup') return saveBackup(body);
    return reply({ ok: false, error: 'unknown type' });
  } catch (err) {
    return reply({ ok: false, error: 'failed' });
  }
}

function sendReset(body) {
  var link = String(body.link || '');
  if (!/^https:\/\/[a-z0-9.-]+\/\?reset=[a-f0-9]{64}$/i.test(link)) return reply({ ok: false, error: 'bad link' });
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'StrongFlow: password reset',
    'You asked to reset your StrongFlow therapist password.\n\n' +
    'Open this link to choose a new password (valid for 1 hour):\n' + link + '\n\n' +
    'If you did not ask for this, ignore this email.');
  return reply({ ok: true });
}

function saveBackup(body) {
  var name = String(body.name || '');
  if (!/^[a-z0-9-]+-backup-\d{4}-\d{2}-\d{2}\.enc$/i.test(name)) return reply({ ok: false, error: 'bad name' });
  var bytes = Utilities.base64Decode(String(body.data || ''));
  if (bytes.length < 100 || bytes.length > MAX_BYTES) return reply({ ok: false, error: 'bad size' });
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) !== 'SFBK1') return reply({ ok: false, error: 'not a backup' });

  var folder = getFolder();
  var same = folder.getFilesByName(name);
  while (same.hasNext()) same.next().setTrashed(true);
  folder.createFile(Utilities.newBlob(bytes, 'application/octet-stream', name));

  var cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000);
  var removed = 0;
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (/\.enc$/.test(f.getName()) && f.getDateCreated() < cutoff) { f.setTrashed(true); removed++; }
  }
  return reply({ ok: true, removed: removed });
}

function getFolder() {
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
