// Backup & herstel als .zip, 1-op-1 uitwisselbaar met ha-bpv-addon én met meerdere boekjes:
//   progress.json = { settings: profiel, tasks: <boekje crebo_25736>,           ← precies wat de add-on leest
//                     bpv_boekjes: { versie: 2, actief, gekozen, boekjes: { <ander id>: { tasks, toegevoegd } }, eigen } }
//   photos/…, signatures/…   (andere boekjes in photos/<boekje_id>/…, signatures/<boekje_id>/…)
// Een backup van v1.3.1 of de add-on (zonder bpv_boekjes) wordt hersteld als boekje crebo_25736.
import { BOEKJE_RE, parseBoekje } from "./appdata.js";
import * as db from "./db.js";
import { addSnapshot, exportState, HttpError, LEGACY_BOEKJE, replaceState, serial, stamp } from "./store.js";
import { lib } from "./vendor.js";

export const backupName = () => `BPV_backup_${stamp(new Date(), false)}.zip`;

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Volledige backup als Blob (alle boekjes, foto's en handtekeningen). */
export async function exportZip() {
  const JSZip = await lib("JSZip");
  const zip = new JSZip();
  const { profile, boekjes, actief, eigen } = await exportState();
  const others = Object.fromEntries(Object.entries(boekjes).filter(([id]) => id !== LEGACY_BOEKJE));
  // Altijd progress.json (ook op een leeg apparaat), zodat elke backup terug te zetten is.
  const progress = {
    settings: profile || {},
    tasks: (boekjes[LEGACY_BOEKJE] && boekjes[LEGACY_BOEKJE].tasks) || {},
    bpv_boekjes: { versie: 2, actief, gekozen: Object.keys(boekjes), boekjes: others, eigen },
  };
  zip.file("progress.json", JSON.stringify(progress, null, 1));
  for (const rel of await db.keys("files")) {
    if (!/^(photos|signatures)\//.test(rel)) continue;
    const blob = await db.get("files", rel);
    if (blob) zip.file(rel, blob);
  }
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: "application/zip" });
}

/** Interne herstel-snapshot (volledige zip in IndexedDB, laatste 3 bewaard). */
export async function zipSnapshot(reden) {
  const zip = await exportZip();
  return addSnapshot({ name: `zip_${stamp()}_${reden}`, kind: "zip", zip, size: zip.size });
}

function validPath(n) {
  if (n === "progress.json") return true;
  if (n.startsWith("/") || n.includes("\\") || /^[A-Za-z]:/.test(n)) return false;
  const parts = n.split("/");
  return !parts.includes("..") && ["photos", "signatures"].includes(parts[0]);
}

/** progress.json (v1.3.1, add-on of v1.4.0) → stand voor store.replaceState. */
export function stateFromProgress(progress) {
  const m = isObj(progress.bpv_boekjes) ? progress.bpv_boekjes : null;
  const tasks = isObj(progress.tasks) ? progress.tasks : {};
  const eigen = {};
  const boekjes = {};
  if (m) {
    for (const [id, e] of Object.entries(isObj(m.eigen) ? m.eigen : {})) {
      let entry;
      try { entry = parseBoekje(e.schema); } catch (err) { throw new HttpError(400, `Eigen boekje ${id} ongeldig: ${err.message}`); }
      if (entry.id !== id) throw new HttpError(400, `Eigen boekje ${id} ongeldig`);
      eigen[id] = entry;
    }
    for (const [id, b] of Object.entries(isObj(m.boekjes) ? m.boekjes : {})) {
      if (!BOEKJE_RE.test(id) || id === LEGACY_BOEKJE || !isObj(b)) throw new HttpError(400, `Ongeldig boekje in backup: ${id}`);
      boekjes[id] = { tasks: isObj(b.tasks) ? b.tasks : {}, toegevoegd: String(b.toegevoegd || "") };
    }
  }
  const gekozen = m && Array.isArray(m.gekozen) ? m.gekozen : [];
  if (!m || gekozen.includes(LEGACY_BOEKJE) || Object.keys(tasks).length || !Object.keys(boekjes).length) {
    boekjes[LEGACY_BOEKJE] = { tasks, toegevoegd: "" };
  }
  const actief = m && boekjes[m.actief] ? m.actief : Object.keys(boekjes)[0];
  return { profile: isObj(progress.settings) ? progress.settings : {}, boekjes, actief, eigen };
}

const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

/** Herstel uit een .zip (File/Blob). Maakt eerst een interne zip-snapshot van de huidige stand. */
export async function importZip(file) {
  const JSZip = await lib("JSZip");
  let zip;
  try { zip = await JSZip.loadAsync(file); } catch (_) { throw new HttpError(400, "Geen geldig ZIP-bestand"); }
  const names = Object.keys(zip.files);
  if (!names.includes("progress.json")) throw new HttpError(400, "progress.json ontbreekt in backup");
  for (const n of names) if (!validPath(n)) throw new HttpError(400, `Ongeldig pad in backup: ${n}`);
  let progress;
  try { progress = JSON.parse(await zip.file("progress.json").async("string")); } catch (_) {
    throw new HttpError(400, "progress.json is geen geldige JSON");
  }
  if (!isObj(progress)) throw new HttpError(400, "progress.json is geen geldige JSON");
  const state = stateFromProgress(progress);
  const files = [];
  for (const n of names) {
    const entry = zip.files[n];
    if (entry.dir || n === "progress.json") continue;
    const ext = n.split(".").pop().toLowerCase();
    files.push([n, new Blob([await entry.async("uint8array")], { type: MIME[ext] || "application/octet-stream" })]);
  }
  return serial(async () => {
    await zipSnapshot("voor_herstel");
    await replaceState(state, files); // alles of niets
    return { ok: true, bestanden: names.length, boekjes: Object.keys(state.boekjes) };
  });
}
