// Port van ha-bpv-addon/docx_export.py naar de docx-JS-library (volledig op het apparaat).
import { getFile } from "./store.js";
import { lib } from "./vendor.js";

const EMPTY = "…………";
const TOKEN_RE = /\{\{([a-z0-9_]+)\}\}/g;
const TOKEN_FULL_RE = /^\{\{([a-z0-9_]+)\}\}$/;
const TABLE_SEP_RE = /^\|\s*:?-{2,}/;
const CM = 567; // twips per cm
const PX_PER_CM = 96 / 2.54;
const USABLE_TWIPS = Math.round((21 - 2 * 2.2) * CM);

const fmtDate = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : v;
};
const today = () => { const n = new Date(); const p = (x) => String(x).padStart(2, "0"); return `${p(n.getDate())}-${p(n.getMonth() + 1)}-${n.getFullYear()}`; };

function hasValue(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim() !== "";
  if (Array.isArray(v)) return v.some((x) => (x && typeof x === "object" ? Object.values(x).some(hasValue) : hasValue(x)));
  if (typeof v === "object") return !!v.file;
  return true;
}

function value(field, values) {
  const v = values[field.id];
  if (v === null || v === undefined || (v === "" && field.default_value)) return field.default_value;
  return v;
}

function textValue(field, v) {
  const t = field.type;
  if (t === "checkbox_list") return (v || []).join(", ") || EMPTY;
  if (t === "date") return v ? fmtDate(v) : EMPTY;
  if (["photo", "signature", "table"].includes(t)) return "";
  if (v === null || v === undefined || String(v).trim() === "") return EMPTY;
  return String(v);
}

export function taskHasData(task) {
  return Object.values((task && task.values) || {}).some(hasValue);
}

class Renderer {
  constructor(D) {
    this.D = D;
    this.out = [];
  }

  inline(text, fields, values) {
    return text.replace(TOKEN_RE, (m, id) => (fields[id] ? textValue(fields[id], value(fields[id], values)) : m));
  }

  runs(text, { italics = false, bold = false } = {}) {
    return text.split("**").map((part, i) => (part ? new this.D.TextRun({ text: part, bold: bold || i % 2 === 1, italics }) : null)).filter(Boolean);
  }

  par(opts) { this.out.push(new this.D.Paragraph(opts)); }

  async image(v, widthCm, portraitFactor = 1) {
    if (!v || typeof v !== "object" || !v.file) return null;
    const blob = await getFile(v.file);
    if (!blob) return null;
    let w = 1;
    let h = 1;
    try {
      const bmp = await createImageBitmap(blob);
      w = bmp.width; h = bmp.height;
      bmp.close && bmp.close();
    } catch (_) { return null; }
    const cm = h > w ? widthCm * portraitFactor : widthCm;
    const pw = Math.round(cm * PX_PER_CM);
    return new this.D.ImageRun({ type: v.file.endsWith(".png") ? "png" : "jpg", data: new Uint8Array(await blob.arrayBuffer()),
      transformation: { width: pw, height: Math.round((pw * h) / w) } });
  }

  cell(children, shade = false) {
    return new this.D.TableCell({ children: children.length ? children : [new this.D.Paragraph("")],
      shading: shade ? { fill: "D9E2F3", type: this.D.ShadingType.CLEAR, color: "auto" } : undefined });
  }

  table(rows, ncols) {
    const colW = Math.floor(USABLE_TWIPS / Math.max(1, ncols));
    this.out.push(new this.D.Table({ rows, width: { size: USABLE_TWIPS, type: this.D.WidthType.DXA }, columnWidths: Array(ncols).fill(colW) }));
    this.par({ children: [] });
  }

  async fieldBlock(f, values) {
    const D = this.D;
    const v = value(f, values);
    const t = f.type;
    if (t === "table") return this.tableField(f, v);
    if (t === "photo") {
      const nr = f.id.replace(/^o\d+_foto_/, "").replaceAll("_", ".");
      const img = await this.image(v, 15, 0.6);
      if (img) this.par({ children: [img] });
      else this.par({ children: [new D.TextRun({ text: "(foto ontbreekt)", italics: true })] });
      const caption = v && typeof v === "object" ? v.caption : "";
      const kids = [new D.TextRun({ text: `Foto ${nr} – ${caption || f.label}`, italics: true, size: 18 })];
      const toel = v && typeof v === "object" ? v.toelichting : "";
      if (toel) kids.push(new D.TextRun({ text: toel, size: 18, break: 1 }));
      return this.par({ children: kids });
    }
    if (t === "signature") {
      const img = await this.image(v, 5);
      return this.par(img ? { children: [img] } : { text: EMPTY });
    }
    if (t === "checkbox_list") {
      const chosen = new Set(v || []);
      for (const opt of f.options || []) this.par({ text: `${chosen.has(opt) ? "☑" : "☐"} ${opt}` });
      return null;
    }
    const lines = textValue(f, v).split(/\r?\n/);
    for (const line of lines.length ? lines : [EMPTY]) this.par({ text: line });
    return null;
  }

  tableField(f, rows) {
    const D = this.D;
    const cols = f.columns || [];
    const head = new D.TableRow({ children: cols.map((c) => this.cell([new D.Paragraph({ children: [new D.TextRun({ text: c.label, bold: true })] })], true)) });
    const body = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === "object")
      .map((r) => new D.TableRow({ children: cols.map((c) => this.cell([new D.Paragraph(String(r[c.id] ?? ""))])) }));
    this.table([head, ...body], cols.length);
  }

  async mdTable(lines, fields, values) {
    const D = this.D;
    const rows = lines.filter((l) => !TABLE_SEP_RE.test(l.trim()))
      .map((l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()));
    const ncols = Math.max(...rows.map((r) => r.length));
    const trs = [];
    for (const [ri, r] of rows.entries()) {
      const cells = [];
      for (let ci = 0; ci < ncols; ci++) {
        const raw = ci < r.length ? r[ci] : "";
        const m = TOKEN_FULL_RE.exec(raw);
        const f = m ? fields[m[1]] : null;
        if (f && f.type === "signature") {
          const img = await this.image(value(f, values), 3.5);
          cells.push(this.cell(img ? [new D.Paragraph({ children: [img] })] : []));
          continue;
        }
        cells.push(this.cell([new D.Paragraph({ children: this.runs(this.inline(raw, fields, values), { bold: ri === 0 }) })], ri === 0));
      }
      trs.push(new D.TableRow({ children: cells }));
    }
    this.table(trs, ncols);
  }

  async tekst(tekst, fields, values) {
    const D = this.D;
    const lines = tekst.split(/\r?\n/);
    let i = 0;
    while (i < lines.length) {
      const s = lines[i].trim();
      if (s.startsWith("|")) {
        const block = [];
        while (i < lines.length && lines[i].trim().startsWith("|")) block.push(lines[i++]);
        await this.mdTable(block, fields, values);
        continue;
      }
      i++;
      if (!s) continue;
      const m = TOKEN_FULL_RE.exec(s);
      if (m && fields[m[1]]) { await this.fieldBlock(fields[m[1]], values); continue; }
      if (s.startsWith("#### ")) this.par({ text: s.slice(5), heading: D.HeadingLevel.HEADING_3 });
      else if (s.startsWith("- ")) this.par({ children: this.runs(this.inline(s.slice(2), fields, values)), bullet: { level: 0 } });
      else this.par({ children: this.runs(this.inline(s, fields, values)), indent: /^\d+\.\s/.test(s) ? { left: Math.round(0.6 * CM) } : undefined });
    }
  }

  async onderdeel(st, task) {
    const values = (task && task.values) || {};
    this.par({ text: `Onderdeel ${st.nr} – ${st.code} ${st.titel}`, heading: this.D.HeadingLevel.HEADING_1 });
    for (const sec of st.secties) {
      this.par({ text: `${sec.nr} ${sec.titel}`, heading: this.D.HeadingLevel.HEADING_2 });
      await this.tekst(sec.tekst, Object.fromEntries(sec.velden.map((f) => [f.id, f])), values);
    }
  }

  pageBreak() { this.par({ children: [new this.D.PageBreak()] }); }
}

function newDoc(D, children, toc = false) {
  const heading = (size) => ({ run: { size: size * 2, color: "1F3A5F", bold: true, font: "Calibri" }, paragraph: { spacing: { before: 240, after: 80 } } });
  return new D.Document({
    creator: "BPV Elektro (PWA)",
    features: toc ? { updateFields: true } : undefined,
    styles: {
      default: {
        document: { run: { font: "Calibri", size: 21 } },
        heading1: heading(16), heading2: heading(13), heading3: heading(11),
      },
    },
    sections: [{ properties: { page: { margin: { left: 2.2 * CM, right: 2.2 * CM, top: 2 * CM, bottom: 2 * CM } } }, children }],
  });
}

function cover(D, r, schema, settings) {
  const opl = schema.opleiding || {};
  for (let i = 0; i < 4; i++) r.par({ children: [] });
  r.par({ alignment: D.AlignmentType.CENTER, children: [new D.TextRun({ text: "BPV-verslag", bold: true, size: 56, color: "1F3A5F" })] });
  const sub = [settings.opleiding || opl.naam || "", `Crebo ${settings.crebo || opl.crebo || "25736"} – BBL`, opl.school || "Vista college"];
  r.par({ alignment: D.AlignmentType.CENTER, children: sub.map((t, i) => new D.TextRun({ text: t, size: 26, break: i ? 1 : 0 })) });
  r.par({ children: [] });
  const rows = [
    ["Student", settings.student_naam], ["OV-nummer", settings.ov_nummer], ["Klas", settings.klas],
    ["Leerbedrijf", settings.leerbedrijf],
    ["BPV-begeleider", [settings.begeleider_naam, settings.begeleider_functie].filter(Boolean).join(" – ")],
    ["BPV-periode", settings.bpv_periode], ["Datum", today()],
  ].map(([k, v]) => new D.TableRow({ children: [
    r.cell([new D.Paragraph({ children: [new D.TextRun({ text: k, bold: true })] })]),
    r.cell([new D.Paragraph(v || EMPTY)]),
  ] }));
  r.table(rows, 2);
}

export async function buildTaskDocx(st, task, settings) {
  const D = await lib("docx");
  const r = new Renderer(D);
  r.par({ children: [new D.TextRun({ text: `BPV-verslag – ${settings.student_naam || "student"} – ${settings.leerbedrijf || ""}`, italics: true })] });
  await r.onderdeel(st, task);
  return D.Packer.toBlob(newDoc(D, r.out));
}

export async function buildFullDocx(schema, progress) {
  const D = await lib("docx");
  const r = new Renderer(D);
  const settings = progress.settings || {};
  cover(D, r, schema, settings);
  r.pageBreak();
  r.par({ text: "Inhoudsopgave", heading: D.HeadingLevel.HEADING_1 });
  r.out.push(new D.TableOfContents("Inhoudsopgave", { hyperlink: true, headingStyleRange: "1-2" }));
  r.par({ children: [new D.TextRun({ text: "Rechtsklik hier → Veld bijwerken om de inhoudsopgave te tonen.", italics: true })] });
  const tasks = progress.tasks || {};
  const included = schema.onderdelen.filter((st) => taskHasData(tasks[st.id]));
  if (!included.length) { r.pageBreak(); r.par({ text: "Er zijn nog geen onderdelen ingevuld." }); }
  for (const st of included) {
    r.pageBreak();
    await r.onderdeel(st, tasks[st.id]);
  }
  return D.Packer.toBlob(newDoc(D, r.out, true));
}
