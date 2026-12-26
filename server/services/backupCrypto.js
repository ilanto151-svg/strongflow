// Encrypts and decrypts StrongFlow backup files with the owner's password.
// File layout: "SFBK1" | salt (16) | iv (12) | auth tag (16) | AES-256-GCM(gzip(JSON))
// The key comes from the password with scrypt, so the password itself is never stored.
const crypto = require('crypto');
const zlib = require('zlib');

const MAGIC = Buffer.from('SFBK1');
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function deriveKey(password, salt) {
  return crypto.scryptSync(String(password), salt, 32, SCRYPT);
}

function encryptBackup(obj, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(password, salt);
  const plain = zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'));
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

function decryptBackup(buf, password) {
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a StrongFlow backup file');
  let o = MAGIC.length;
  const salt = buf.subarray(o, o += 16);
  const iv = buf.subarray(o, o += 12);
  const tag = buf.subarray(o, o += 16);
  const body = buf.subarray(o);
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, salt), iv);
  decipher.setAuthTag(tag);
  let plain;
  try {
    plain = Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new Error('Wrong password, or the file is damaged');
  }
  return JSON.parse(zlib.gunzipSync(plain).toString('utf8'));
}

module.exports = { encryptBackup, decryptBackup };
