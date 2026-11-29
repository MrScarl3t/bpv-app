// Port van ha-bpv-addon/storage.py naar IndexedDB, met meerdere BPV-boekjes. kv-indeling (zie db.js):
//   profile        – basisgegevens van de student (= "settings" van de add-on, gedeeld door alle boekjes); null → opstartscherm
//   boekjes        – { [boekje_id]: { tasks, toegevoegd } }: voortgang per boekje, boekjes overschrijven elkaar nooit
//   actief         – boekje_id dat de UI (main.js) nu toont
//   eigen_boekjes  – { [boekje_id]: { id, titel, crebo, opleiding, schema } } zelf toegevoegde boekje_schema.json's
//   quickstart     – 0/ontbreekt → opstartscherm tonen (ook na een update), 1 → gedaan; reset via Instellingen
// Bestanden: LEGACY_BOEKJE houdt de add-on-paden (photos/O1/…, signatures/O1/…); andere boekjes krijgen
// photos/<boekje_id>/O1/… — geldig voor de add-on-backupindeling en botsingsvrij tussen boekjes.
import { BOEKJE_RE, boekje, FIELD_RE, TASK_RE } from "./appdata.js";
import * as db from "./db.js";

export { BOEKJE_RE, FIELD_RE, TASK_RE };
export const MAX_PHOTO_WIDTH = 1600;
export const LEGACY_BOEKJE = "crebo_25736"; // alle v1.3.1-data hoort bij dit boekje
const AUTO_BACKUP_INTERVAL_MS = 120_000;
const KEEP = { auto: 10, reset: 30, zip: 3 };

export const SETTINGS_KEYS = ["student_naam", "ov_nummer", "klas", "opleiding", "crebo", "school", "leerbedrijf",
  "begeleider_naam", "begeleider_functie", "bpv_periode"];

export class HttpError extends Error {
  constructor(status, msg) { super(`${status}: ${msg}`); this.status = status; }
}

export function nowIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function stamp(d = new Date(), withSeconds = true) {
  return nowIso(d).replace(/[-:]/g, "").replace("T", "_").slice(0, withSeconds ? 15 : 13);
}

// Alle schrijfacties na elkaar (voorkomt verloren updates bij gelijktijdig autosave + foto-upload).
let chain = Promise.resolve();
export function serial(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

// ---------------- migratie v1.3.1 → v1.4.0 ----------------
// v1.3.1 had één kv "progress" = { settings, tasks }. Eén atomaire transactie: alles of niets, niets gaat verloren.
let ready = null;
async function migrate() {
  const [old, boekjes] = await Promise.all([db.get("kv", "progress"), db.get("kv", "boekjes")]);
  if (!old || boekjes) return;
  await db.atomic(["kv"], ({ kv }) => {
    kv.put({ [LEGACY_BOEKJE]: { tasks: old.tasks || {}, toegevoegd: nowIso() } }, "boekjes");
    kv.put(old.settings || {}, "profile"); // bestaande gebruiker: geen opstartscherm
    kv.put(LEGACY_BOEKJE, "actief");
    kv.delete("progress");
  });
}
const migrated = () => (ready ??= migrate().catch((err) => { ready = null; throw err; }));

async function kv(key) {
  await migrated();
  return db.get("kv", key);
}

// ---------------- profiel & boekjes ----------------
export const getProfile = async () => (await kv("profile")) ?? null;
export const getBoekjes = async () => (await kv("boekjes")) || {};
/** Quickstart (opstartscherm): 0 = nog doen (ook na een update vanaf een oudere versie), 1 = gedaan. */
export const getQuickstart = async () => ((await kv("quickstart")) === 1 ? 1 : 0);
export const setQuickstart = (v) => db.put("kv", "quickstart", v ? 1 : 0);

export async function activeId() {
  const [a, all] = await Promise.all([kv("actief"), getBoekjes()]);
  if (a && all[a]) return a;
  return Object.keys(all)[0] || LEGACY_BOEKJE;
}

export function setActive(id) {
  return serial(async () => {
    if (!(await getBoekjes())[id]) throw new HttpError(404, "Boekje niet gekozen");
    await db.put("kv", "actief", id);
  });
}

/** Voegt boekjes toe (bestaande voortgang blijft ongemoeid). */
export function addBoekjes(ids) {
  return serial(async () => {
    const all = await getBoekjes();
    for (const id of ids) {
      if (!(await boekje(id))) throw new HttpError(404, `Onbekend boekje: ${id}`);
      all[id] ??= { tasks: {}, toegevoegd: nowIso() };
    }
    await db.put("kv", "boekjes", all);
    return all;
  });
}

export function saveEigenBoekje(entry) {
  return serial(async () => {
    const all = (await kv("eigen_boekjes")) || {};
    all[entry.id] = entry;
    await db.put("kv", "eigen_boekjes", all);
  });
}

function cleanSettings(body) {
  const out = {};
  for (const [k, v] of Object.entries(body || {})) if (SETTINGS_KEYS.includes(k)) out[k] = String(v ?? "");
  return out;
}

/** Instellingen = profiel van de student; standaardwaarden (opleiding, crebo) komen van het boekje. */
async function settingsFor(id, profile) {
  const b = await boekje(id);
  const own = Object.fromEntries(Object.entries(profile || {}).filter(([, v]) => v !== null && v !== ""));
  return { ...Object.fromEntries(SETTINGS_KEYS.map((k) => [k, ""])), opleiding: b?.opleiding || "", crebo: b?.crebo || "", ...own };
}

export function putSettings(body) {
  return serial(async () => {
    const profile = { ...((await getProfile()) || {}), ...cleanSettings(body) };
    await db.put("kv", "profile", profile);
    return settingsFor(await activeId(), profile);
  });
}

// ---------------- voortgang per boekje ----------------
let lastAutoBackup = 0;

/** → { boekje, settings, tasks } (zelfde vorm als progress.json van de add-on, plus het boekje-id). */
export async function load(id = null) {
  const b = id || (await activeId());
  const [all, profile] = await Promise.all([getBoekjes(), getProfile()]);
  return { boekje: b, settings: await settingsFor(b, profile), tasks: (all[b] && all[b].tasks) || {} };
}

export async function save(data, forceBackup = false) {
  const all = await getBoekjes();
  if (forceBackup || Date.now() - lastAutoBackup >= AUTO_BACKUP_INTERVAL_MS) {
    if (Object.keys(all).length) await addSnapshot({ name: `progress_${stamp()}`, kind: "auto", boekjes: all });
    lastAutoBackup = Date.now();
  }
  all[data.boekje] = { toegevoegd: nowIso(), ...all[data.boekje], tasks: data.tasks };
  await db.put("kv", "boekjes", all);
}

export function getTask(data, taskId) {
  data.tasks[taskId] ??= { values: {}, checklist: {}, status: "nieuw", updated: null };
  const t = data.tasks[taskId];
  t.values ??= {};
  t.checklist ??= {};
  return t;
}

export function updateTask(taskId, patch, boekjeId = null) {
  return serial(async () => {
    const data = await load(boekjeId);
    const task = getTask(data, taskId);
    const statusChanged = "status" in patch && patch.status !== task.status;
    Object.assign(task.values, patch.values || {});
    Object.assign(task.checklist, patch.checklist || {});
    if (patch.status) task.status = patch.status;
    else if (task.status === "nieuw" && !patch.prefill && (patch.values || patch.checklist)) task.status = "bezig";
    task.updated = nowIso();
    await save(data, statusChanged);
    return task;
  });
}

export function setTaskMeta(taskId, key, value) {
  return serial(async () => {
    const data = await load();
    getTask(data, taskId)[key] = value;
    await save(data);
  });
}

// ---------------- volledige stand (backup/herstel) ----------------
export async function exportState() {
  const [profile, boekjes, actief, eigen] = await Promise.all([getProfile(), getBoekjes(), activeId(), kv("eigen_boekjes")]);
  return { profile, boekjes, actief, eigen: eigen || {} };
}

/** Vervangt alles (stand + bestanden) in één IndexedDB-transactie. files: [[rel, Blob]] */
export async function replaceState({ profile, boekjes, actief, eigen }, files) {
  await migrated();
  await db.atomic(["kv", "files"], ({ kv: k, files: fs }) => {
    fs.clear();
    for (const [n, blob] of files) fs.put(blob, n);
    k.put(profile || {}, "profile");
    k.put(boekjes, "boekjes");
    k.put(actief, "actief");
    k.put(eigen || {}, "eigen_boekjes");
    k.delete("progress");
  });
}

// ---------------- herstelpunten ----------------
export async function addSnapshot(snap) {
  const kind = snap.kind;
  await db.put("snapshots", undefined, { ts: nowIso(), ...snap });
  const all = (await db.getAll("snapshots")).filter((s) => s.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
  for (const old of all.slice(0, Math.max(0, all.length - KEEP[kind]))) await db.del("snapshots", old.name);
  return snap.name;
}

export async function listSnapshots(kind) {
  return (await db.getAll("snapshots")).filter((s) => !kind || s.kind === kind).sort((a, b) => b.name.localeCompare(a.name));
}

// ---------------- reset ----------------
export function resetTask(taskId, scope, values, checklist, media) {
  return serial(async () => {
    let snap = null;
    if (scope === "blok" || scope === "opdracht") {
      const prev = await getBoekjes();
      snap = await addSnapshot({ name: `reset_${stamp()}_${taskId}_${scope}`, kind: "reset", boekjes: prev });
    }
    const data = await load();
    const task = getTask(data, taskId);
    if (scope === "opdracht") {
      values = Object.keys(task.values);
      checklist = Object.keys(task.checklist);
      delete task.ai;
      delete task.ai_check;
      task.status = "nieuw";
    }
    const removeFiles = [];
    for (const fid of values) {
      const v = task.values[fid];
      const isMedia = v && typeof v === "object" && !Array.isArray(v) && "file" in v;
      if (isMedia && !media) continue;
      if (isMedia && v.file) removeFiles.push(v.file);
      delete task.values[fid];
    }
    for (const cid of checklist) delete task.checklist[cid];
    task.updated = nowIso();
    await save(data);
    for (const f of removeFiles) await db.del("files", f);
    return { task, backup: snap };
  });
}

// ---------------- foto's & handtekeningen ----------------
function rand8() {
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Map binnen photos/ en signatures/ voor een boekje ("" voor het v1.3.1-boekje = add-on-indeling). */
export const fileDir = (boekjeId) => (boekjeId === LEGACY_BOEKJE ? "" : `${boekjeId}/`);

async function currentValue(boekjeId, taskId, fieldId) {
  const data = await load(boekjeId);
  return getTask(data, taskId).values[fieldId];
}

/** blob: al verkleinde JPEG (zie api.shrinkImage). */
export async function savePhoto(taskId, fieldId, blob, caption = "") {
  const b = await activeId();
  return serial(async () => {
    const old = await currentValue(b, taskId, fieldId);
    const oldD = old && typeof old === "object" ? old : {};
    const rel = `photos/${fileDir(b)}${taskId}/${fieldId}_${rand8()}.jpg`;
    await db.put("files", rel, new Blob([blob], { type: "image/jpeg" }));
    const value = { file: rel, caption: caption || oldD.caption || "", toelichting: oldD.toelichting || "" };
    if (oldD.file) await db.del("files", oldD.file);
    return value;
  }).then(async (value) => { await updateTask(taskId, { values: { [fieldId]: value } }, b); return value; });
}

export async function deletePhoto(taskId, fieldId) {
  const b = await activeId();
  return serial(async () => {
    const old = await currentValue(b, taskId, fieldId);
    if (old && typeof old === "object" && old.file) await db.del("files", old.file);
    return old && typeof old === "object" && old.toelichting ? { file: null, toelichting: old.toelichting } : null;
  }).then((keep) => updateTask(taskId, { values: { [fieldId]: keep } }, b));
}

export async function saveSignature(taskId, fieldId, dataUrl) {
  const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || "");
  if (!m) throw new HttpError(400, "Handtekening ongeldig: ongeldige data-URL");
  const b = await activeId();
  const bin = atob(m[1]);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const rel = `signatures/${fileDir(b)}${taskId}/${fieldId}.png`;
  await serial(() => db.put("files", rel, new Blob([bytes], { type: "image/png" })));
  const value = { file: rel, ts: Math.floor(Date.now() / 1000) };
  await updateTask(taskId, { values: { [fieldId]: value } }, b);
  return value;
}

export function getFile(rel) {
  return db.get("files", rel);
}
