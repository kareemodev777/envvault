import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BYTES = 32;

function deriveKey(password, saltHex) {
  return scryptSync(password, Buffer.from(saltHex, 'hex'), KEY_BYTES);
}

function createVerifier(key) {
  return createHash('sha256').update(key).digest('hex');
}

function createVaultSecret(password) {
  const salt = randomBytes(SALT_BYTES).toString('hex');
  const key = deriveKey(password, salt);
  return {
    salt,
    verifier: createVerifier(key),
  };
}

function verifyPassword(password, saltHex, verifierHex) {
  const key = deriveKey(password, saltHex);
  const verifier = createVerifier(key);
  return timingSafeEqual(Buffer.from(verifier, 'hex'), Buffer.from(verifierHex, 'hex')) ? key : null;
}

function encryptValue(key, plaintext) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

function decryptValue(key, payload) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function generateToken(prefix = 'evt') {
  return `${prefix}_${randomBytes(24).toString('base64url')}`;
}

export {
  createVaultSecret,
  decryptValue,
  encryptValue,
  generateToken,
  hashToken,
  verifyPassword,
};
