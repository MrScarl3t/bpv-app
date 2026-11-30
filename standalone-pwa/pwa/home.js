// PWA-schermen rond de gedeelde UI (main.js): opstartscherm (eerste keer), "Mijn BPV-boekjes" en boekje toevoegen.
// main.js vraagt via host.route() eerst of de PWA een pad zelf afhandelt; het boekje-dashboard staat op host.dashboard.
import { h, toast } from "../static/js/dom.js";
import { taskProgress, taskStatus } from "../static/js/progress.js";
import { boekje, boekjes, meta, parseBoekje, schemaFor } from "./appdata.js";
import { scanQr } from "./qrscan.js";
import { renderShareHub, SHARE_HASH } from "./sharehub.js";
import * as store from "./store.js";
import { getConfig, gitFields, parseQr, saveConfig, scanAndApply } from "./updater.js";

const DASH = "#/boekje";
const MAX_JSON = 8 * 1024 * 1024;

export const host = { dashboard: DASH, route };

async function route(hash, ctx) {
  if (!(await store.getProfile()) || !(await store.getQuickstart())) { await renderOnboarding(ctx); return true; }
  if (hash === "#/" || hash === "#" || hash === "") { await renderHome(ctx); return true; }
  if (hash.startsWith("#/toevoegen")) { await renderAdd(ctx); return true; }
  if (hash.startsWith(SHARE_HASH)) { await renderShareHub(ctx); return true; }
  return false;
}

const go = (ctx, hash) => { if (location.hash === hash) ctx.route(); else location.hash = hash; };

function topbar(title, { back = null, settings = true } = {}) {
  return h("header", { class: "topbar" },
    back ? h("a", { class: "icon-btn", href: back, "aria-label": "Terug" }, "←") : h("span", { class: "logo" }, "⚡"),
    h("div", { class: "topbar-title" }, title),
    h("a", { class: "icon-btn", href: "#/nen", "aria-label": "NEN-zoeker", title: "NEN-zoeker" }, "📚"),
    settings ? h("a", { class: "icon-btn", href: "#/instellingen", "aria-label": "Instellingen" }, "⚙️") : null);
}

async function footer() {
  const m = await meta().catch(() => ({}));
  return h("footer", { class: "app-footer small muted" }, `BPV Elektro v${m.versie || "?"}`);
}

function bar(pct) {
  return h("div", { class: "bar" }, h("div", { class: "bar-fill", style: `width:${pct}%` }));
}

/** Zelfde berekening als het boekje-dashboard (main.js): gemiddelde verslag-% en aantal klaar. */
export async function boekjeStats(id, tasks) {
  const sch = await schemaFor(id);
  const parts = sch.onderdelen.map((st) => ({ p: taskProgress(st, tasks[st.id]), s: taskStatus(st, tasks[st.id]) }));
  const pct = parts.length ? Math.round(parts.reduce((a, c) => a + c.p.pct, 0) / parts.length) : 0;
  return { pct, klaar: parts.filter((c) => c.s.key === "klaar").length, n: parts.length };
}

// ---------------- opstartscherm ----------------
const PROFILE_FIELDS = [
  ["student_naam", "Naam student", ""], ["klas", "Klas / Groep", "bijv. BBL-3A"],
  ["opleiding", "Opleiding", ""], ["bpv_periode", "Leerjaar", "bijv. leerjaar 2"],
  ["school", "School", ""], ["leerbedrijf", "Leerbedrijf", ""], ["begeleider_naam", "BPV-begeleider", ""],
];

async function renderOnboarding(ctx) {
  const [all, cfg, profile, have] = await Promise.all([boekjes(), getConfig(), store.getProfile(), store.getBoekjes()]);
  // Opnieuw (na een update of reset): bestaande gegevens en boekjes staan al ingevuld; voortgang blijft ongemoeid.
  const data = { school: "Vista College", opleiding: (all[0] && all[0].opleiding) || "", ...(profile || {}) };
  const chosen = new Set(Object.keys(have).length ? Object.keys(have) : all.length ? [all[0].id] : []);
  const git = gitFields(cfg); // blijft bestaan tussen de stappen

  const screen = (step, ...kids) => ctx.app.replaceChildren(topbar("BPV Elektro – welkom", { settings: false }),
    h("main", { class: "container" },
      h("div", { class: "steps", "aria-label": `Stap ${step} van 2` }, h("span", { class: "on" }), h("span", { class: step === 2 ? "on" : "" })),
      ...kids));

  function step1() {
    const form = h("form", { class: "card form" },
      h("div", { class: "small muted" }, "Stap 1 van 2"),
      h("h1", {}, "👷 Wie ben je?"),
      PROFILE_FIELDS.map(([k, label, ph]) => h("label", { class: "field" }, h("span", { class: "field-label" }, label),
        h("input", { class: "input", name: k, value: data[k] || "", placeholder: ph, required: k === "student_naam", autocomplete: "off" }))),
      h("button", { class: "btn btn-primary block", type: "submit" }, "Volgende →"));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      Object.assign(data, Object.fromEntries(new FormData(form).entries()));
      if (!String(data.student_naam || "").trim()) { toast("Vul je naam in"); return; }
      step2();
    });
    screen(1, form);
  }

  function step2() {
    const picks = all.map((b) => {
      const box = h("input", { type: "checkbox", name: "boekje", value: b.id, checked: chosen.has(b.id),
        onchange: () => (box.checked ? chosen.add(b.id) : chosen.delete(b.id)) });
      return h("label", { class: "boekje-pick" }, box,
        h("span", {}, h("b", {}, b.titel), h("div", { class: "small muted" }, `crebo ${b.crebo}`)));
    });
    const scan = async () => {
      const text = await scanQr({ titel: "📷 Scan QR van pc", uitleg: "Scan de Koppel-QR uit update_via_qr.bat op je pc." });
      if (!text) return;
      try {
        const q = parseQr(text);
        if (q.kind !== "git") { toast("Dit is een wifi-update-QR. Gebruik die later via 📷 Scan update-QR op het hoofdscherm.", 6000); return; }
        git.repo.value = q.cfg.repo;
        git.branch.value = q.cfg.branch;
        git.token.value = q.cfg.token;
        toast("Git-gegevens ingevuld ✓");
      } catch (err) { toast(err.message, 6000); }
    };
    const start = async () => {
      if (!chosen.size) { toast("Kies minstens één BPV-boekje"); return; }
      try {
        const touched = git.token.value.trim() || git.repo.value.trim() !== (cfg.repo || "") || git.branch.value.trim() !== (cfg.branch || "main");
        if (touched) await saveConfig({ repo: git.repo.value, branch: git.branch.value, token: git.token.value });
        const ids = all.map((b) => b.id).filter((id) => chosen.has(id));
        await store.addBoekjes(ids);
        await store.setActive(ids[0]);
        await store.putSettings(data);
        await store.setQuickstart(1); // als laatste: pas dan is het opstartscherm klaar
        await ctx.reload();
        go(ctx, "#/");
      } catch (err) { toast(`Opslaan mislukt: ${err.message}`, 6000); }
    };
    screen(2,
      h("section", { class: "card" },
        h("div", { class: "small muted" }, "Stap 2 van 2"),
        h("h1", {}, "📚 Kies je BPV-boekje(s)"),
        h("p", { class: "small muted" }, "Vink één of meer boekjes aan. Je kunt later altijd extra boekjes toevoegen."),
        picks),
      h("details", { class: "card" },
        h("summary", {}, "🔄 Updates (automatisch, geen token nodig)"),
        h("p", { class: "small muted" }, `Nieuwe versies komen vanzelf van GitHub (${cfg.repo || "–"}). Alleen voor een eigen privé-repo vul je hier een read-only token in of scan je de Koppel-QR van je pc.`),
        h("button", { class: "btn btn-secondary block", type: "button", onclick: scan }, "📷 Scan QR van pc"),
        git.els),
      h("div", { class: "grid2" },
        h("button", { class: "btn btn-ghost", type: "button", onclick: step1 }, "← Terug"),
        h("button", { class: "btn btn-primary", type: "button", onclick: start }, "🚀 Start mijn BPV")));
  }

  step1();
}

// ---------------- hoofdscherm ----------------
async function renderHome(ctx) {
  const [profile, chosen] = await Promise.all([store.getProfile(), store.getBoekjes()]);
  const cards = await Promise.all(Object.entries(chosen).map(async ([id, b]) => {
    const info = await boekje(id);
    if (!info) {
      return h("section", { class: "card boekje-card" }, h("div", { class: "boekje-titel" }, id),
        h("p", { class: "small danger" }, "Dit boekje staat niet in deze app-versie. Werk de app bij; je gegevens blijven bewaard."));
    }
    const s = await boekjeStats(id, b.tasks || {});
    return h("section", { class: "card boekje-card", "data-boekje": id },
      h("div", { class: "row between gap" },
        h("div", { class: "boekje-info" }, h("div", { class: "boekje-titel" }, info.titel),
          h("div", { class: "small muted" }, `crebo ${info.crebo || "–"}${info.eigen ? " · eigen boekje" : ""}`)),
        h("div", { class: "big-pct" }, `${s.pct}%`)),
      bar(s.pct),
      h("div", { class: "small muted" }, `${s.klaar} van ${s.n} opdrachten klaar`),
      h("button", { class: "btn btn-primary block", type: "button", onclick: async () => {
        await store.setActive(id);
        await ctx.reload();
        go(ctx, DASH);
      } }, "Open boekje →"));
  }));
  const sub = [profile.klas, profile.leerbedrijf].filter(Boolean).join(" · ");
  ctx.app.replaceChildren(topbar("Mijn BPV-boekjes"),
    h("main", { class: "container" },
      h("section", { class: "card profile-bar" },
        h("div", {}, h("div", { class: "profile-name" }, profile.student_naam || "Student"), sub ? h("div", { class: "small muted" }, sub) : null),
        h("a", { class: "btn btn-ghost small", href: "#/instellingen" }, "⚙️ Instellingen")),
      cards,
      h("a", { class: "btn btn-secondary block", href: "#/toevoegen" }, "➕ BPV-boekje toevoegen"),
      h("button", { class: "btn btn-ghost block", type: "button", onclick: scanAndApply }, "📷 Scan update-QR"),
      h("a", { class: "btn btn-ghost block", href: SHARE_HASH }, "📱 Deel app & QR"),
      await footer()));
  window.scrollTo(0, 0);
}

// ---------------- instellingen: quickstart opnieuw ----------------
export function quickstartCard() {
  return h("section", { class: "card" },
    h("h3", {}, "🚀 Quickstart"),
    h("p", { class: "small muted" }, "Doorloop het opstartscherm opnieuw (gegevens en boekjes staan al ingevuld; je voortgang blijft bewaard)."),
    h("button", { class: "btn btn-secondary block", type: "button", onclick: async () => {
      await store.setQuickstart(0);
      location.hash = "#/";
    } }, "Quickstart opnieuw starten"));
}

// ---------------- boekje toevoegen ----------------
async function renderAdd(ctx) {
  const [all, chosen] = await Promise.all([boekjes(), store.getBoekjes()]);
  const add = async (ids, titel) => {
    await store.addBoekjes(ids);
    toast(ids.length === 1 ? `"${titel}" toegevoegd ✓` : `${ids.length} boekjes toegevoegd ✓`);
    go(ctx, "#/");
  };
  // Aantikbare lijst: hele rij is klikbaar; boekjes die je al hebt staan aangevinkt en vast.
  const picked = new Set();
  const addBtn = h("button", { class: "btn btn-primary block", type: "button", disabled: true, onclick: () => {
    const ids = all.map((b) => b.id).filter((id) => picked.has(id));
    if (ids.length) add(ids, all.find((b) => b.id === ids[0]).titel);
  } }, "Kies een boekje");
  const refresh = () => {
    addBtn.disabled = !picked.size;
    addBtn.textContent = picked.size ? `Toevoegen (${picked.size})` : "Kies een boekje";
  };
  const list = all.map((b) => {
    const has = !!chosen[b.id];
    const box = h("input", { type: "checkbox", name: "boekje", value: b.id, checked: has, disabled: has,
      onchange: () => { if (box.checked) picked.add(b.id); else picked.delete(b.id); refresh(); } });
    return h("label", { class: `boekje-pick${has ? " is-added" : ""}` }, box,
      h("span", {}, h("b", {}, b.titel),
        h("div", { class: "small muted" }, `crebo ${b.crebo || "–"}${b.eigen ? " · eigen boekje" : ""}${has ? " · staat al in je lijst" : ""}`)));
  });
  const file = h("input", { type: "file", accept: ".json,application/json", hidden: true });
  file.addEventListener("change", async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    try {
      if (f.size > MAX_JSON) throw new Error("bestand is te groot");
      const entry = parseBoekje(await f.text());
      const existing = await boekje(entry.id);
      if (existing && !existing.eigen) throw new Error(`id "${entry.id}" bestaat al in de catalogus`);
      await store.saveEigenBoekje(entry);
      await add([entry.id], entry.titel);
    } catch (err) { toast(`Boekje niet toegevoegd: ${err.message}`, 7000); }
  });
  ctx.app.replaceChildren(topbar("BPV-boekje toevoegen", { back: "#/" }),
    h("main", { class: "container" },
      h("section", { class: "card" },
        h("h2", {}, "📚 Kies uit de lijst"),
        h("p", { class: "small muted" }, all.every((b) => chosen[b.id])
          ? "Alle boekjes uit de lijst staan al bij jou. Een ander boekje? Voeg hieronder een .json toe."
          : "Tik op een of meer boekjes en druk op Toevoegen."),
        list, addBtn),
      h("h2", {}, "🆕 Nieuw boekje (.json)"),
      h("section", { class: "card" },
        h("p", { class: "small muted" }, "Een boekje_schema.json in dezelfde indeling als data/bpv_schema.json, met \"boekje\": { \"id\", \"titel\", \"crebo\" }."),
        h("button", { class: "btn btn-secondary block", type: "button", onclick: () => file.click() }, "📂 Boekje (.json) kiezen"), file),
      await footer()));
}
