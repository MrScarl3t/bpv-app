// BPV Elektro – hoofdmodule: router, dashboard, instellingen en opdrachtpagina.
import * as api from "./api.js";
import { h, toast, confirmTwoStep } from "./dom.js";
import { taskResetCard } from "./reset.js";
import { renderWerkvloer } from "./werkvloer.js";
import { TASK_ICON, STATUS_ICON } from "./icons.js";
import { NEN_HASH, nenView } from "./nen.js";
import { renderVerslag } from "./verslag.js";
import { showCompleteDialog } from "./complete.js";
import { taskProgress, taskStatus, vragenProgress } from "./progress.js";

const app = document.getElementById("app");
// Optionele host-uitbreiding (alleen de offline-PWA): eigen schermen vóór het boekje-dashboard ("Mijn BPV-boekjes",
// opstartscherm) en het pad van het dashboard. Zonder host (add-on) blijft alles zoals het was.
const host = api.host || null;
const DASH = host ? host.dashboard : "#/";
const state = { vanHash: "", schema: null, settings: {}, progress: { tasks: {} }, celebrated: new Set(), ai: { beschikbaar: false }, meta: {} };

const SETTINGS_FIELDS = [
  ["student_naam", "Naam student"], ["ov_nummer", "OV-nummer"], ["klas", "Klas"],
  ["opleiding", "Opleiding"], ["crebo", "Crebo"], ["school", "School"], ["leerbedrijf", "Leerbedrijf"],
  ["begeleider_naam", "Naam BPV-begeleider"], ["begeleider_functie", "Functie BPV-begeleider"],
  ["bpv_periode", "BPV-periode (bijv. leerjaar 1, periode 3)"],
];

// ---------------- thema ----------------
const THEMES = ["auto", "light", "dark"];
function applyTheme(t) {
  if (t === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  localStorage.setItem("bpv-theme", t);
  const b = document.getElementById("theme-btn");
  if (b) b.textContent = { auto: "🌓", light: "☀️", dark: "🌙" }[t];
}

// ---------------- opslaan ----------------
const saveState = { timer: null, pending: {}, inflight: null };
function setSaveIndicator(text, cls = "") {
  const el = document.getElementById("save-ind");
  if (el) { el.textContent = text; el.className = `save-ind ${cls}`; }
}

function mergePatch(target, patch) {
  for (const key of ["values", "checklist"]) {
    if (patch[key]) target[key] = { ...(target[key] || {}), ...patch[key] };
  }
  if (patch.status) target.status = patch.status;
}

async function flush(taskId) {
  clearTimeout(saveState.timer);
  const patch = saveState.pending[taskId];
  if (!patch) return;
  delete saveState.pending[taskId];
  setSaveIndicator("Opslaan…");
  try {
    const saved = await api.putJSON(`./api/task/${taskId}`, patch);
    const local = state.progress.tasks[taskId];
    if (local) { local.status = saved.status; local.updated = saved.updated; }
    setSaveIndicator("Opgeslagen ✓", "ok");
  } catch (err) {
    saveState.pending[taskId] = { ...patch, ...(saveState.pending[taskId] || {}) };
    setSaveIndicator("Niet opgeslagen – opnieuw proberen…", "err");
    saveState.timer = setTimeout(() => flush(taskId), 4000);
  }
}

function getTask(id) {
  state.progress.tasks[id] ??= { values: {}, checklist: {}, status: "nieuw", updated: null };
  const t = state.progress.tasks[id];
  t.values ??= {};
  t.checklist ??= {};
  return t;
}

// ---------------- voorinvullen vanuit instellingen ----------------
function prefillPatch(st, task) {
  const s = state.settings;
  const values = {};
  const begeleider = [s.begeleider_naam, s.begeleider_functie].filter(Boolean).join(", ");
  for (const sec of st.secties) {
    for (const f of sec.velden) {
      if (task.values[f.id] !== undefined && task.values[f.id] !== null && task.values[f.id] !== "") continue;
      if (f.id.endsWith("_aftekening_student_naam") && s.student_naam) values[f.id] = s.student_naam;
      else if (f.id.endsWith("_aftekening_begeleider_naam") && s.begeleider_naam) values[f.id] = s.begeleider_naam;
      else if (f.id.startsWith(`o${st.nr}_k_`) && /begeleider|leidinggevende/i.test(f.label) && begeleider) values[f.id] = begeleider;
    }
  }
  const checklist = {};
  for (const q of st.checklist.vragen) {
    if (task.checklist[q.id] !== undefined) continue;
    if (q.default) checklist[q.id] = q.default;
    else if (q.type === "text" && /leidinggevende/i.test(q.vraag) && begeleider) checklist[q.id] = begeleider;
  }
  const patch = {};
  if (Object.keys(values).length) patch.values = values;
  if (Object.keys(checklist).length) patch.checklist = checklist;
  return Object.keys(patch).length ? patch : null;
}

function versionFooter() {
  const m = state.meta || {};
  const d = m.schema_gebouwd ? String(m.schema_gebouwd).replace("T", " ").slice(0, 16) : "–";
  return h("footer", { class: "app-footer small muted" }, `BPV Elektro v${m.versie || "?"} · schema ${d}`);
}

// ---------------- views ----------------
function topbar(title, { back, backLabel } = {}) {
  return h("header", { class: "topbar" },
    back ? h("a", { class: backLabel ? "icon-btn back-label" : "icon-btn", href: back, "aria-label": backLabel ? null : "Terug" }, backLabel || "←") : h("span", { class: "logo" }, "⚡"),
    h("div", { class: "topbar-title" }, title),
    h("span", { class: "ver-badge", title: "Versie" }, `v${(state.meta && state.meta.versie) || "?"}`),
    h("span", { id: "save-ind", class: "save-ind" }),
    h("button", { id: "theme-btn", class: "icon-btn", type: "button", "aria-label": "Thema",
      onclick: () => applyTheme(THEMES[(THEMES.indexOf(localStorage.getItem("bpv-theme") || "auto") + 1) % 3]) }),
    h("a", { class: "icon-btn", href: NEN_HASH, "aria-label": "NEN-zoeker", title: "NEN-zoeker" }, "📚"),
    h("a", { class: "icon-btn", href: "#/instellingen", "aria-label": "Instellingen" }, "⚙️"));
}

function progressBar(pct) {
  return h("div", { class: "bar" }, h("div", { class: "bar-fill", style: `width:${pct}%` }));
}

function renderDashboard() {
  const cards = state.schema.onderdelen.map((st) => {
    const task = state.progress.tasks[st.id];
    const p = taskProgress(st, task);
    const s = taskStatus(st, task);
    return { st, p, s };
  });
  const total = Math.round(cards.reduce((a, c) => a + c.p.pct, 0) / cards.length);
  const klaar = cards.filter((c) => c.s.key === "klaar").length;

  const importInput = h("input", { type: "file", accept: ".zip,application/zip", hidden: true });
  importInput.addEventListener("change", async () => {
    const f = importInput.files[0];
    if (!f) return;
    const { ok } = await confirmTwoStep({ titel: "Backup herstellen", wat: `Alle huidige gegevens worden vervangen door "${f.name}". Er wordt eerst automatisch een backup gemaakt.`, knop: "Definitief herstellen", stap2: "Je huidige invoer wordt overschreven door de backup." });
    importInput.value = "";
    if (!ok) return;
    const fd = new FormData();
    fd.append("file", f);
    try {
      await api.postForm("./api/import/backup/zip", fd);
      toast("Backup hersteld ✓");
      await loadAll();
      route();
    } catch (err) { toast(`Herstellen mislukt: ${err.message}`, 6000); }
  });

  app.replaceChildren(
    topbar("BPV Elektro", host ? { back: "#/", backLabel: "← Mijn boekjes" } : {}),
    h("main", { class: "container" },
      h("section", { class: "card hero" },
        h("div", { class: "row between" },
          h("div", {}, h("div", { class: "small muted" }, state.settings.student_naam || "Stel je naam in via ⚙️"),
            h("h1", {}, "📊 Totale voortgang")),
          h("div", { class: "big-pct" }, `${total}%`)),
        progressBar(total),
        h("div", { class: "small muted" }, `${klaar} van ${cards.length} onderdelen klaar`),
        h("div", { class: "grid2" },
          h("button", { class: "btn btn-primary", type: "button",
            onclick: () => api.downloadBlob("./api/export/all/docx", "", { share: true }) }, "📄 Volledig verslag (.docx)"),
          h("button", { class: "btn btn-secondary", type: "button",
            onclick: () => api.downloadBlob("./api/export/backup/zip", "", { share: true }) }, "📦 Backup (.zip)")),
        h("button", { class: "btn btn-ghost small", type: "button", onclick: () => importInput.click() }, "📦 Backup herstellen"),
        importInput),
      h("section", { class: "cards" }, cards.map(({ st, p, s }) =>
        h("a", { class: `card task-card status-${s.key}`, href: `#/task/${st.id}/werkvloer` },
          h("div", { class: "row between" },
            h("span", { class: "task-id" }, st.id),
            h("span", { class: `chip chip-${s.key}` }, `${STATUS_ICON[s.key]} ${s.label}`)),
          h("div", { class: "task-title" }, `${TASK_ICON[st.nr] || "📋"} ${st.korte_titel}`),
          h("div", { class: "small muted" }, `${st.code} · p${st.boek_paginas}`),
          progressBar(p.pct),
          h("div", { class: "small muted" }, `Verslag ${p.pct}% · klusvragen ${vragenProgress(st, state.progress.tasks[st.id]).filled}/${vragenProgress(st, state.progress.tasks[st.id]).required}`)))), versionFooter()));
  applyTheme(localStorage.getItem("bpv-theme") || "auto");
}

function renderSettings() {
  const form = h("form", { class: "card form" });
  for (const [key, label] of SETTINGS_FIELDS) {
    form.append(h("label", { class: "field" }, h("span", { class: "field-label" }, label),
      h("input", { class: "input", name: key, value: state.settings[key] || "" })));
  }
  form.append(h("button", { class: "btn btn-primary block", type: "submit" }, "💾 Opslaan"));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    try {
      state.settings = await api.putJSON("./api/settings", body);
      toast("Instellingen opgeslagen ✓");
      location.hash = "#/";
    } catch (err) { toast(`Opslaan mislukt: ${err.message}`, 5000); }
  });
  app.replaceChildren(topbar("Instellingen", { back: "#/" }),
    h("main", { class: "container" },
      h("p", { class: "muted" }, "Eén keer invullen. Elk onderdeel neemt deze gegevens automatisch over (naam, begeleider, voorblad verslag)."),
      form, api.settingsExtra ? api.settingsExtra() : null, versionFooter()));
  applyTheme(localStorage.getItem("bpv-theme") || "auto");
}

function renderTask(id, tab) {
  const st = state.schema.onderdelen.find((o) => o.id === id);
  if (!st) { location.hash = DASH; return; }
  const task = getTask(id);
  const content = h("div", { class: "tab-content" });
  const pctLabel = h("span", { class: "small muted" });
  const bar = h("div", { class: "bar" }, h("div", { class: "bar-fill" }));

  const ctx = {
    taskId: id, schemaTask: st, task, settings: state.settings, api, listeners: [], ai: state.ai,
    flush: () => flush(id),
    progress: () => taskProgress(st, task),
    onChange() {
      const p = ctx.progress();
      pctLabel.textContent = `${p.pct}% · ${p.filled}/${p.required} verplicht`;
      bar.firstChild.style.width = `${p.pct}%`;
      ctx.listeners.forEach((fn) => fn());
      if (p.pct === 100 && task.status !== "klaar" && !state.celebrated.has(id)) {
        state.celebrated.add(id);
        flush(id).then(() => showCompleteDialog(ctx));
      }
    },
    save(patch, immediate = false) {
      mergePatch(task, patch);
      const pend = (saveState.pending[id] ??= {});
      mergePatch(pend, patch);
      setSaveIndicator("…");
      clearTimeout(saveState.timer);
      ctx.onChange();
      if (immediate) return flush(id);
      saveState.timer = setTimeout(() => flush(id), 800);
      return Promise.resolve();
    },
  };

  const pre = prefillPatch(st, task);
  if (pre) {
    mergePatch(task, pre);  // standaardwaarden: lokaal + direct opslaan, zonder status "bezig"
    api.putJSON(`./api/task/${id}`, { ...pre, prefill: true }).catch(() => ctx.save(pre));
  }

  const tabs = h("nav", { class: "tabs tabs-3" },
    h("a", { class: `tab ${tab === "werkvloer" ? "active" : ""}`, href: `#/task/${id}/werkvloer` }, "🔧 Werkvloer"),
    h("a", { class: `tab ${tab === "verslag" ? "active" : ""}`, href: `#/task/${id}/verslag` }, "📝 Verslag"),
    h("a", { class: "tab", href: NEN_HASH }, "📚 NEN-zoeker"));

  app.replaceChildren(
    topbar(`${st.id} · ${st.korte_titel}`, { back: DASH }),
    h("main", { class: "container" },
      h("section", { class: "card" },
        h("div", { class: "small muted" }, `${st.code} · BPV-boek p${st.boek_paginas}`),
        h("h1", { class: "task-h1" }, `${TASK_ICON[st.nr] || "📋"} ${st.titel}`),
        bar, pctLabel,
        h("div", { class: "grid2" },
          h("button", { class: "btn btn-primary", type: "button",
            onclick: async () => { await ctx.save({ status: "klaar" }, true); showCompleteDialog(ctx); } }, "✅ Markeer als klaar"),
          h("button", { class: "btn btn-secondary", type: "button",
            onclick: async () => { await flush(id); api.downloadBlob(`./api/export/task/${id}/docx`, "", { share: true }); } }, "📄 Word (.docx)"))),
      tabs, content, taskResetCard(ctx, () => renderTask(id, tab)), versionFooter()));

  if (tab === "verslag") renderVerslag(content, ctx); else renderWerkvloer(content, ctx);
  ctx.onChange();
  applyTheme(localStorage.getItem("bpv-theme") || "auto");
  window.scrollTo(0, 0);
}

async function renderNen(focus) {
  const regels = (await api.getJSON("./api/nen")).regels;
  app.replaceChildren(
    topbar("📚 NEN-zoeker", { back: state.vanHash || DASH, backLabel: "← Terug" }),
    h("main", { class: "container" }, nenView(regels, { focus }), versionFooter()));
  applyTheme(localStorage.getItem("bpv-theme") || "auto");
  if (!focus) window.scrollTo(0, 0);
}

// ---------------- router ----------------
async function route() {
  for (const id of Object.keys(saveState.pending)) await flush(id);
  const hash = location.hash || "#/";
  if (host && (await host.route(hash, { app, reload: loadAll, route }))) return;
  if (!hash.startsWith(NEN_HASH)) state.vanHash = hash;  // waar de NEN-zoeker naar terugkeert
  const m = hash.match(/^#\/task\/(O\d+)\/(werkvloer|verslag)/);
  if (hash.startsWith(NEN_HASH)) await renderNen(hash.split("/")[2] || "");
  else if (m) renderTask(m[1], m[2]);
  else if (hash.startsWith("#/instellingen")) renderSettings();
  else renderDashboard();
}

async function loadAll() {
  const [schema, progress, ai, meta] = await Promise.all([api.getJSON("./api/schema"), api.getJSON("./api/progress"),
    api.getJSON("./api/ai/status").catch(() => ({ beschikbaar: false })),
    api.getJSON("./api/meta").catch(() => ({}))]);
  state.meta = meta;
  state.ai = ai;
  state.schema = schema;
  state.progress = progress;
  state.settings = progress.settings || {};
}

window.addEventListener("hashchange", route);
window.addEventListener("pagehide", () => { for (const id of Object.keys(saveState.pending)) flush(id); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") for (const id of Object.keys(saveState.pending)) flush(id);
});

(async () => {
  applyTheme(localStorage.getItem("bpv-theme") || "auto");
  try {
    await loadAll();
    route();
  } catch (err) {
    app.replaceChildren(h("main", { class: "container" }, h("div", { class: "card" },
      h("h1", {}, "Kan gegevens niet laden"), h("p", {}, err.message),
      h("button", { class: "btn btn-primary", onclick: () => location.reload() }, "🔄 Opnieuw proberen"))));
  }
})();
