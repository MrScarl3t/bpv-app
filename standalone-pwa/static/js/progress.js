// Voortgangsberekening: welk deel van de verplichte velden is ingevuld.
import { fieldValue } from "./render.js";

export function isFilled(field, values) {
  const v = fieldValue(field, values);
  switch (field.type) {
    case "photo":
    case "signature":
      return !!(v && v.file);
    case "checkbox_list":
      return Array.isArray(v) && v.length > 0;
    case "table": {
      if (!Array.isArray(values[field.id])) return false;
      const defaults = field.default_value || [];
      return values[field.id].some((row, i) =>
        Object.entries(row || {}).some(([k, val]) => String(val || "").trim() !== "" && (defaults[i] || {})[k] !== val));
    }
    default:
      return v !== undefined && v !== null && String(v).trim() !== "" && !String(v).includes("[aanvullen");
  }
}

export function taskProgress(schemaTask, task) {
  const values = (task && task.values) || {};
  let required = 0;
  let filled = 0;
  for (const sec of schemaTask.secties) {
    for (const f of sec.velden) {
      if (!f.required) continue;
      required++;
      if (isFilled(f, values)) filled++;
    }
  }
  return { filled, required, pct: required ? Math.round((filled / required) * 100) : 0 };
}

export function vragenProgress(schemaTask, task) {
  const ch = (task && task.checklist) || {};
  const req = schemaTask.checklist.vragen.filter((q) => q.nodig);
  const filled = req.filter((q) => {
    const a = ch[q.id];
    return Array.isArray(a) ? a.length > 0 : a !== undefined && a !== null && String(a).trim() !== "";
  }).length;
  return { filled, required: req.length, missing: req.filter((q) => {
    const a = ch[q.id];
    return Array.isArray(a) ? !a.length : !a || !String(a).trim();
  }) };
}

export function taskStatus(schemaTask, task) {
  const p = taskProgress(schemaTask, task);
  if ((task && task.status === "klaar") || p.pct === 100) return { key: "klaar", label: "Klaar" };
  const touched = task && task.status === "bezig";  // server zet "bezig" bij eigen invoer (niet bij standaardwaarden)
  if (touched) return { key: "bezig", label: "Bezig" };
  return { key: "nieuw", label: "Nog starten" };
}
