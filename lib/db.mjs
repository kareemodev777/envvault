import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const dataDir = process.env.ENVVAULT_DATA_DIR ?? join(rootDir, 'data');
const dbPath = process.env.ENVVAULT_DB_PATH ?? join(dataDir, 'envvault.sqlite');

mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS vault_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    salt TEXT NOT NULL,
    verifier TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS secrets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    environment TEXT NOT NULL,
    name TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    iv TEXT NOT NULL,
    tag TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(project_id, environment, name)
  );

  CREATE TABLE IF NOT EXISTS agent_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT
  );
`);

function nowIso() {
  return new Date().toISOString();
}

function getVaultMeta() {
  return db.prepare('SELECT * FROM vault_meta WHERE id = 1').get() ?? null;
}

function createVaultMeta(salt, verifier) {
  db.prepare('INSERT INTO vault_meta (id, salt, verifier, created_at) VALUES (1, ?, ?, ?)').run(salt, verifier, nowIso());
}

function listProjects() {
  return db.prepare('SELECT * FROM projects ORDER BY created_at ASC').all();
}

function createProject(name, slug) {
  const stamp = nowIso();
  const info = db.prepare('INSERT INTO projects (name, slug, created_at, updated_at) VALUES (?, ?, ?, ?)').run(name, slug, stamp, stamp);
  return db.prepare('SELECT * FROM projects WHERE id = ?').get(info.lastInsertRowid);
}

function findProjectById(id) {
  return db.prepare('SELECT * FROM projects WHERE id = ?').get(id) ?? null;
}

function findProjectBySlug(slug) {
  return db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) ?? null;
}

function listSecrets(projectId, environment) {
  return db.prepare('SELECT * FROM secrets WHERE project_id = ? AND environment = ? ORDER BY name ASC').all(projectId, environment);
}

function getSecretById(id) {
  return db.prepare('SELECT * FROM secrets WHERE id = ?').get(id) ?? null;
}

function upsertSecret({ projectId, environment, name, ciphertext, iv, tag, note = '' }) {
  const stamp = nowIso();
  const existing = db.prepare('SELECT id FROM secrets WHERE project_id = ? AND environment = ? AND name = ?').get(projectId, environment, name);
  if (existing) {
    db.prepare('UPDATE secrets SET ciphertext = ?, iv = ?, tag = ?, note = ?, updated_at = ? WHERE id = ?').run(ciphertext, iv, tag, note, stamp, existing.id);
    return getSecretById(existing.id);
  }
  const info = db.prepare('INSERT INTO secrets (project_id, environment, name, ciphertext, iv, tag, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(projectId, environment, name, ciphertext, iv, tag, note, stamp, stamp);
  return getSecretById(info.lastInsertRowid);
}

function deleteSecret(id) {
  return db.prepare('DELETE FROM secrets WHERE id = ?').run(id);
}

function createAgentToken({ name, tokenHash, projectId = null }) {
  const info = db.prepare('INSERT INTO agent_tokens (name, token_hash, project_id, created_at) VALUES (?, ?, ?, ?)').run(name, tokenHash, projectId, nowIso());
  return db.prepare('SELECT * FROM agent_tokens WHERE id = ?').get(info.lastInsertRowid);
}

function findAgentTokenByHash(tokenHash) {
  return db.prepare('SELECT * FROM agent_tokens WHERE token_hash = ?').get(tokenHash) ?? null;
}

function touchAgentToken(id) {
  db.prepare('UPDATE agent_tokens SET last_used_at = ? WHERE id = ?').run(nowIso(), id);
}

function resetAll() {
  db.exec('DELETE FROM agent_tokens; DELETE FROM secrets; DELETE FROM projects; DELETE FROM vault_meta;');
}

export {
  createAgentToken,
  createProject,
  createVaultMeta,
  db,
  deleteSecret,
  findAgentTokenByHash,
  findProjectById,
  findProjectBySlug,
  getSecretById,
  getVaultMeta,
  listProjects,
  listSecrets,
  resetAll,
  touchAgentToken,
  upsertSecret,
  dbPath,
};
