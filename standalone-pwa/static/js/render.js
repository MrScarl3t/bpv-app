// Live preview: markdown-lite sectietekst met ingevulde waarden → HTML.
import { esc, fileUrl } from "./dom.js";

const TOKEN = /\{\{([a-z0-9_]+)\}\}/g;
const EMPTY = '<span class="empty">…………</span>';

export function fieldValue(field, values) {
  const v = values[field.id];
  if (v === undefined || v === null || (v === "" && field.default_value)) return field.default_value;
  return v;
}

function fmtDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : v;
}

function inlineValue(field, v) {
  switch (field.type) {
    case "checkbox_list": return v && v.length ? esc(v.join(", ")) : EMPTY;
    case "date": return v ? esc(fmtDate(v)) : EMPTY;
    case "signature": return v && v.file ? `<img class="pv-sig" src="${fileUrl(v.file, v.ts)}" alt="handtekening">` : EMPTY;
    case "photo": case "table": return "";
    default: return v !== undefined && v !== null && String(v).trim() !== ""
      ? esc(v).replace(/\n/g, "<br>").replace(/\[aanvullen[^\]]*\]/g, (m) => `<mark>${m}</mark>`) : EMPTY;
  }
}

function blockValue(field, v) {
  if (field.type === "table") {
    const cols = field.columns || [];
    const rows = (v || []).map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c.id] || "")}</td>`).join("")}</tr>`).join("");
    return `<table><thead><tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  }
  if (field.type === "photo") {
    const nr = field.id.replace(/^o\d+_foto_/, "").replace("_", ".");
    const cap = esc((v && v.caption) || field.label) + (v && v.toelichting ? `<br>${esc(v.toelichting)}` : "");
    return v && v.file
      ? `<figure><img src="${fileUrl(v.file)}" alt=""><figcaption>Foto ${nr} – ${cap}</figcaption></figure>`
      : `<p class="empty">(foto ${nr} ontbreekt – ${esc(field.label)})</p>`;
  }
  if (field.type === "checkbox_list") {
    const chosen = new Set(v || []);
    return `<ul class="pv-checks">${(field.options || []).map((o) => `<li>${chosen.has(o) ? "☑" : "☐"} ${esc(o)}</li>`).join("")}</ul>`;
  }
  return `<p>${inlineValue(field, v)}</p>`;
}

function inline(text, fields, values) {
  let out = esc(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(TOKEN, (m, id) => (fields[id] ? inlineValue(fields[id], fieldValue(fields[id], values)) : m));
  return out;
}

export function renderPreview(sectie, values) {
  const fields = Object.fromEntries(sectie.velden.map((f) => [f.id, f]));
  const lines = sectie.tekst.split("\n");
  const html = [];
  let list = null;
  const closeList = () => { if (list) { html.push(`</${list}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (s.startsWith("|")) {
      closeList();
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) { rows.push(lines[i].trim()); i++; }
      i--;
      const body = rows.filter((r) => !/^\|\s*:?-{2,}/.test(r)).map((r, ri) => {
        const cells = r.replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim(), fields, values));
        const tag = ri === 0 ? "th" : "td";
        return `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join("")}</tr>`;
      }).join("");
      html.push(`<table>${body}</table>`);
      continue;
    }
    if (!s) { closeList(); continue; }
    const tok = /^\{\{([a-z0-9_]+)\}\}$/.exec(s);
    if (tok && fields[tok[1]]) { closeList(); html.push(blockValue(fields[tok[1]], fieldValue(fields[tok[1]], values))); continue; }
    if (s.startsWith("#### ")) { closeList(); html.push(`<h4>${inline(s.slice(5), fields, values)}</h4>`); continue; }
    if (s.startsWith("- ")) {
      if (list !== "ul") { closeList(); html.push("<ul>"); list = "ul"; }
      html.push(`<li>${inline(s.slice(2), fields, values)}</li>`);
      continue;
    }
    closeList();
    html.push(`<p>${inline(s, fields, values)}</p>`);
  }
  closeList();
  return html.join("\n");
}
