#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

const baseUrl = process.env.ENVVAULT_URL || 'http://127.0.0.1:4848';
const configDir = join(homedir(), '.config', 'envvault');
const tokenFile = join(configDir, 'token');

function usage() {
  console.log(`EnvVault CLI

Usage:
  envvault token set <token>
  envvault get <NAME> --project <project> [--environment dev]
  envvault export --project <project> [--environment dev]
  envvault run --project <project> [--environment dev] -- <command...>
`);
}

function parseArgs(argv) {
  const options = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      options._.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const key = arg.slice(2).replaceAll('-', '_');
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        options[key] = true;
      } else {
        options[key] = next;
        i += 1;
      }
    } else {
      options._.push(arg);
    }
  }
  return options;
}

function tokenFromEnv() {
  return process.env.ENVVAULT_TOKEN || process.env.ENVVAULT_AGENT_TOKEN || null;
}

function tokenFromDisk() {
  try {
    return readFileSync(tokenFile, 'utf8').trim();
  } catch {
    return null;
  }
}

function getToken() {
  return tokenFromEnv() || tokenFromDisk();
}

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(getToken() ? { authorization: `Bearer ${getToken()}` } : {}),
      'content-type': options.body ? 'application/json' : undefined,
    },
  });
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    throw new Error(body?.error || body || `HTTP ${response.status}`);
  }
  return body;
}

function findFlag(args, name, fallback = null) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  return args[index + 1] || fallback;
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (!command) return usage();

  if (command === 'token' && argv[1] === 'set') {
    const token = argv[2];
    if (!token) throw new Error('Missing token value.');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(tokenFile, `${token}\n`, 'utf8');
    console.log(`Saved token to ${tokenFile}`);
    return;
  }

  if (command === 'get') {
    const options = parseArgs(argv.slice(1));
    const name = argv[1];
    const project = options.project;
    const environment = options.environment || 'dev';
    if (!name || !project) throw new Error('Usage: envvault get <NAME> --project <project> [--environment dev]');
    const payload = await request(`/api/agent/secrets?project=${encodeURIComponent(project)}&environment=${encodeURIComponent(environment)}&names=${encodeURIComponent(name)}`);
    const value = payload.secrets?.[name];
    if (value == null) throw new Error(`Secret not found: ${name}`);
    console.log(value);
    return;
  }

  if (command === 'export') {
    const project = findFlag(argv, '--project');
    const environment = findFlag(argv, '--environment', 'dev');
    if (!project) throw new Error('Usage: envvault export --project <project> [--environment dev]');
    const response = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(project)}/export?environment=${encodeURIComponent(environment)}`, {
      headers: getToken() ? { authorization: `Bearer ${getToken()}` } : {},
    });
    const text = await response.text();
    if (!response.ok) throw new Error(text || `HTTP ${response.status}`);
    process.stdout.write(text);
    if (text && !text.endsWith('\n')) process.stdout.write('\n');
    return;
  }

  if (command === 'run') {
    const project = findFlag(argv, '--project');
    const environment = findFlag(argv, '--environment', 'dev');
    const separator = argv.indexOf('--');
    const child = separator >= 0 ? argv.slice(separator + 1) : [];
    if (!project || child.length === 0) {
      throw new Error('Usage: envvault run --project <project> [--environment dev] -- <command...>');
    }
    const payload = await request(`/api/agent/secrets?project=${encodeURIComponent(project)}&environment=${encodeURIComponent(environment)}`);
    const env = { ...process.env, ...payload.secrets };
    const { spawn } = await import('node:child_process');
    const proc = spawn(child[0], child.slice(1), { stdio: 'inherit', env, shell: false });
    proc.on('exit', code => process.exit(code ?? 0));
    return;
  }

  usage();
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
