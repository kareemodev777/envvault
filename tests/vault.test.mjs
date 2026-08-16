import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const tmp = mkdtempSync(join(tmpdir(), 'envvault-test-'));
process.env.ENVVAULT_DATA_DIR = tmp;
process.env.ENVVAULT_DB_PATH = join(tmp, 'vault.sqlite');

const crypto = await import('../lib/crypto.mjs');
const db = await import('../lib/db.mjs');

test('encrypts and decrypts a secret with a derived vault key', () => {
  const { salt, verifier } = crypto.createVaultSecret('correct horse battery staple');
  const key = crypto.verifyPassword('correct horse battery staple', salt, verifier);
  assert.ok(key);
  const payload = crypto.encryptValue(key, 'super-secret-value');
  assert.equal(crypto.decryptValue(key, payload), 'super-secret-value');
});

test('creates projects and stores secrets', () => {
  db.resetAll();
  const { salt, verifier } = crypto.createVaultSecret('password123');
  db.createVaultMeta(salt, verifier);
  const key = crypto.verifyPassword('password123', salt, verifier);
  const project = db.createProject('Example App', 'example-app');
  const encrypted = crypto.encryptValue(key, 'alpha');
  db.upsertSecret({
    projectId: project.id,
    environment: 'dev',
    name: 'API_KEY',
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    tag: encrypted.tag,
    note: 'primary key',
  });
  const secrets = db.listSecrets(project.id, 'dev');
  assert.equal(secrets.length, 1);
  assert.equal(secrets[0].name, 'API_KEY');
  assert.equal(crypto.decryptValue(key, secrets[0]), 'alpha');
});

test('token hashes are deterministic', () => {
  const token = 'evt_test_token';
  assert.equal(crypto.hashToken(token), crypto.hashToken(token));
});

process.on('exit', () => {
  rmSync(tmp, { recursive: true, force: true });
});
