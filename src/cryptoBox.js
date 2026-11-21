import crypto from 'node:crypto';

// Envelope encryption, trust Mode A (managed MVP): each user gets a random
// data-encryption key (DEK). The DEK is wrapped with a master key from the
// environment and only the wrapped form is stored. Swap the master key
// source for a cloud KMS before any public launch (see README roadmap).

function masterKeyBytes(masterKey) {
  if (!masterKey) return null;
  if (/^[0-9a-fA-F]{64}$/.test(masterKey)) return Buffer.from(masterKey, 'hex');
  // Accept any strong random string (e.g. Render generateValue) by hashing.
  return crypto.createHash('sha256').update(String(masterKey)).digest();
}

export class CryptoBox {
  constructor(masterKey) {
    this.key = masterKeyBytes(masterKey);
    this.ephemeral = !this.key;
    if (this.ephemeral) {
      this.key = crypto.randomBytes(32);
    }
  }

  generateDek() {
    return crypto.randomBytes(32);
  }

  wrapDek(dek) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), wrapped]).toString('base64');
  }

  unwrapDek(wrappedB64) {
    const raw = Buffer.from(wrappedB64, 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  encrypt(dek, plaintext) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
    const body = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
    return 'v1:' + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }

  decrypt(dek, stored) {
    if (typeof stored !== 'string' || !stored.startsWith('v1:')) return stored;
    const raw = Buffer.from(stored.slice(3), 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
}

export function hmacSign(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}
