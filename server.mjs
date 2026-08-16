import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAgentToken,
  createProject,
  createVaultMeta,
  findAgentTokenByHash,
  findProjectById,
  findProjectBySlug,
  getSecretById,
  getVaultMeta,
  listProjects,
  listSecrets,
  touchAgentToken,
  upsertSecret,
} from './lib/db.mjs';
import {
  createVaultSecret,
  decryptValue,
  encryptValue,
  generateToken,
  hashToken,
  verifyPassword,
} from './lib/crypto.mjs';

const rootDir = join(fileURLToPath(new URL('.', import.meta.url)));
const publicDir = join(rootDir, 'public');
const state = {
  vaultKey: null,
  sessionId: null,
  agentTokens: new Map(),
};

function slugify(value) {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'project';
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': contentType });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => {
        const index = part.indexOf('=');
        if (index === -1) return [part, ''];
        return [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      }),
  );
}

function readToken(req) {
  const authorization = req.headers.authorization || '';
  if (authorization.startsWith('Bearer ')) return authorization.slice(7).trim();
  const cookieToken = parseCookies(req.headers.cookie || '').envvault_agent;
  return cookieToken || null;
}

function currentSession(req) {
  const sessionId = parseCookies(req.headers.cookie || '').envvault_session;
  return sessionId && sessionId === state.sessionId ? state.vaultKey : null;
}

function requireUnlocked(req) {
  const key = currentSession(req);
  return state.vaultKey || key || null;
}

function requireAgentAccess(req) {
  const token = readToken(req);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const known = state.agentTokens.get(tokenHash) || findAgentTokenByHash(tokenHash);
  if (!known) return null;
  state.agentTokens.set(tokenHash, known);
  touchAgentToken(known.id);
  return known;
}

function bootstrap() {
  const meta = getVaultMeta();
  return {
    configured: Boolean(meta),
    unlocked: Boolean(state.vaultKey),
    projects: listProjects(),
  };
}

function listProjectSecrets(projectId, environment, key) {
  return listSecrets(projectId, environment).map(secret => ({
    id: secret.id,
    project_id: secret.project_id,
    environment: secret.environment,
    name: secret.name,
    note: secret.note,
    updated_at: secret.updated_at,
    created_at: secret.created_at,
    value: decryptValue(key, secret),
  }));
}

function renderShell() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>EnvVault</title>
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/app.js"></script>
  </body>
</html>`;
}

function serveStatic(req, res, pathname) {
  const fileMap = {
    '/app.js': join(publicDir, 'app.js'),
    '/styles.css': join(publicDir, 'styles.css'),
  };
  const filePath = fileMap[pathname];
  if (!filePath || !existsSync(filePath)) return false;
  const ext = extname(filePath);
  const contentType = ext === '.js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8';
  sendText(res, 200, readFileSync(filePath, 'utf8'), contentType);
  return true;
}

function setSessionCookie(res, sessionId) {
  res.setHeader('set-cookie', `envvault_session=${encodeURIComponent(sessionId)}; HttpOnly; Path=/; SameSite=Lax`);
}

function clearSessionCookie(res) {
  res.setHeader('set-cookie', 'envvault_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
}

function getEnvironment(req, body = {}) {
  const url = new URL(req.url, 'http://localhost');
  return body.environment || url.searchParams.get('environment') || 'dev';
}

function getProjectId(req, body = {}) {
  const url = new URL(req.url, 'http://localhost');
  return body.projectId || body.project_id || url.searchParams.get('projectId') || url.searchParams.get('project_id') || null;
}

function getProjectByAnyIdOrSlug(value) {
  if (!value) return null;
  return findProjectById(Number(value)) || findProjectBySlug(value);
}

async function handleApi(req, res, pathname) {
  try {
    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      return sendJson(res, 200, bootstrap());
    }

    if (req.method === 'POST' && pathname === '/api/setup') {
      if (getVaultMeta()) {
        return sendJson(res, 409, { error: 'Vault already configured.' });
      }
      const body = await readBody(req);
      const password = String(body.password || '').trim();
      if (!password) return sendJson(res, 400, { error: 'Password is required.' });
      const { salt, verifier } = createVaultSecret(password);
      createVaultMeta(salt, verifier);
      const key = verifyPassword(password, salt, verifier);
      state.vaultKey = key;
      state.sessionId = generateToken('sess');
      setSessionCookie(res, state.sessionId);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/unlock') {
      const meta = getVaultMeta();
      if (!meta) return sendJson(res, 400, { error: 'Vault has not been set up yet.' });
      const body = await readBody(req);
      const password = String(body.password || '').trim();
      const key = verifyPassword(password, meta.salt, meta.verifier);
      if (!key) return sendJson(res, 401, { error: 'Wrong password.' });
      state.vaultKey = key;
      state.sessionId = generateToken('sess');
      setSessionCookie(res, state.sessionId);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/lock') {
      state.vaultKey = null;
      state.sessionId = null;
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true });
    }

    const unlockedKey = requireUnlocked(req);

    if (req.method === 'GET' && pathname === '/api/projects') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      return sendJson(res, 200, { projects: listProjects() });
    }

    if (req.method === 'POST' && pathname === '/api/projects') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Project name is required.' });
      const slug = slugify(body.slug || name);
      const project = createProject(name, slug);
      return sendJson(res, 201, { project });
    }

    const projectSecretsMatch = pathname.match(/^\/api\/projects\/(.+?)\/secrets$/);
    if (projectSecretsMatch && req.method === 'GET') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      const project = getProjectByAnyIdOrSlug(projectSecretsMatch[1]);
      if (!project) return sendJson(res, 404, { error: 'Project not found.' });
      const environment = getEnvironment(req);
      return sendJson(res, 200, { secrets: listProjectSecrets(project.id, environment, unlockedKey) });
    }

    if (projectSecretsMatch && req.method === 'POST') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      const project = getProjectByAnyIdOrSlug(projectSecretsMatch[1]);
      if (!project) return sendJson(res, 404, { error: 'Project not found.' });
      const body = await readBody(req);
      const environment = String(body.environment || 'dev').trim() || 'dev';
      const name = String(body.name || '').trim();
      const value = String(body.value || '');
      const note = String(body.note || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Secret name is required.' });
      const encrypted = encryptValue(unlockedKey, value);
      const secret = upsertSecret({
        projectId: project.id,
        environment,
        name,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        tag: encrypted.tag,
        note,
      });
      return sendJson(res, 201, { secret });
    }

    const exportMatch = pathname.match(/^\/api\/projects\/(.+?)\/export$/);
    if (exportMatch && req.method === 'GET') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      const project = getProjectByAnyIdOrSlug(exportMatch[1]);
      if (!project) return sendJson(res, 404, { error: 'Project not found.' });
      const environment = getEnvironment(req);
      const payload = listProjectSecrets(project.id, environment, unlockedKey)
        .map(secret => `${secret.name}=${secret.value}`)
        .join('\n');
      return sendText(res, 200, payload || '');
    }

    const revealMatch = pathname.match(/^\/api\/secrets\/(\d+)\/reveal$/);
    if (revealMatch && req.method === 'POST') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      const secret = getSecretById(Number(revealMatch[1]));
      if (!secret) return sendJson(res, 404, { error: 'Secret not found.' });
      return sendJson(res, 200, {
        secret: {
          id: secret.id,
          name: secret.name,
          value: decryptValue(unlockedKey, secret),
        },
      });
    }

    const deleteMatch = pathname.match(/^\/api\/secrets\/(\d+)$/);
    if (deleteMatch && req.method === 'DELETE') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      const secret = getSecretById(Number(deleteMatch[1]));
      if (!secret) return sendJson(res, 404, { error: 'Secret not found.' });
      await req.resume();
      const { db } = await import('./lib/db.mjs');
      db.prepare('DELETE FROM secrets WHERE id = ?').run(Number(deleteMatch[1]));
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/agent/tokens') {
      if (!unlockedKey) return sendJson(res, 401, { error: 'Vault is locked.' });
      const body = await readBody(req);
      const name = String(body.name || 'Agent token').trim();
      const projectId = body.projectId ? Number(body.projectId) : null;
      const token = generateToken('agent');
      const record = createAgentToken({ name, tokenHash: hashToken(token), projectId });
      state.agentTokens.set(record.token_hash, record);
      return sendJson(res, 201, { token, tokenId: record.id });
    }

    if (req.method === 'GET' && pathname === '/api/agent/secrets') {
      const access = requireAgentAccess(req);
      if (!access) return sendJson(res, 401, { error: 'Missing or invalid agent token.' });
      if (!unlockedKey) return sendJson(res, 423, { error: 'Vault is locked.' });
      const url = new URL(req.url, 'http://localhost');
      const projectRef = url.searchParams.get('project') || url.searchParams.get('projectId');
      const project = getProjectByAnyIdOrSlug(projectRef || access.project_id || '');
      if (!project) return sendJson(res, 404, { error: 'Project not found.' });
      const environment = url.searchParams.get('environment') || 'dev';
      const names = (url.searchParams.get('names') || '')
        .split(',')
        .map(v => v.trim())
        .filter(Boolean);
      const rows = listProjectSecrets(project.id, environment, unlockedKey);
      const filtered = names.length ? rows.filter(secret => names.includes(secret.name)) : rows;
      return sendJson(res, 200, {
        project: { id: project.id, name: project.name, slug: project.slug },
        environment,
        secrets: Object.fromEntries(filtered.map(secret => [secret.name, secret.value])),
      });
    }

    return sendJson(res, 404, { error: 'Not found.' });
  } catch (error) {
    console.error(error);
    return sendJson(res, 500, { error: error.message || 'Internal server error.' });
  }
}

const port = Number(process.env.ENVVAULT_PORT || process.env.PORT || 4848);
const host = process.env.ENVVAULT_HOST || '127.0.0.1';
const meta = getVaultMeta();
if (meta && process.env.ENVVAULT_PASSPHRASE) {
  const key = verifyPassword(process.env.ENVVAULT_PASSPHRASE, meta.salt, meta.verifier);
  if (key) {
    state.vaultKey = key;
    state.sessionId = generateToken('sess');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(renderShell());
  }
  if (serveStatic(req, res, url.pathname)) return;
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url.pathname);
  return sendJson(res, 404, { error: 'Not found.' });
});

server.listen(port, host, () => {
  console.log(`EnvVault running at http://${host}:${port}`);
});
