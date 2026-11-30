// Statische app-data (door app/tools/build_pwa.py gegenereerd uit app/data) + boekjes-catalogus.
import * as db from "./db.js";

const cache = {};
function json(path) {
  cache[path] ??= fetch(path).then((r) => {
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  }).catch((err) => { delete cache[path]; throw err; });
  return cache[path];
}

/** { versie, master_prompt } – master_prompt komt uit app/data/master_prompt.txt. */
export const meta = () => json("./data/meta.json");
/** { repo, branch } – bij de build gedetecteerde GitHub-repo (nooit een token). */
export const appConfig = () => json("./data/app_config.json").catch(() => ({ repo: "", branch: "main" }));
/** { regels: [...] } – de 📚 NEN-zoeker (app/data/nen_regels.json). */
export const nenRegels = () => json("./data/nen_regels.json");
const catalog = () => json("./data/boekjes_catalogus.json");

/** Alle beschikbare boekjes: catalogus + zelf toegevoegde (eigen: true). */
export async function boekjes() {
  const [cat, eigen] = await Promise.all([catalog(), db.get("kv", "eigen_boekjes")]);
  return [...cat.boekjes, ...Object.values(eigen || {}).map((e) => ({ ...e, eigen: true }))];
}

export async function boekje(id) {
  return (await boekjes()).find((b) => b.id === id) || null;
}

export async function schemaFor(id) {
  const b = await boekje(id);
  if (!b) throw new Error(`Onbekend boekje: ${id}`);
  return b.eigen ? b.schema : json(`./data/${b.schema}`);
}

// ---------------- eigen boekje_schema.json ----------------
export const TASK_RE = /^O(10|[1-9])$/;
export const FIELD_RE = /^[a-z0-9_]+$/;
export const BOEKJE_RE = /^[a-z0-9_]{3,40}$/;

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v, max = 300) => typeof v === "string" && v.trim() !== "" && v.length <= max;

/**
 * Controleert een zelf toegevoegd boekje: zelfde indeling als data/bpv_schema.json plus
 * "boekje": { id, titel, crebo?, opleiding? }. → catalogus-entry { id, titel, crebo, opleiding, schema }.
 * Gooit een Error met een leesbare reden. De UI toont alle tekst als tekst (geen HTML).
 */
export function parseBoekje(input) {
  let s = input;
  if (typeof s === "string") {
    try { s = JSON.parse(s); } catch (_) { throw new Error("Geen geldige JSON"); }
  }
  if (!isObj(s) || !isObj(s.boekje)) throw new Error('"boekje": { "id", "titel" } ontbreekt');
  const { id, titel, crebo = "", opleiding = "" } = s.boekje;
  if (typeof id !== "string" || !BOEKJE_RE.test(id)) throw new Error("boekje.id: alleen a-z, 0-9 en _ (3–40 tekens)");
  if (!str(titel)) throw new Error("boekje.titel ontbreekt");
  if (typeof crebo !== "string" || typeof opleiding !== "string") throw new Error("boekje.crebo/opleiding moeten tekst zijn");
  if (!Array.isArray(s.onderdelen) || !s.onderdelen.length || s.onderdelen.length > 10) throw new Error("onderdelen: 1 tot 10 opdrachten (O1…O10)");
  const seen = new Set();
  for (const o of s.onderdelen) {
    if (!isObj(o) || typeof o.id !== "string" || !TASK_RE.test(o.id) || seen.has(o.id)) throw new Error(`Ongeldig of dubbel onderdeel-id: ${o && o.id}`);
    seen.add(o.id);
    if (!str(o.titel) || !str(o.korte_titel)) throw new Error(`${o.id}: titel/korte_titel ontbreekt`);
    if (!Array.isArray(o.secties) || !isObj(o.checklist) || !Array.isArray(o.checklist.vragen)) throw new Error(`${o.id}: secties of checklist.vragen ontbreekt`);
    for (const sec of o.secties) {
      if (!isObj(sec) || !Array.isArray(sec.velden)) throw new Error(`${o.id}: sectie zonder velden`);
      for (const f of sec.velden) if (!isObj(f) || typeof f.id !== "string" || !FIELD_RE.test(f.id) || typeof f.type !== "string") throw new Error(`${o.id}: ongeldig veld ${f && f.id}`);
    }
    for (const q of o.checklist.vragen) if (!isObj(q) || typeof q.id !== "string" || !FIELD_RE.test(q.id)) throw new Error(`${o.id}: ongeldige checklistvraag`);
  }
  return { id, titel: titel.trim(), crebo, opleiding, schema: s };
}
