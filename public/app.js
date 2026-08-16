const state = {
  bootstrap: null,
  projects: [],
  selectedProjectId: null,
  selectedEnvironment: 'dev',
  secrets: [],
  message: '',
  tokenMessage: '',
  agentToken: '',
};

const envOptions = ['dev', 'staging', 'prod'];

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const isText = response.headers.get('content-type')?.includes('text/plain');
  const body = isText ? await response.text() : await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = body?.error || body || 'Request failed';
    throw new Error(error);
  }
  return body;
}

function selectedProject() {
  return state.projects.find(project => project.id === state.selectedProjectId) || state.projects[0] || null;
}

function persistSelection() {
  if (state.selectedProjectId) {
    localStorage.setItem('envvault:selectedProjectId', String(state.selectedProjectId));
  }
  localStorage.setItem('envvault:selectedEnvironment', state.selectedEnvironment);
}

function loadSelection() {
  const selectedProjectId = Number(localStorage.getItem('envvault:selectedProjectId') || '0');
  const environment = localStorage.getItem('envvault:selectedEnvironment');
  if (selectedProjectId) state.selectedProjectId = selectedProjectId;
  if (environment) state.selectedEnvironment = environment;
}

async function bootstrap() {
  const data = await api('/api/bootstrap');
  state.bootstrap = data;
  state.projects = data.projects || [];
  if (!state.selectedProjectId && state.projects.length) {
    state.selectedProjectId = state.projects[0].id;
  }
  if (!state.projects.some(project => project.id === state.selectedProjectId)) {
    state.selectedProjectId = state.projects[0]?.id || null;
  }
  loadSelection();
  if (!state.selectedProjectId && state.projects.length) {
    state.selectedProjectId = state.projects[0].id;
  }
  persistSelection();
  render();
  if (data.configured && data.unlocked && state.selectedProjectId) {
    await loadSecrets();
  }
}

async function loadSecrets() {
  const project = selectedProject();
  if (!project) {
    state.secrets = [];
    render();
    return;
  }
  const payload = await api(`/api/projects/${encodeURIComponent(project.id)}/secrets?environment=${encodeURIComponent(state.selectedEnvironment)}`);
  state.secrets = payload.secrets || [];
  render();
}

function setMessage(text) {
  state.message = text;
  render();
}

function renderSetup() {
  return `
    <section class="auth-panel">
      <div>
        <p class="eyebrow">First launch</p>
        <h1>Set up your vault</h1>
        <p class="muted">Create one master password. It unlocks the local vault and encrypts every secret at rest.</p>
      </div>
      <form id="setup-form" class="stack">
        <label>
          Master password
          <input name="password" type="password" placeholder="Choose a strong password" autocomplete="new-password" required />
        </label>
        <button type="submit">Create vault</button>
      </form>
    </section>
  `;
}

function renderUnlock() {
  return `
    <section class="auth-panel">
      <div>
        <p class="eyebrow">Vault locked</p>
        <h1>Unlock EnvVault</h1>
        <p class="muted">Enter the master password to load your projects and secrets.</p>
      </div>
      <form id="unlock-form" class="stack">
        <label>
          Master password
          <input name="password" type="password" placeholder="Unlock vault" autocomplete="current-password" required />
        </label>
        <button type="submit">Unlock</button>
      </form>
    </section>
  `;
}

function renderApp() {
  const project = selectedProject();
  const projectsMarkup = state.projects.length
    ? state.projects.map(item => `
      <button class="project-item ${item.id === state.selectedProjectId ? 'active' : ''}" data-project-id="${item.id}">
        <span>${escapeHtml(item.name)}</span>
        <small>${escapeHtml(item.slug)}</small>
      </button>
    `).join('')
    : '<p class="muted">No projects yet. Add one below.</p>';

  const envMarkup = envOptions.map(env => `
    <button class="env-pill ${env === state.selectedEnvironment ? 'active' : ''}" data-env="${env}">${env}</button>
  `).join('');

  const secretRows = state.secrets.length
    ? state.secrets.map(secret => `
      <article class="secret-card">
        <div class="secret-main">
          <div>
            <h3>${escapeHtml(secret.name)}</h3>
            <p class="muted">${escapeHtml(secret.note || `${secret.environment} • updated ${secret.updated_at}`)}</p>
          </div>
          <div class="secret-actions">
            <button class="ghost" data-copy-secret="${secret.id}" data-value="${escapeHtml(secret.value)}">Copy</button>
            <button class="ghost" data-reveal-secret="${secret.id}">Reveal</button>
            <button class="ghost danger" data-delete-secret="${secret.id}">Delete</button>
          </div>
        </div>
        <code data-secret-value="${secret.id}">${maskValue(secret.value)}</code>
      </article>
    `).join('')
    : '<div class="empty-state">No secrets for this environment yet.</div>';

  return `
    <div class="layout">
      <aside class="sidebar">
        <div>
          <p class="eyebrow">EnvVault</p>
          <h2>Projects</h2>
        </div>
        <form id="project-form" class="stack compact">
          <label>
            New project
            <input name="name" placeholder="madarx-os" required />
          </label>
          <button type="submit">Add project</button>
        </form>
        <div class="project-list">${projectsMarkup}</div>
        <section class="token-card">
          <div>
            <h3>Agent token</h3>
            <p class="muted">Create a token for Claude Code, Codex, or your scripts.</p>
          </div>
          <form id="token-form" class="stack compact">
            <label>
              Token label
              <input name="tokenName" value="local-agent" />
            </label>
            <button type="submit">Create token</button>
          </form>
          ${state.agentToken ? `<code class="token-output">${escapeHtml(state.agentToken)}</code>` : ''}
          <p class="muted tiny">Use it with: <code>node bin/envvault.mjs token set ...</code></p>
        </section>
      </aside>

      <main class="content">
        <header class="hero">
          <div>
            <p class="eyebrow">Local encrypted vault</p>
            <h1>${project ? escapeHtml(project.name) : 'No project selected'}</h1>
            <p class="muted">Store secrets once, then fetch them by project and environment when tools need them.</p>
          </div>
          <div class="hero-actions">
            <button id="lock-btn" class="ghost">Lock vault</button>
          </div>
        </header>

        <section class="toolbar">
          <div class="env-group">${envMarkup}</div>
          <div class="toolbar-actions">
            <button id="export-btn" class="ghost">Export .env</button>
          </div>
        </section>

        <section class="panel">
          <h2>Add secret</h2>
          <form id="secret-form" class="grid-form">
            <label>
              Name
              <input name="name" placeholder="OPENAI_API_KEY" required />
            </label>
            <label>
              Value
              <input name="value" placeholder="sk-..." required />
            </label>
            <label>
              Note
              <input name="note" placeholder="Optional note" />
            </label>
            <button type="submit">Save secret</button>
          </form>
        </section>

        <section class="panel">
          <div class="section-title">
            <h2>Secrets</h2>
            <p class="muted">${state.selectedEnvironment} • ${state.secrets.length} item(s)</p>
          </div>
          <div class="secret-list">${secretRows}</div>
        </section>
      </main>
    </div>
  `;
}

function maskValue(value) {
  if (!value) return '••••';
  if (value.length <= 6) return '••••';
  return `${value.slice(0, 2)}••••${value.slice(-2)}`;
}

function render() {
  const app = document.getElementById('app');
  if (!state.bootstrap) {
    app.innerHTML = '<main class="loading">Loading…</main>';
    return;
  }
  if (!state.bootstrap.configured) {
    app.innerHTML = renderSetup();
    bindAuthForms();
    return;
  }
  if (!state.bootstrap.unlocked) {
    app.innerHTML = renderUnlock();
    bindAuthForms();
    return;
  }
  app.innerHTML = `
    ${state.message ? `<div class="flash">${escapeHtml(state.message)}</div>` : ''}
    ${renderApp()}
  `;
  bindApp();
}

function bindAuthForms() {
  const setupForm = document.getElementById('setup-form');
  if (setupForm) {
    setupForm.addEventListener('submit', async event => {
      event.preventDefault();
      const password = new FormData(setupForm).get('password');
      try {
        await api('/api/setup', { method: 'POST', body: JSON.stringify({ password }) });
        state.bootstrap.unlocked = true;
        await bootstrap();
      } catch (error) {
        alert(error.message);
      }
    });
  }

  const unlockForm = document.getElementById('unlock-form');
  if (unlockForm) {
    unlockForm.addEventListener('submit', async event => {
      event.preventDefault();
      const password = new FormData(unlockForm).get('password');
      try {
        await api('/api/unlock', { method: 'POST', body: JSON.stringify({ password }) });
        await bootstrap();
      } catch (error) {
        alert(error.message);
      }
    });
  }
}

function bindApp() {
  document.querySelectorAll('[data-project-id]').forEach(button => {
    button.addEventListener('click', async () => {
      state.selectedProjectId = Number(button.dataset.projectId);
      persistSelection();
      await loadSecrets();
    });
  });

  document.querySelectorAll('[data-env]').forEach(button => {
    button.addEventListener('click', async () => {
      state.selectedEnvironment = button.dataset.env;
      persistSelection();
      await loadSecrets();
    });
  });

  const projectForm = document.getElementById('project-form');
  projectForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const name = new FormData(projectForm).get('name');
    try {
      await api('/api/projects', { method: 'POST', body: JSON.stringify({ name }) });
      projectForm.reset();
      await bootstrap();
      setMessage(`Added project ${name}`);
    } catch (error) {
      alert(error.message);
    }
  });

  const secretForm = document.getElementById('secret-form');
  secretForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const project = selectedProject();
    if (!project) return alert('Create a project first.');
    const data = Object.fromEntries(new FormData(secretForm).entries());
    try {
      await api(`/api/projects/${encodeURIComponent(project.id)}/secrets`, {
        method: 'POST',
        body: JSON.stringify({
          ...data,
          environment: state.selectedEnvironment,
        }),
      });
      secretForm.reset();
      await loadSecrets();
      setMessage(`Saved ${data.name}`);
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById('lock-btn')?.addEventListener('click', async () => {
    await api('/api/lock', { method: 'POST', body: '{}' });
    state.bootstrap.unlocked = false;
    state.secrets = [];
    render();
  });

  document.getElementById('export-btn')?.addEventListener('click', async () => {
    const project = selectedProject();
    if (!project) return alert('Pick a project first.');
    const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/export?environment=${encodeURIComponent(state.selectedEnvironment)}`);
    if (!response.ok) return alert('Export failed.');
    const text = await response.text();
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${project.slug}.${state.selectedEnvironment}.env`;
    link.click();
    URL.revokeObjectURL(url);
  });

  const tokenForm = document.getElementById('token-form');
  tokenForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const name = new FormData(tokenForm).get('tokenName');
    try {
      const result = await api('/api/agent/tokens', { method: 'POST', body: JSON.stringify({ name, projectId: selectedProject()?.id || null }) });
      state.agentToken = result.token;
      setMessage('Agent token created. Copy it once and save it in your CLI config.');
    } catch (error) {
      alert(error.message);
    }
  });

  document.querySelectorAll('[data-copy-secret]').forEach(button => {
    button.addEventListener('click', async () => {
      const value = button.dataset.value || '';
      await navigator.clipboard.writeText(value);
      setMessage('Copied secret to clipboard.');
    });
  });

  document.querySelectorAll('[data-reveal-secret]').forEach(button => {
    button.addEventListener('click', async () => {
      const result = await api(`/api/secrets/${button.dataset.revealSecret}/reveal`, { method: 'POST', body: '{}' });
      const node = document.querySelector(`[data-secret-value="${result.secret.id}"]`);
      if (node) node.textContent = result.secret.value;
      setMessage(`Revealed ${result.secret.name}.`);
    });
  });

  document.querySelectorAll('[data-delete-secret]').forEach(button => {
    button.addEventListener('click', async () => {
      if (!confirm('Delete this secret?')) return;
      await api(`/api/secrets/${button.dataset.deleteSecret}`, { method: 'DELETE' });
      await loadSecrets();
      setMessage('Secret deleted.');
    });
  });
}

bootstrap().catch(error => {
  document.getElementById('app').innerHTML = `<pre class="error">${escapeHtml(error.message)}</pre>`;
});
