// Port van ha-bpv-addon/ai.py (alleen het lokale deel: doelvelden + terugplakken van een Gemini-antwoord).
import { HttpError, nowIso } from "./store.js";

const AI_TYPES = new Set(["text", "textarea", "date", "number", "select", "checkbox_list", "table"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NL_DATE_RE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;
const FENCE_RE = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/g;

const isEmpty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && (v.length === 0 || !v.some(
  (r) => (r && typeof r === "object" ? Object.values(r) : [r]).some((c) => String(c ?? "").trim()))));

const sameJSON = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function targetFields(st, task) {
  const values = (task && task.values) || {};
  const out = [];
  for (const sec of st.secties) {
    for (const f of sec.velden) {
      if (!AI_TYPES.has(f.type)) continue;
      const v = values[f.id];
      if (f.type === "table") {
        if (Array.isArray(v) && !sameJSON(v, f.default_value ?? null) && !isEmpty(v)) continue;
      } else if (!isEmpty(v)) continue;
      if (f.type !== "table" && f.type !== "checkbox_list" && f.default_value) continue; // vaste standaardtekst
      out.push([sec, f]);
    }
  }
  return out;
}

function editableFields(st) {
  const out = {};
  for (const sec of st.secties) {
    for (const f of sec.velden) {
      if (!AI_TYPES.has(f.type)) continue;
      if (f.type !== "table" && f.type !== "checkbox_list" && f.default_value) continue;
      out[f.id] = f;
    }
  }
  return out;
}

const str = (v) => (v === null || v === undefined ? "" : String(v));

export function coerceValue(f, val) {
  const t = f.type;
  if (t === "checkbox_list") {
    if (typeof val === "string") val = val.split(",").map((x) => x.trim());
    const lower = new Map((f.options || []).map((o) => [o.toLowerCase(), o]));
    const out = [];
    for (const x of Array.isArray(val) ? val : []) {
      const o = lower.get(str(x).trim().toLowerCase());
      if (o && !out.includes(o)) out.push(o);
    }
    return out.length ? out : null;
  }
  if (t === "table") {
    const cols = f.columns || [];
    const byKey = new Map();
    for (const c of cols) { byKey.set(c.id.toLowerCase(), c.id); byKey.set(c.label.toLowerCase(), c.id); }
    const rows = [];
    for (const row of Array.isArray(val) ? val : []) {
      let r;
      if (Array.isArray(row)) {
        r = Object.fromEntries(cols.map((c, i) => [c.id, i < row.length && row[i] !== null ? str(row[i]).trim() : ""]));
      } else if (row && typeof row === "object") {
        r = Object.fromEntries(cols.map((c) => [c.id, ""]));
        for (const [k, v] of Object.entries(row)) {
          const cid = byKey.get(str(k).trim().toLowerCase());
          if (cid) r[cid] = str(v).trim();
        }
      } else continue;
      for (const c of cols) if (c.type === "select" && r[c.id] && !(c.options || []).includes(r[c.id])) r[c.id] = "";
      if (Object.values(r).some(Boolean)) rows.push(r);
    }
    return rows.length ? rows : null;
  }
  if (val === null || val === undefined || typeof val === "object") return null;
  let s = str(val).trim();
  if (!s) return null;
  if (t === "date") {
    const m = NL_DATE_RE.exec(s);
    if (m) s = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return DATE_RE.test(s) ? s : null;
  }
  if (t === "select") {
    const lower = new Map((f.options || []).map((o) => [o.toLowerCase(), o]));
    return lower.get(s.toLowerCase()) ?? null;
  }
  return s;
}

export function parsePasted(text) {
  text = str(text).trim().replace(/[“”]/g, '"');
  const candidates = [...text.matchAll(FENCE_RE)].map((m) => m[1]);
  if (text.includes("{")) candidates.push(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  let best = null;
  for (let c of candidates) {
    c = c.trim().replace(/,\s*([}\]])/g, "$1"); // komma vóór sluithaak toegestaan
    let obj;
    try { obj = JSON.parse(c); } catch (_) { continue; }
    if (obj && typeof obj === "object" && !Array.isArray(obj) && (!best || c.length > best[0])) best = [c.length, obj];
  }
  if (!best) throw new HttpError(400, "Geen geldig JSON-blok gevonden. Kopieer het hele antwoord van Gemini, inclusief het ```json … ```-blok.");
  return best[1];
}

export function importAnswer(st, text) {
  const raw = parsePasted(text);
  let velden = "velden" in raw ? raw.velden : raw;
  if (Array.isArray(velden)) {
    velden = Object.fromEntries(velden.filter((v) => v && typeof v === "object")
      .map((v) => [v.id, "waarde" in v ? v.waarde : (v.tekst || v.lijst || v.rijen)]));
  }
  const fields = editableFields(st);
  const sugg = {};
  const ignored = [];
  for (const [fid, val] of Object.entries(velden || {})) {
    const f = fields[fid];
    if (!f) {
      if (!["fotobijschriften", "ontbrekend", "criteria_check"].includes(fid)) ignored.push(String(fid));
      continue;
    }
    const v = coerceValue(f, val);
    if (v !== null) sugg[fid] = v;
  }
  const photoIds = new Set(st.checklist.fotos.map((p) => p.id));
  const caps = {};
  for (const [k, v] of Object.entries(raw.fotobijschriften || {})) {
    if (photoIds.has(k) && typeof v === "string" && v.trim()) caps[k] = v.trim();
  }
  const tijd = nowIso();
  const ontbrekend = raw.ontbrekend ?? raw.ontbrekende_info ?? [];
  const result = {
    suggesties: sugg, bijschriften: caps,
    ontbrekend: (Array.isArray(ontbrekend) ? ontbrekend : []).map(String).filter((x) => x.trim()).slice(0, 30),
    genegeerd: ignored, bron: "Gemini (geplakt)", model: "gemini", tijd,
  };
  let check = null;
  const crit = raw.criteria_check;
  if (Array.isArray(crit) && crit.length) {
    const items = [];
    for (const c of crit) {
      if (c && typeof c === "object" && c.criterium) {
        const status = str(c.status).toLowerCase();
        items.push({ criterium: String(c.criterium), status: ["voldoende", "matig", "ontbreekt"].includes(status) ? status : "matig",
          toelichting: str(c.toelichting) });
      }
    }
    if (items.length) {
      check = { criteria: items, verbeterpunten: (Array.isArray(raw.verbeterpunten) ? raw.verbeterpunten : []).map(String).slice(0, 10),
        eindoordeel: str(raw.eindoordeel), model: "gemini", tijd };
    }
  }
  if (!Object.keys(sugg).length && !Object.keys(caps).length) {
    throw new HttpError(400, "Het JSON-blok bevat geen bruikbare velden voor dit onderdeel (controleer de veld_id's).");
  }
  return { ai: result, ai_check: check };
}
