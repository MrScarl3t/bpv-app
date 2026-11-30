// Service Worker-registratie + updates. Twee bronnen, dezelfde veilige route (eerst .zip-back-up, dan alle bestanden
// ophalen en tegen de sha256 uit files.json controleren, pas daarna in de SW-cache zetten):
//   - privé GitHub-repo: bij het opstarten één GET naar api.github.com (alleen als de koppeling is opgeslagen),
//     of direct na het scannen van de Koppel-QR ("bpv-git-setup"). Token blijft lokaal (IndexedDB), nooit in backups.
//   - lokale pc op hetzelfde wifi: Update-QR https://<lan-ip>:8443/?auto_update=1 (show_update_qr.py), geen internet nodig.
//   - app-pakket (.zip) van een andere telefoon of uit dist/: alleen met een geldige handtekening op files.json
//     (publieke sleutel uit de nu geïnstalleerde data/app_config.json; build_pwa.sign_manifest).
import { confirmTwoStep, h, toast } from "../static/js/dom.js";
import { appConfig } from "./appdata.js";
import { backupName, exportZip, importZip } from "./backup.js";
import * as db from "./db.js";
import { scanQr } from "./qrscan.js";
import { saveBlob } from "./share.js";
import { addSnapshot, getQuickstart, listSnapshots, stamp } from "./store.js";
import { lib } from "./vendor.js";

export const CACHE = "bpv-app"; // gelijk houden met sw.js
const PREFIX = "standalone-pwa";
const LAN_PREFIX = "_update"; // start_mobile_install.AppHandler: zelfde bestanden, langs de SW-cache heen + CORS
export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const BRANCH_RE = /^(?!.*\.\.)[A-Za-z0-9._/-]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{8,255}$/;
const PATH_RE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9_.\-/]+$/;
const MIME = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8", webmanifest: "application/manifest+json", png: "image/png",
  svg: "image/svg+xml", ttf: "font/ttf", txt: "text/plain; charset=utf-8", crt: "application/x-x509-ca-cert",
};
const MAX_PACKAGE = 64 * 1024 * 1024;
const mime = (p) => MIME[p.split(".").pop().toLowerCase()] || "application/octet-stream";
const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");

/** Koppeling met token (eigen privé-repo), anders de openbare app-repo uit data/app_config.json: geen token nodig.
 *  Een opgeslagen koppeling zónder token (bijv. de oude privé-repo uit v1.4.0) valt ook terug op de openbare repo. */
export async function getConfig() {
  const saved = await db.get("kv", "config");
  if (saved && saved.token) return { branch: "main", ...saved, saved: true };
  const def = await appConfig();
  return { repo: def.repo || "", branch: def.branch || "main", token: "", saved: false };
}

/** Controleert en bewaart de koppeling. Lege token = bestaande token behouden. */
export async function saveConfig({ repo, branch, token }) {
  const r = String(repo || "").trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
  const b = String(branch || "").trim() || "main";
  const t = String(token || "").trim();
  if (r && !REPO_RE.test(r)) throw new Error("Repo moet de vorm gebruiker/repo hebben");
  if (!BRANCH_RE.test(b)) throw new Error("Ongeldige branchnaam");
  if (t && !TOKEN_RE.test(t)) throw new Error("Token bevat ongeldige tekens");
  const old = await db.get("kv", "config");
  const cfg = { repo: r, branch: b, token: t || (old && old.token) || "" };
  await db.put("kv", "config", cfg);
  return { ...cfg, saved: true };
}

// ---------------- bronnen ----------------
async function timed(url, opts, timeout) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    return await fetch(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: ctl.signal, ...opts });
  } finally { clearTimeout(t); }
}

async function gh(cfg, path, { raw = false, timeout = 15000 } = {}) {
  const headers = { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
  const res = await timed(`https://api.github.com/repos/${cfg.repo}/${path}`, { headers }, timeout);
  if (!res.ok) throw new Error(`GitHub ${res.status} bij ${path.split("?")[0]}`);
  return raw ? res.arrayBuffer() : res.json();
}

const gitSource = (cfg, sha) => ({
  sha,
  file: (p) => gh(cfg, `contents/${PREFIX}/${encPath(p)}?ref=${encodeURIComponent(sha)}`, { raw: true, timeout: 60000 }),
});

const PRIVATE_HOST = /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|127\.\d+\.\d+\.\d+|localhost)$/;
/** Alleen https op een privé-LAN-adres (lokale CA); http alleen voor localhost (ontwikkelen/testen). */
export function lanOrigin(u) {
  if (!PRIVATE_HOST.test(u.hostname)) return null;
  if (u.protocol === "https:" || (u.protocol === "http:" && /^(127\.|localhost$)/.test(u.hostname))) return u.origin;
  return null;
}

const lanSource = (origin) => ({
  sha: null,
  file: async (p) => {
    const res = await timed(`${origin}/${LAN_PREFIX}/${encPath(p)}`, {}, 60000);
    if (!res.ok) throw new Error(`pc gaf ${res.status} bij ${p}`);
    return res.arrayBuffer();
  },
});

// ---------------- app-pakket (.zip): delen en installeren ----------------
/** Zelfde tekst als build_pwa.signed_message. */
const signedMessage = (list) => new TextEncoder().encode(
  `${[list.app, list.versie, list.build, ...list.files.map((f) => `${f.path}\t${f.size}\t${f.sha256}`)].join("\n")}\n`);
const b64 = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));

async function verifySigned(list) {
  const { sign_key: pub } = await appConfig();
  if (!pub) throw new Error("Deze app-versie kan app-pakketten niet controleren");
  if (list.app !== "bpv-elektro-pwa" || !list.sig) throw new Error("Geen ondertekend BPV-app-pakket");
  let ok = false;
  try {
    const key = await crypto.subtle.importKey("spki", b64(pub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64(list.sig), signedMessage(list));
  } catch (_) { ok = false; }
  if (!ok) throw new Error("Handtekening van het app-pakket klopt niet");
}

/** Bron uit een .zip: files.json moet ondertekend zijn; fetchRelease controleert daarna elk bestand op sha256. */
async function zipSource(file) {
  if (file.size > MAX_PACKAGE) throw new Error("App-pakket is te groot");
  const JSZip = await lib("JSZip");
  let zip;
  try { zip = await JSZip.loadAsync(file); } catch (_) { throw new Error("Geen geldig ZIP-bestand"); }
  const read = async (p) => {
    const entry = zip.file(p);
    if (!entry) throw new Error(`${p} ontbreekt in het app-pakket`);
    return entry.async("arraybuffer");
  };
  const list = parseList(await read("files.json"));
  await verifySigned(list);
  return { sha: null, list, file: read };
}

/** Alle actieve app-bestanden uit de Service Worker-cache als .zip (zelfde indeling als dist/bpv-app-update.zip). */
export async function appPackage() {
  const scope = new URL("./", location.href);
  const cache = await caches.open(CACHE);
  const listRes = await cache.match(new URL("files.json", scope).href);
  if (!listRes) throw new Error("De app staat nog niet offline klaar op dit apparaat");
  const listBuf = await listRes.arrayBuffer();
  const list = parseList(listBuf);
  const JSZip = await lib("JSZip");
  const zip = new JSZip();
  zip.file("files.json", listBuf);
  for (const f of list.files) {
    const r = await cache.match(new URL(f.path, scope).href);
    if (!r) throw new Error(`${f.path} ontbreekt in de app-cache`);
    zip.file(f.path, await r.arrayBuffer(), { createFolders: false }); // zelfde indeling als dist/bpv-app-update.zip
  }
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: "application/zip" });
  return { blob, versie: String(list.versie || "").replace(/-pwa$/, "") };
}

/** Ontvangen app-pakket: controleren → bevestigen → (runUpdate) eerst .zip-back-up, dan installeren en herladen. */
export async function installPackage(file) {
  const source = await zipSource(file);
  const m = modal();
  m.fill(
    h("div", { class: "modal-icon" }, "📦"),
    h("h2", {}, "App-pakket installeren"),
    h("p", {}, `BPV Elektro v${source.list.versie} (build ${source.list.build}), handtekening klopt ✓`),
    h("p", { class: "small muted" }, "Eerst wordt automatisch een volledige back-up (.zip) van je voortgang, foto's en handtekeningen gemaakt. Daarna worden de app-bestanden vervangen en herstart de app. Je gegevens blijven staan."),
    h("button", { class: "btn btn-primary block", type: "button", onclick: () => runUpdate(m, source) }, "Ja, back-up & installeren"),
    h("button", { class: "btn btn-ghost block", type: "button", onclick: () => m.close() }, "Annuleren"));
}

async function sha256(buf) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)), (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseList(buf) {
  const list = JSON.parse(new TextDecoder().decode(buf));
  if (!list || !Array.isArray(list.files) || !list.files.length) throw new Error("files.json is ongeldig");
  for (const f of list.files) if (!PATH_RE.test(f.path) || f.path === "sw.js") throw new Error(`Ongeldig pad in files.json: ${f.path}`);
  return list;
}

async function fetchRelease(source, onProgress) {
  const listBuf = await source.file("files.json");
  const list = parseList(listBuf);
  const out = [];
  let i = 0;
  const queue = [...list.files];
  const worker = async () => {
    while (queue.length) {
      const f = queue.shift();
      const buf = await source.file(f.path);
      if (f.sha256 && (await sha256(buf)) !== f.sha256) throw new Error(`Controle mislukt voor ${f.path}`);
      out.push([f.path, buf]);
      onProgress(++i, list.files.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  out.push(["files.json", listBuf]);
  return out;
}

async function install(files) {
  const scope = new URL("./", location.href);
  const cache = await caches.open(CACHE);
  const keep = new Set();
  for (const [path, buf] of files) {
    const url = new URL(path, scope).href;
    keep.add(url);
    await cache.put(url, new Response(buf, { headers: { "Content-Type": mime(path) } }));
  }
  for (const req of await cache.keys()) if (!keep.has(req.url.split("?")[0])) await cache.delete(req);
}

const localBuild = () => fetch("./files.json").then((r) => r.json()).then((l) => l.build).catch(() => null);

// ---------------- update-modal ----------------
function modal() {
  const box = h("div", { class: "modal", role: "dialog", "aria-modal": "true" });
  const back = h("div", { class: "modal-backdrop" }, box);
  document.body.append(back);
  return { fill: (...kids) => box.replaceChildren(...kids.filter(Boolean)), close: () => back.remove() };
}

/** Stap A: .zip-back-up (opslaan/delen + interne snapshot). Stap B: ophalen, controleren, installeren, herladen. */
async function runUpdate(m, source) {
  const status = (icon, title, text, closable = false) => m.fill(h("div", { class: "modal-icon" }, icon), h("h2", {}, title), h("p", {}, text),
    closable ? h("button", { class: "btn btn-primary block", type: "button", onclick: () => m.close() }, "Sluiten") : null);
  try {
    status("🗜️", "Stap A: back-up", "Back-up van al je gegevens maken…");
    const zip = await exportZip();
    await addSnapshot({ name: `zip_${stamp()}_voor_update`, kind: "zip", zip, size: zip.size });
    const r = await saveBlob(zip, `bpv_backup_${stamp(new Date(), false)}.zip`);
    if (r === "cancelled") {
      status("⏸️", "Update afgebroken", "De back-up is niet opgeslagen, dus er is niets bijgewerkt. (Een interne herstel-snapshot staat wel op dit apparaat.)", true);
      return;
    }
    status("⬇️", "Stap B: updaten", "Nieuwe app-bestanden ophalen…");
    const files = await fetchRelease(source, (i, n) => status("⬇️", "Stap B: updaten", `Bestanden ophalen: ${i}/${n}`));
    await install(files);
    if (source.sha) await db.put("kv", "installed_sha", source.sha);
    try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch (_) { /* pc al uit: prima */ }
    status("✅", "Bijgewerkt", "De app wordt opnieuw geladen…");
    setTimeout(() => location.reload(), 600);
  } catch (err) {
    console.error(err);
    status("⚠️", "Update mislukt", `${err.message}. Er is niets overschreven; de app werkt gewoon verder op de huidige versie.`, true);
  }
}

function showUpdate(cfg, latest) {
  const m = modal();
  const msg = String((latest.commit && latest.commit.message) || "").split("\n")[0];
  m.fill(
    h("div", { class: "modal-icon" }, "🔄"),
    h("h2", {}, "Update beschikbaar"),
    h("p", {}, "Update beschikbaar op Git. Eerst een back-up van je huidige bestanden opslaan en daarna updaten?"),
    h("p", { class: "small muted" }, `${latest.sha.slice(0, 7)}${msg ? ` – ${msg}` : ""}`),
    h("button", { class: "btn btn-primary block", type: "button", onclick: () => runUpdate(m, gitSource(cfg, latest.sha)) }, "Ja, back-up & updaten"),
    h("button", { class: "btn btn-ghost block", type: "button", onclick: () => m.close() }, "Later"));
}

/** → nieuwste commit als die een andere app-build bevat, anders null (en wordt de commit als geïnstalleerd gemarkeerd). */
async function newerCommit(cfg, timeout) {
  const latest = await gh(cfg, `commits/${encodeURIComponent(cfg.branch || "main")}`, { timeout });
  if (!latest || !/^[0-9a-f]{40}$/.test(latest.sha || "")) return null;
  if (latest.sha === (await db.get("kv", "installed_sha"))) return null;
  // Commit zonder app-wijziging (bijv. alleen README) of al via wifi bijgewerkt: niets te doen.
  const remote = parseList(await gitSource(cfg, latest.sha).file("files.json"));
  if (remote.build && remote.build === (await localBuild())) {
    await db.put("kv", "installed_sha", latest.sha);
    return null;
  }
  return latest;
}

let checked = false;
export async function checkForUpdate(ready = getQuickstart()) {
  if (checked) return;
  checked = true;
  const cfg = await getConfig();
  if (!cfg.repo || !REPO_RE.test(cfg.repo) || !navigator.onLine) return;
  if (!(await ready)) return; // quickstart bij het opstarten nog niet gedaan: geen update-venster, volgende start wel
  let latest;
  try {
    latest = await newerCommit(cfg, 8000);
  } catch (err) {
    console.info("Updatecontrole overgeslagen:", err.message);
    return;
  }
  if (latest) showUpdate(cfg, latest);
}

// ---------------- QR-codes van de pc ----------------
/** Tekst uit een QR → { kind: "git", cfg } | { kind: "lan", origin }. Gooit bij een onbekende/ongeldige QR. */
export function parseQr(text) {
  const t = String(text || "").trim();
  if (t.startsWith("{")) {
    let o;
    try { o = JSON.parse(t); } catch (_) { throw new Error("QR-code bevat geen geldige gegevens"); }
    if (!o || o.type !== "bpv-git-setup") throw new Error("Onbekende QR-code");
    const repo = String(o.repo || "").trim();
    const branch = String(o.branch || "main").trim();
    const token = String(o.token || "").trim();
    if (!REPO_RE.test(repo) || !BRANCH_RE.test(branch) || (token && !TOKEN_RE.test(token))) throw new Error("Koppel-QR is ongeldig");
    return { kind: "git", cfg: { repo, branch, token } };
  }
  let u;
  try { u = new URL(t); } catch (_) { throw new Error("Onbekende QR-code: geen BPV-update-QR"); }
  const origin = u.searchParams.get("auto_update") === "1" ? lanOrigin(u) : null;
  if (!origin) throw new Error("Onbekende QR-code: geen BPV-update-QR");
  return { kind: "lan", origin };
}

/** Inhoud van een Koppel-QR (zelfde formaat als show_update_qr.git_setup_payload; token optioneel). */
export function gitPayload({ repo, branch }, token = "") {
  const o = { type: "bpv-git-setup", repo, branch: branch || "main" };
  if (token) o.token = token;
  return JSON.stringify(o);
}

/** Koppel-QR: token opslaan en meteen updaten. Wifi-QR: direct lokaal updaten. Beide eerst met back-up. */
export async function applyQr(text) {
  const q = parseQr(text);
  if (q.kind === "lan") {
    runUpdate(modal(), lanSource(q.origin));
    return q;
  }
  const cfg = await saveConfig(q.cfg);
  toast("Git-updates gekoppeld ✓ – controleren…", 4000);
  const latest = await newerCommit(cfg, 15000);
  if (latest) runUpdate(modal(), gitSource(cfg, latest.sha));
  else toast("Gekoppeld ✓ – de app is al up-to-date", 5000);
  return q;
}

export async function scanAndApply() {
  const text = await scanQr({ titel: "📷 Scan update-QR", uitleg: "Richt de camera op de QR van show_update_qr.py / update_via_qr.bat op je pc." });
  if (!text) return;
  try { await applyQr(text); } catch (err) { toast(err.message, 6000); }
}

// ---------------- opstarten ----------------
export function boot() {
  db.persist();
  const ready = getQuickstart(); // stand bij het opstarten, vóórdat het opstartscherm iets kan opslaan
  if ("serviceWorker" in navigator) {
    const first = !navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (first) toast("App staat offline klaar ✓", 4000); });
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch((err) => console.warn("Service Worker niet geregistreerd", err));
  }
  // Wifi-Update-QR direct met de camera-app gescand (Android opent de geïnstalleerde app): lokaal bijwerken.
  const params = new URLSearchParams(location.search);
  const lan = params.get("auto_update") === "1" ? lanOrigin(new URL(location.href)) : null;
  if (lan) history.replaceState(null, "", location.pathname + location.hash);
  const start = () => setTimeout(() => {
    if (lan) runUpdate(modal(), lanSource(lan));
    else checkForUpdate(ready).catch((err) => console.warn(err));
  }, 300);
  if (document.readyState === "complete") start(); else window.addEventListener("load", start, { once: true });
}

// ---------------- instellingen ----------------
const fmtSize = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`);

/** Velden voor de Git-koppeling (vooringevuld uit app_config.json); gedeeld door Instellingen en het opstartscherm. */
export function gitFields(cfg) {
  const opts = { class: "input", autocomplete: "off", autocapitalize: "off", spellcheck: false };
  const repo = h("input", { ...opts, name: "repo", value: cfg.repo || "", placeholder: "gebruiker/repo" });
  const branch = h("input", { ...opts, name: "branch", value: cfg.branch || "main" });
  const token = h("input", { ...opts, name: "token", type: "password", value: "",
    placeholder: cfg.token ? "•••••• (opgeslagen – leeg laten om te behouden)" : "github_pat_… (read-only)" });
  const els = [
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Privé GitHub-repo (gebruiker/repo)"), repo),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Branch"), branch),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Read-only Personal Access Token"), token)];
  return { repo, branch, token, els };
}

async function fillSettings(wrap) {
  const cfg = await getConfig();
  const sha = await db.get("kv", "installed_sha");
  const f = gitFields(cfg);
  const form = h("form", { class: "card form" },
    h("h3", {}, "🔄 Updates via GitHub"),
    h("p", { class: "small muted" }, cfg.token
      ? "Eigen privé-repo met token. Bij het opstarten wordt één keer gekeken of er een nieuwere versie is. Het token blijft op dit apparaat en gaat niet mee in backups."
      : `Automatisch, zonder token: bij het opstarten wordt één keer gekeken of er een nieuwere versie in ${cfg.repo || "de app-repo"} staat. Een token is alleen nodig voor een eigen privé-repo.`),
    h("button", { class: "btn btn-secondary block", type: "button", onclick: scanAndApply }, "📷 Scan update-QR"),
    h("p", { class: "small muted" }, "Koppel-QR (token) of wifi-update-QR van je pc: eerst een back-up, dan bijwerken."),
    f.els,
    h("p", { class: "small muted" }, `Geïnstalleerde versie: ${sha ? sha.slice(0, 7) : "onbekend (lokaal geïnstalleerd)"}`),
    h("button", { class: "btn btn-primary block", type: "submit" }, "Update-instellingen opslaan"),
    cfg.token ? h("button", { class: "btn btn-ghost block", type: "button", onclick: async () => {
      await db.put("kv", "config", { ...(await db.get("kv", "config")), token: "" });
      toast("Token gewist");
      fillSettings(wrap);
    } }, "Token wissen") : null);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const saved = await saveConfig({ repo: f.repo.value, branch: f.branch.value, token: f.token.value });
      toast(saved.repo ? "Opgeslagen ✓ – wordt bij de volgende start gecontroleerd" : "Opgeslagen ✓ – updatecontrole staat uit");
      fillSettings(wrap);
    } catch (err) { toast(err.message, 5000); }
  });

  const snaps = await listSnapshots("zip");
  const herstel = h("section", { class: "card" }, h("h3", {}, "🛟 Herstelpunten op dit apparaat"),
    h("p", { class: "small muted" }, "Automatisch gemaakt vóór een update of het herstellen van een backup (laatste 3)."),
    snaps.length ? null : h("p", { class: "small" }, "Nog geen herstelpunten."),
    snaps.map((s) => h("div", { class: "row between" },
      h("span", { class: "small" }, `${String(s.ts).replace("T", " ")} · ${s.name.split("_").slice(3).join(" ")} · ${fmtSize(s.size || 0)}`),
      h("div", { class: "row gap" },
        h("button", { class: "btn btn-ghost small", type: "button", onclick: () => saveBlob(s.zip, backupName()) }, "⬇️"),
        h("button", { class: "btn btn-ghost small", type: "button", onclick: async () => {
          const { ok } = await confirmTwoStep({ titel: "Herstelpunt terugzetten", wat: `Alle huidige gegevens worden vervangen door het herstelpunt van ${String(s.ts).replace("T", " ")}.`, knop: "Definitief herstellen", stap2: "Je huidige invoer wordt overschreven (er wordt eerst een nieuw herstelpunt gemaakt)." });
          if (!ok) return;
          try { await importZip(s.zip); toast("Hersteld ✓"); setTimeout(() => location.reload(), 500); } catch (err) { toast(`Herstellen mislukt: ${err.message}`, 6000); }
        } }, "↩︎ Herstel")))));
  wrap.replaceChildren(form, herstel);
}

/** Extra blok onder Instellingen (alleen in de PWA; main.js roept dit aan als api.settingsExtra bestaat). */
export function settingsExtra() {
  const wrap = h("div", {});
  fillSettings(wrap).catch((err) => wrap.replaceChildren(h("p", { class: "danger" }, err.message)));
  return wrap;
}
