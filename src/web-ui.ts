/**
 * Renders the self-contained single-page task submission web UI served on GET /.
 */
export function renderMobileUiHtml(): string {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Zenith Görev Kuyruğu</title>
  <style>
    :root {
      --bg: #f4f6f9;
      --card: #ffffff;
      --text: #111827;
      --muted: #6b7280;
      --border: #d1d5db;
      --accent: #2563eb;
      --accent-hover: #1d4ed8;
      --ok-bg: #ecfdf5;
      --ok-border: #6ee7b7;
      --ok-text: #065f46;
      --err-bg: #fef2f2;
      --err-border: #fca5a5;
      --err-text: #991b1b;
      --chip-bg: #eef2ff;
      --chip-text: #1e40af;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b1120;
        --card: #111827;
        --text: #f3f4f6;
        --muted: #9ca3af;
        --border: #374151;
        --accent: #3b82f6;
        --accent-hover: #2563eb;
        --ok-bg: #052e16;
        --ok-border: #166534;
        --ok-text: #86efac;
        --err-bg: #450a0a;
        --err-border: #991b1b;
        --err-text: #fca5a5;
        --chip-bg: #1e293b;
        --chip-text: #93c5fd;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      padding-bottom: max(24px, env(safe-area-inset-bottom));
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.45;
    }
    .container { max-width: 560px; margin: 0 auto; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.05);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
    }
    h1 { font-size: 1.2rem; margin: 0; }
    .pill {
      font-size: 0.78rem;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--border);
      color: var(--muted);
      white-space: nowrap;
    }
    .pill.ok { background: var(--ok-bg); border-color: var(--ok-border); color: var(--ok-text); }
    .pill.warn { background: var(--err-bg); border-color: var(--err-border); color: var(--err-text); }
    .field { margin-bottom: 14px; }
    label { display: block; font-size: 0.9rem; font-weight: 600; margin-bottom: 6px; }
    input, textarea, select, button { font: inherit; font-size: 16px; }
    input, textarea, select {
      width: 100%;
      padding: 11px 12px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--card);
      color: var(--text);
      min-height: 44px;
    }
    textarea { resize: vertical; min-height: 120px; }
    input:focus, textarea:focus, select:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
    .row { display: flex; gap: 8px; align-items: stretch; }
    .row input { flex: 1; }
    .btn-secondary {
      min-height: 44px;
      padding: 0 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text);
      cursor: pointer;
    }
    .btn-primary {
      width: 100%;
      min-height: 48px;
      border: none;
      border-radius: 10px;
      background: var(--accent);
      color: #ffffff;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-primary:hover { background: var(--accent-hover); }
    .btn-primary:disabled { opacity: 0.65; cursor: wait; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .chip {
      border: none;
      border-radius: 999px;
      padding: 6px 12px;
      min-height: 34px;
      font-size: 0.85rem;
      background: var(--chip-bg);
      color: var(--chip-text);
      cursor: pointer;
    }
    .chip.active { background: var(--accent); color: #ffffff; }
    .sub-group { margin-bottom: 8px; }
    .sub-label { font-size: 0.78rem; font-weight: 600; color: var(--muted); margin-bottom: 5px; }
    .hint { font-size: 0.8rem; color: var(--muted); margin-top: 4px; }
    .status-box {
      display: none;
      margin-top: 14px;
      padding: 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      font-size: 0.92rem;
      word-break: break-word;
      white-space: pre-wrap;
    }
    .status-box.ok { display: block; background: var(--ok-bg); border-color: var(--ok-border); color: var(--ok-text); }
    .status-box.err { display: block; background: var(--err-bg); border-color: var(--err-border); color: var(--err-text); }
  </style>
</head>
<body>
  <main class="container">
    <section class="card">
      <header>
        <h1>Zenith Görev Kuyruğu</h1>
        <span id="healthPill" class="pill">Kontrol ediliyor...</span>
      </header>

      <form id="taskForm">
        <div class="field">
          <label for="projectName">Proje Adı</label>
          <div id="discoveredSection" class="sub-group" hidden>
            <div class="sub-label">Bulunan Projeler</div>
            <div id="discoveredChips" class="chips" aria-label="Bulunan projeler"></div>
          </div>
          <div class="sub-group">
            <div class="sub-label">Hızlı Seçim</div>
            <div id="projectChips" class="chips" aria-label="Hızlı proje önerileri"></div>
          </div>
          <input id="projectName" name="projectName" type="text" list="projectSuggestions" autocomplete="off" required placeholder="örn. zenith" />
          <datalist id="projectSuggestions"></datalist>
        </div>

        <div class="field">
          <label for="title">Başlık</label>
          <input id="title" name="title" type="text" required placeholder="Kısa ve açıklayıcı görev başlığı" />
        </div>

        <div class="field">
          <label for="prompt">Prompt</label>
          <textarea id="prompt" name="prompt" rows="5" required placeholder="Kısa bir talimat yazın..."></textarea>
        </div>

        <div class="field">
          <label for="priority">Öncelik</label>
          <select id="priority" name="priority">
            <option value="low">Düşük</option>
            <option value="normal" selected>Normal</option>
            <option value="high">Yüksek</option>
          </select>
        </div>

        <div class="field">
          <label for="bridgeToken">Oturum Tokeni</label>
          <div class="row">
            <input id="bridgeToken" name="bridgeToken" type="password" autocomplete="off" placeholder="Oturum tokeni (sessionStorage)" />
            <button id="toggleToken" type="button" class="btn-secondary">Göster</button>
          </div>
          <div class="hint">Token yalnızca bu sekme oturumunda (sessionStorage) saklanır; x-bridge-token başlığı ile gönderilir.</div>
        </div>

        <button id="submitBtn" type="submit" class="btn-primary">Gönder</button>
      </form>

      <div id="resultBox" class="status-box" role="status" aria-live="polite"></div>
    </section>
  </main>

  <script>
    (function () {
      const TOKEN_KEY = "ag_bridge_token";
      const LAST_PROJECT_KEY = "ag_last_project";
      const RECENT_PROJECTS_KEY = "ag_recent_projects";

      const form = document.getElementById("taskForm");
      const projectInput = document.getElementById("projectName");
      const projectDatalist = document.getElementById("projectSuggestions");
      const discoveredSection = document.getElementById("discoveredSection");
      const discoveredChips = document.getElementById("discoveredChips");
      const projectChips = document.getElementById("projectChips");
      const titleInput = document.getElementById("title");
      const promptInput = document.getElementById("prompt");
      const prioritySelect = document.getElementById("priority");
      const tokenInput = document.getElementById("bridgeToken");
      const toggleTokenBtn = document.getElementById("toggleToken");
      const submitBtn = document.getElementById("submitBtn");
      const healthPill = document.getElementById("healthPill");
      const resultBox = document.getElementById("resultBox");

      const DEFAULT_PROJECTS = ["gemini-antigravity-mcp"];
      let discoveredProjects = [];

      function safeSessionGet(key) { try { return sessionStorage.getItem(key) || ""; } catch { return ""; } }
      function safeSessionSet(key, value) { try { sessionStorage.setItem(key, value); } catch {} }
      function safeSessionRemove(key) { try { sessionStorage.removeItem(key); } catch {} }
      function safeLocalGet(key) { try { return localStorage.getItem(key) || ""; } catch { return ""; } }
      function safeLocalSet(key, value) { try { localStorage.setItem(key, value); } catch {} }

      function getRecentProjects() {
        try {
          const parsed = JSON.parse(safeLocalGet(RECENT_PROJECTS_KEY) || "[]");
          return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string" && x.trim()) : [];
        } catch { return []; }
      }

      function saveRecentProject(name) {
        const clean = name.trim();
        if (!clean) return;
        safeLocalSet(LAST_PROJECT_KEY, clean);
        const next = [clean, ...getRecentProjects().filter((p) => p !== clean)].slice(0, 8);
        safeLocalSet(RECENT_PROJECTS_KEY, JSON.stringify(next));
      }

      function updateActiveChips() {
        const current = projectInput.value.trim().toLowerCase();
        for (const chip of form.querySelectorAll(".chips .chip")) {
          const isMatch = current && chip.textContent.trim().toLowerCase() === current;
          chip.classList.toggle("active", Boolean(isMatch));
        }
      }

      function createProjectChip(name) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip";
        chip.textContent = name;
        chip.addEventListener("click", () => {
          projectInput.value = name;
          updateActiveChips();
          titleInput.focus();
        });
        return chip;
      }

      function renderProjectSuggestions() {
        const discoveredNames = discoveredProjects.map((p) => p.name);
        const merged = [...new Set([...discoveredNames, ...DEFAULT_PROJECTS, ...getRecentProjects()])];
        projectDatalist.replaceChildren();
        for (const name of merged) {
          const option = document.createElement("option");
          option.value = name;
          projectDatalist.appendChild(option);
        }
        discoveredChips.replaceChildren();
        for (const item of discoveredProjects) {
          discoveredChips.appendChild(createProjectChip(item.name));
        }
        discoveredSection.hidden = discoveredProjects.length === 0;
        projectChips.replaceChildren();
        for (const name of merged) {
          projectChips.appendChild(createProjectChip(name));
        }
        updateActiveChips();
      }

      function showResult(kind, message) {
        resultBox.className = "status-box " + kind;
        resultBox.textContent = message;
      }

      async function fetchWithTimeout(url, options, timeoutMs) {
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 5000) : null;
        try {
          return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      async function fetchProjects() {
        const token = tokenInput.value.trim();
        const headers = token ? { "x-bridge-token": token } : {};
        try {
          const res = await fetchWithTimeout("/projects", { headers }, 5000);
          if (!res.ok) { discoveredProjects = []; renderProjectSuggestions(); return; }
          const data = await res.json();
          if (Array.isArray(data.projects)) {
            discoveredProjects = data.projects.filter((item) => item && typeof item.name === "string" && item.name.trim());
            renderProjectSuggestions();
          }
        } catch {
          discoveredProjects = [];
          renderProjectSuggestions();
        }
      }

      async function checkHealth() {
        const token = tokenInput.value.trim();
        const headers = token ? { "x-bridge-token": token } : {};
        try {
          const res = await fetchWithTimeout("/health", { headers }, 5000);
          if (res.status === 401) {
            healthPill.className = "pill warn";
            healthPill.textContent = "Token gerekli";
            discoveredProjects = [];
            renderProjectSuggestions();
            return;
          }
          if (!res.ok) {
            healthPill.className = "pill warn";
            healthPill.textContent = "Hata " + res.status;
            return;
          }
          healthPill.className = "pill ok";
          healthPill.textContent = "Bağlandı";
          fetchProjects();
        } catch {
          healthPill.className = "pill warn";
          healthPill.textContent = "Hata";
        }
      }

      tokenInput.value = safeSessionGet(TOKEN_KEY);
      projectInput.value = safeLocalGet(LAST_PROJECT_KEY);
      renderProjectSuggestions();

      toggleTokenBtn.addEventListener("click", () => {
        const show = tokenInput.type === "password";
        tokenInput.type = show ? "text" : "password";
        toggleTokenBtn.textContent = show ? "Gizle" : "Göster";
      });
      projectInput.addEventListener("input", updateActiveChips);
      tokenInput.addEventListener("input", () => {
        const val = tokenInput.value.trim();
        if (val) safeSessionSet(TOKEN_KEY, val);
        else safeSessionRemove(TOKEN_KEY);
      });
      tokenInput.addEventListener("change", checkHealth);
      tokenInput.addEventListener("blur", checkHealth);

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const token = tokenInput.value.trim();
        if (token) safeSessionSet(TOKEN_KEY, token);
        else safeSessionRemove(TOKEN_KEY);

        const payload = {
          projectName: projectInput.value.trim(),
          title: titleInput.value.trim(),
          prompt: promptInput.value.trim(),
          priority: prioritySelect.value,
        };

        submitBtn.disabled = true;
        submitBtn.textContent = "Gönderiliyor...";
        resultBox.className = "status-box";
        resultBox.textContent = "";

        try {
          const headers = { "Content-Type": "application/json" };
          if (token) headers["x-bridge-token"] = token;
          const res = await fetch("/tasks", { method: "POST", headers, body: JSON.stringify(payload) });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (res.status === 401) {
              healthPill.className = "pill warn";
              healthPill.textContent = "Token gerekli";
              showResult("err", "Yetkisiz erişim (401): Lütfen Oturum Tokenini kontrol edin.");
            } else {
              showResult("err", "Hata (" + res.status + "): " + (data.error || "Görev kuyruğa eklenemedi."));
            }
            return;
          }
          saveRecentProject(payload.projectName);
          renderProjectSuggestions();
          titleInput.value = "";
          promptInput.value = "";
          healthPill.className = "pill ok";
          healthPill.textContent = "Bağlandı";
          showResult("ok", "Görev kuyruğa eklendi!\\nGörev ID: " + data.taskId);
        } catch (err) {
          showResult("err", "Bağlantı hatası: " + (err && err.message ? err.message : "Sunucuya ulaşılamadı."));
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Gönder";
        }
      });

      checkHealth();
    })();
  </script>
</body>
</html>
`;
}
