// Drop-in vervanging van ha-bpv-addon/static/js/api.js: dezelfde exports en dezelfde ./api/...-paden,
// maar alles draait lokaal op het apparaat (IndexedDB + exports in de browser). Geen server nodig.
import { toast } from "../static/js/dom.js";
import { importAnswer } from "./aiimport.js";
import { meta, nenRegels, schemaFor } from "./appdata.js";
import { backupName, exportZip, importZip } from "./backup.js";
import { buildFullDocx, buildTaskDocx } from "./docxexport.js";
import { buildPdf, buildText } from "./gemini.js";
import { saveBlob } from "./share.js";
import * as store from "./store.js";
import { quickstartCard } from "./home.js";
import { shareCard } from "./sharehub.js";
import { boot, settingsExtra as updateSettings } from "./updater.js";

const { HttpError, FIELD_RE, TASK_RE } = store;
/** Extra blokken onder Instellingen (alleen in de PWA). */
export const settingsExtra = () => [quickstartCard(), shareCard(), updateSettings()];
/** PWA-uitbreiding van main.js: opstartscherm, "Mijn BPV-boekjes" en het pad van het boekje-dashboard. */
export { host } from "./home.js";

/** Schema van het boekje dat nu open is. */
const schema = async () => schemaFor(await store.activeId());
const schemaTask = async (id) => (await schema()).onderdelen.find((o) => o.id === id);

const slug = (t) => String(t).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "export";

function parse(path) {
  const u = new URL(path, location.href);
  const base = new URL("./", location.href).pathname;
  return u.pathname.startsWith(base) ? u.pathname.slice(base.length) : u.pathname.replace(/^\//, "");
}

function taskId(id) {
  if (!TASK_RE.test(id)) throw new HttpError(404, "Onbekend onderdeel");
  return id;
}

function fieldId(id) {
  if (!FIELD_RE.test(id)) throw new HttpError(400, "Ongeldig veld");
  return id;
}

async function st(id) {
  const s = await schemaTask(taskId(id));
  if (!s) throw new HttpError(404, "Onbekend onderdeel");
  return s;
}

// ---------------- foto verkleinen (zoals storage.save_photo: breedte ≤ 1600 px, JPEG) ----------------
function decode(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new HttpError(400, "Foto niet leesbaar")); };
    img.src = url; // <img> past de EXIF-oriëntatie toe (zoals ImageOps.exif_transpose)
  });
}

async function toJpeg(blob) {
  const img = await decode(blob);
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  if (!w0 || !h0) throw new HttpError(400, "Foto niet leesbaar");
  const scale = Math.min(1, store.MAX_PHOTO_WIDTH / w0);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w0 * scale);
  canvas.height = Math.round(h0 * scale);
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff"; // transparante PNG's → wit (zoals convert("RGB"))
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  const out = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  if (!out) throw new HttpError(400, "Foto niet leesbaar");
  return out;
}

// ---------------- routes ----------------
async function route(method, path, body) {
  const p = parse(path);
  let m;
  if (method === "GET") {
    if (p === "api/schema") return schema();
    if (p === "api/nen") return nenRegels();
    if (p === "api/progress") return store.load();
    if (p === "api/settings") return (await store.load()).settings;
    if (p === "api/ai/status") return { beschikbaar: false, model: null };
    if (p === "api/health") return { ok: true, versie: (await meta()).versie };
    if (p === "api/meta") {
      const [mt, sch] = await Promise.all([meta(), schema()]);
      return { versie: mt.versie, schema_gebouwd: sch.gebouwd, schema_versie: sch.versie };
    }
    if ((m = /^api\/task\/([^/]+)$/.exec(p))) {
      const data = await store.load();
      return store.getTask(data, taskId(m[1]));
    }
  }
  if (method === "PUT") {
    if (p === "api/settings") return store.putSettings(body);
    if ((m = /^api\/task\/([^/]+)$/.exec(p))) {
      if (body.status && !["nieuw", "bezig", "klaar"].includes(body.status)) throw new HttpError(400, "Ongeldige status");
      return store.updateTask(taskId(m[1]), body);
    }
  }
  if (method === "POST") {
    if (p === "api/import/backup/zip") {
      const f = body.get("file");
      if (!f) throw new HttpError(400, "Geen bestand");
      return importZip(f);
    }
    if ((m = /^api\/task\/([^/]+)\/reset$/.exec(p))) {
      const scope = body.scope;
      if (!["veld", "blok", "opdracht"].includes(scope)) throw new HttpError(400, "scope moet veld, blok of opdracht zijn");
      const ids = (a) => (Array.isArray(a) ? a : []).filter((i) => typeof i === "string" && FIELD_RE.test(i));
      return store.resetTask(taskId(m[1]), scope, ids(body.values), ids(body.checklist), !!body.media);
    }
    if ((m = /^api\/task\/([^/]+)\/photo\/([^/]+)$/.exec(p))) {
      const tid = taskId(m[1]);
      const fid = fieldId(m[2]);
      const f = body.get("file");
      if (!f) throw new HttpError(400, "Foto niet leesbaar: geen bestand");
      return store.savePhoto(tid, fid, await toJpeg(f), String(body.get("caption") || ""));
    }
    if ((m = /^api\/task\/([^/]+)\/signature\/([^/]+)$/.exec(p))) {
      return store.saveSignature(taskId(m[1]), fieldId(m[2]), body.data_url);
    }
    if ((m = /^api\/task\/([^/]+)\/ai\/import-json$/.exec(p))) {
      const tid = taskId(m[1]);
      const r = importAnswer(await st(tid), String(body.text ?? ""));
      await store.setTaskMeta(tid, "ai", r.ai);
      if (r.ai_check) await store.setTaskMeta(tid, "ai_check", r.ai_check);
      return r;
    }
    if (/^api\/task\/[^/]+\/ai\/(generate|check)$/.test(p)) {
      throw new HttpError(400, "AI via API-sleutel is niet beschikbaar in de offline-app. Gebruik het Gemini-pakket.");
    }
  }
  if (method === "DELETE" && (m = /^api\/task\/([^/]+)\/photo\/([^/]+)$/.exec(p))) {
    await store.deletePhoto(taskId(m[1]), fieldId(m[2]));
    return { ok: true };
  }
  throw new HttpError(404, `Onbekend pad: ${method} ${p}`);
}

/** Export-paden → { blob, filename } */
async function exportFile(path) {
  const p = parse(path);
  let m;
  if (p === "api/export/backup/zip") return { blob: await exportZip(), filename: backupName() };
  if (p === "api/export/all/docx") {
    const [sch, data] = await Promise.all([schema(), store.load()]);
    return { blob: await buildFullDocx(sch, data), filename: `BPV_verslag_${slug(data.settings.student_naam || "student")}.docx` };
  }
  if ((m = /^api\/export\/task\/([^/]+)\/(docx|gemini-pdf)$/.exec(p))) {
    const s = await st(m[1]);
    const data = await store.load();
    const task = store.getTask(data, s.id);
    if (m[2] === "docx") return { blob: await buildTaskDocx(s, task, data.settings), filename: `BPV_${s.id}_${slug(s.korte_titel)}.docx` };
    return { blob: await buildPdf(s, task, data.settings), filename: `${s.id}_Voor_Gemini.pdf` };
  }
  throw new HttpError(404, `Onbekende export: ${p}`);
}

// ---------------- publieke API (zelfde als de add-on) ----------------
export const getJSON = (path) => route("GET", path);
export const putJSON = (path, body) => route("PUT", path, body);
export const postJSON = (path, body) => route("POST", path, body);
export const postForm = (path, formData) => route("POST", path, formData);
export const del = (path) => route("DELETE", path);

/** Tekst-export (Gemini tekst-prompt). */
export async function getText(path) {
  const m = /^api\/export\/task\/([^/]+)\/gemini-prompt$/.exec(parse(path));
  if (!m) throw new HttpError(404, `Onbekend pad: ${path}`);
  const s = await st(m[1]);
  const data = await store.load();
  return buildText(s, store.getTask(data, s.id), data.settings);
}

export async function downloadBlob(path, filename = "", opts = {}) {
  const slow = setTimeout(() => toast("Bestand maken…", 8000), 400);
  try {
    const f = await exportFile(path);
    clearTimeout(slow);
    return await saveBlob(f.blob, filename || f.filename, opts);
  } catch (err) {
    clearTimeout(slow);
    console.error(err);
    toast(`Export mislukt: ${err.message}`, 6000);
    return "error";
  }
}

/** In de PWA verkleint de foto-route zelf (≤ 1600 px); hier niets dubbel coderen. */
export async function shrinkImage(file) {
  return file;
}

boot();
