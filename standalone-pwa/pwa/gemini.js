// Port van ha-bpv-addon/gemini.py: Gemini-pakket als tekst en als PDF (pdf-lib + DejaVu, volledig op het apparaat).
import { targetFields } from "./aiimport.js";
import { meta, nenRegels } from "./appdata.js";
import { getFile } from "./store.js";
import { chosenVoorbeeld } from "../static/js/voorbeelden.js";
import { asset, lib } from "./vendor.js";

const valTxt = (v) => {
  if (Array.isArray(v)) {
    if (v.length && v[0] && typeof v[0] === "object") return v.map((r) => Object.values(r).map(String).join(" | ")).join(" / ");
    return v.map(String).join(", ");
  }
  return String(v);
};
const blank = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
const dump = (o) => JSON.stringify(o, null, 1);
const today = () => { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`; };

/** Toepasselijke NEN-regels van de opdracht en van het gekozen voorbeeld, met grenswaarde, voor Gemini. */
function nenTekst(st, task, nen) {
  const vb = chosenVoorbeeld(st, task);
  const regel = (r) => {
    const v = nen[r.id] || {};
    return `- ${r.norm} · ${r.rubriek}: ${r.titel}${r.waarom_hier ? ` (waarom hier: ${r.waarom_hier})` : ""}${v.eis ? ` | Eis: ${v.eis}` : ""}`;
  };
  const opdracht = (st.checklist.toepasselijke_nen || []).map(regel);
  const voorbeeld = vb ? vb.nen_regels.map(regel) : [];
  if (!opdracht.length && !voorbeeld.length) return [];
  return [
    "Verwerk deze normen inhoudelijk en natuurlijk in het verslag, maar alleen waar ze passen bij wat de student echt deed (metingen, veiligheid, beveiligingen, materiaalkeuze). Noem geen norm als er geen aanleiding voor is en verzin geen meetwaarden.",
    "Bij deze opdracht:", ...opdracht,
    ...(voorbeeld.length ? ["Specifiek bij het gekozen praktijkvoorbeeld:", ...voorbeeld] : []),
  ];
}

/** Het door de student gekozen praktijkvoorbeeld als tekstregels (leeg als er geen is gekozen). */
function praktijkvoorbeeld(st, task) {
  const vb = chosenVoorbeeld(st, task);
  if (!vb) return [];
  const s = vb.ideale_setup;
  return [
    "Dit voorbeeld koos de student als richtlijn voor aanpak en vakwoorden. Gebruik alleen details die ook in de klusvragen, foto's of ingevulde velden staan; verzin geen meetwaarden.",
    `Voorbeeld: ${vb.titel}`,
    `Situatie en doel: ${vb.situatie_en_doel}`,
    `Gereedschap & meetinstrumenten: ${s.gereedschap.join("; ")}`,
    `Materialen & componenten: ${s.materialen.join("; ")}`,
    `Documenten & PBM's: ${s.documenten_pbm.join("; ")}`,
    "Stappenplan:", ...vb.stappenplan.map((x) => `${x.stap}. ${x.titel}: ${x.tekst}`),
    "Foto-checklist:", ...vb.foto_checklist.map((x) => `- ${x}`),
  ];
}

const nenMap = async () => Object.fromEntries((await nenRegels().catch(() => ({ regels: [] }))).regels.map((r) => [r.id, r]));

export function buildSections(st, task, settings, nen = {}) {
  const ch = task.checklist || {};
  const values = task.values || {};
  const algemeen = [
    `Onderdeel: ${st.id} – ${st.code} ${st.titel} (BPV-boek p${st.boek_paginas})`,
    `Student: ${settings.student_naam || "[aanvullen]"}`,
    `Opleiding: Eerste monteur elektrotechnische installaties (niveau 3, crebo ${settings.crebo || "25736"}, BBL)`,
    `Leerbedrijf: ${settings.leerbedrijf || "[aanvullen]"}`,
    `BPV-begeleider: ${[settings.begeleider_naam, settings.begeleider_functie].filter(Boolean).join(" – ") || "[aanvullen]"}`,
  ];
  const beantwoord = [];
  const open = [];
  for (const q of st.checklist.vragen) {
    const a = ch[q.id];
    if (blank(a)) open.push((q.nodig ? "* " : "") + q.vraag);
    else beantwoord.push(`V: ${q.vraag}\nA: ${valTxt(a)}`);
  }
  const criteria = st.beoordelingscriteria.map((c) => `- ${c}`);
  const schema = targetFields(st, task).map(([sec, f]) => {
    const item = { veld_id: f.id, sectie: sec.nr, type: f.type, label: f.label };
    if (f.placeholder) item.voorbeeld = f.placeholder;
    if (f.options && f.options.length) item.keuzelijst = f.options;
    if (f.type === "table") {
      const cols = f.columns || [];
      item.kolommen = cols.map((c) => c.label);
      const rows = (f.default_value || []).map((r) => cols.map((c) => r[c.id] ?? ""));
      if (rows.some((r) => r.some(Boolean))) item.voorbeeldrijen_vaste_tekst = rows;
    }
    return item;
  });
  const ingevuld = [];
  for (const sec of st.secties) {
    for (const f of sec.velden) {
      const v = values[f.id];
      if (f.type === "photo" || f.type === "signature" || blank(v)) continue;
      ingevuld.push(`- ${f.id} (${f.label}): ${valTxt(v)}`);
    }
  }
  const fotos = st.checklist.fotos.map((foto) => {
    const v = values[foto.id];
    const o = v && typeof v === "object" ? v : {};
    return { id: foto.id, label: foto.tip || foto.label, file: o.file || null, caption: o.caption || "", toelichting: o.toelichting || "" };
  });
  const voorbeeld = {
    velden: Object.fromEntries(schema.slice(0, 3).map((s) => [s.veld_id, s.type === "table" || s.type === "checkbox_list" ? [] : "…"])),
    fotobijschriften: Object.fromEntries(fotos.filter((f) => f.file).map((f) => [f.id, "…"])),
    ontbrekend: ["…"],
    criteria_check: [{ criterium: st.beoordelingscriteria[0], status: "voldoende", toelichting: "…" }],
  };
  const sjabloon = st.secties.map((s) => `${s.nr} ${s.titel}\n${s.tekst}`).join("\n\n");
  return { algemeen, beantwoord, open, voorbeeldGekozen: praktijkvoorbeeld(st, task), nenNormen: nenTekst(st, task, nen), criteria, h6: (st.h6_codes || []).join(", "),
    competenties: (st.competenties_boek || []).join(", "), schema, ingevuld, fotos, voorbeeld, sjabloon };
}

export async function buildText(st, task, settings) {
  const { master_prompt: MASTER } = await meta();
  const s = buildSections(st, task, settings, await nenMap());
  const fotos = s.fotos.map((f) => `- ${f.id} – ${f.label}: ${f.file ? "foto aanwezig (voeg los toe)" : "GEEN FOTO"}`
    + `${f.caption ? `; bijschrift: ${f.caption}` : ""}${f.toelichting ? `; toelichting: ${f.toelichting}` : ""}`).join("\n");
  const parts = [
    `# MASTER-PROMPT\n${MASTER}`,
    `# 1. ALGEMENE GEGEVENS\n${s.algemeen.join("\n")}`,
    `# 2. KLUSVRAGEN – BEANTWOORD\n${s.beantwoord.join("\n\n") || "(nog niets beantwoord)"}`,
    `# 2b. NOG NIET BEANTWOORD (* = minimaal nodig)\n${s.open.join("\n") || "(alles beantwoord)"}`,
    ...(s.voorbeeldGekozen.length ? [`# 2c. GEKOZEN PRAKTIJKVOORBEELD\n${s.voorbeeldGekozen.join("\n")}`] : []),
    ...(s.nenNormen.length ? [`# 2d. TOEPASSELIJKE NEN-REGELS\n${s.nenNormen.join("\n")}`] : []),
    `# 3. FOTO'S EN TOELICHTING\n${fotos}`,
    `# 4. BEOORDELINGSCRITERIA (BPV-boek)\n${s.criteria.join("\n")}\nH6-competenties: ${s.h6}\nCompetenties uit het boek: ${s.competenties}`,
    `# 5. AL INGEVULD (niet overschrijven)\n${s.ingevuld.join("\n") || "(nog niets)"}`,
    `# 6. JSON-DOELSCHEMA – IN TE VULLEN VELDEN\n\`\`\`json\n${dump(s.schema)}\n\`\`\``,
    `# 7. VOORBEELD VAN DE ANTWOORDVORM\n\`\`\`json\n${dump(s.voorbeeld)}\n\`\`\``,
    `# 8. SJABLOONTEKST VAN HET VERSLAG (context, {{veld_id}} = in te vullen)\n${s.sjabloon}`,
  ];
  return `${parts.join("\n\n")}\n`;
}

// ---------------- PDF ----------------
const MM = 72 / 25.4;
const A4 = [210, 297];
const MARGIN = { l: 15, r: 15, t: 12, b: 15 };

/** Minimale fpdf-achtige layout (mm, y van boven naar beneden) bovenop pdf-lib. */
class Layout {
  constructor(PDFLib, doc, fonts, headerText) {
    this.L = PDFLib;
    this.doc = doc;
    this.fonts = fonts;
    this.headerText = headerText;
    this.width = A4[0] - MARGIN.l - MARGIN.r;
    this.page = null;
    this.y = 0;
  }

  addPage() {
    this.page = this.doc.addPage([A4[0] * MM, A4[1] * MM]);
    this.y = MARGIN.t;
    this.line(this.headerText, { font: "dv", size: 8, color: [120, 120, 120], align: "R", lh: 5 });
    this.y += 5;
  }

  ensure(h) {
    if (!this.page || this.y + h > A4[1] - MARGIN.b) { this.addPage(); return true; }
    return false;
  }

  ln(h) { this.y += h; }

  rgb([r, g, b]) { return this.L.rgb(r / 255, g / 255, b / 255); }

  /** Eén regel tekst in een 'cel' van hoogte lh op this.y (zonder y te verplaatsen). */
  line(txt, { font, size, color = [0, 0, 0], align = "L", lh, x = MARGIN.l, width = this.width }) {
    const f = this.fonts[font];
    const w = f.widthOfTextAtSize(txt, size) / MM;
    const tx = align === "R" ? x + width - w : align === "C" ? x + (width - w) / 2 : x;
    const baseline = this.y + lh / 2 + (size * 0.35) / MM;
    if (txt) this.page.drawText(txt, { x: tx * MM, y: (A4[1] - baseline) * MM, size, font: f, color: this.rgb(color) });
  }

  wrap(txt, font, size, width, charWrap) {
    const f = this.fonts[font];
    const fits = (s) => f.widthOfTextAtSize(s, size) / MM <= width;
    const out = [];
    for (const para of String(txt).replace(/\r/g, "").replace(/\t/g, "    ").split("\n")) {
      if (charWrap) {
        let cur = "";
        for (const ch of para) {
          if (fits(cur + ch)) cur += ch; else { out.push(cur); cur = ch; }
        }
        out.push(cur);
        continue;
      }
      let cur = "";
      for (const word of para.split(/(?<=\s)/)) {
        if (fits(cur + word)) { cur += word; continue; }
        if (cur) out.push(cur.trimEnd());
        cur = "";
        let rest = word;
        while (!fits(rest.trimEnd()) && rest.length > 1) { // woord langer dan de regel: op teken breken
          let n = rest.length - 1;
          while (n > 1 && !fits(rest.slice(0, n))) n--;
          out.push(rest.slice(0, n));
          rest = rest.slice(n);
        }
        cur = rest;
      }
      out.push(cur.trimEnd());
    }
    return out;
  }

  /** fpdf multi_cell(0, lh, txt) met optioneel kader + vulling (box: {fill:[r,g,b], pad}). */
  multi(txt, { font = "dv", size = 10, lh = 4.6, color = [0, 0, 0], charWrap = false, box = null } = {}) {
    const pad = box ? box.pad : 0;
    const lines = this.wrap(txt, font, size, this.width - 2 * pad, charWrap);
    const border = this.rgb([0, 0, 0]);
    const seg = (y0, y1, top, bottom) => {
      if (!box) return;
      const x0 = MARGIN.l * MM;
      const x1 = (MARGIN.l + this.width) * MM;
      const Y = (y) => (A4[1] - y) * MM;
      const opts = { thickness: 0.2 * MM, color: border };
      this.page.drawLine({ start: { x: x0, y: Y(y0) }, end: { x: x0, y: Y(y1) }, ...opts });
      this.page.drawLine({ start: { x: x1, y: Y(y0) }, end: { x: x1, y: Y(y1) }, ...opts });
      if (top) this.page.drawLine({ start: { x: x0, y: Y(y0) }, end: { x: x1, y: Y(y0) }, ...opts });
      if (bottom) this.page.drawLine({ start: { x: x0, y: Y(y1) }, end: { x: x1, y: Y(y1) }, ...opts });
    };
    const fillRow = (h) => {
      if (box) this.page.drawRectangle({ x: MARGIN.l * MM, y: (A4[1] - this.y - h) * MM, width: this.width * MM, height: h * MM, color: this.rgb(box.fill) });
    };
    if (box) { this.ensure(pad + lh); fillRow(pad); }
    let segStart = this.y;
    let first = true;
    if (box) this.y += pad;
    for (const l of lines) {
      if (this.y + lh > A4[1] - MARGIN.b) {
        seg(segStart, this.y, first, false);
        first = false;
        this.addPage();
        segStart = this.y;
      } else if (!this.page) this.addPage();
      fillRow(lh);
      this.line(l, { font, size, color, lh, x: MARGIN.l + pad, width: this.width - 2 * pad });
      this.y += lh;
    }
    if (box) { fillRow(pad); this.y += pad; seg(segStart, this.y, first, true); }
  }

  heading(txt, size = 13) {
    this.ln(2);
    this.multi(txt, { font: "dvb", size, lh: 6.5, color: [31, 58, 95] });
  }

  p(txt, size = 10, mono = false) {
    this.multi(txt, { font: mono ? "mono" : "dv", size, lh: mono ? 3.9 : 4.6, charWrap: mono });
  }

  async image(bytes, maxH) {
    const img = await this.doc.embedJpg(bytes);
    const w = Math.min(this.width, (maxH * img.width) / img.height);
    const h = (w * img.height) / img.width;
    if (this.y + h + 22 > A4[1] - MARGIN.b) this.addPage();
    this.page.drawImage(img, { x: (MARGIN.l + (this.width - w) / 2) * MM, y: (A4[1] - this.y - h) * MM, width: w * MM, height: h * MM });
    this.y += h;
  }

  footers() {
    const pages = this.doc.getPages();
    pages.forEach((page, i) => {
      this.page = page;
      this.y = A4[1] - 12;
      this.line(`Pagina ${i + 1}/${pages.length}`, { font: "dv", size: 8, color: [120, 120, 120], align: "C", lh: 6 });
    });
  }
}

export async function buildPdf(st, task, settings) {
  const [PDFLib, fontkit, m, dv, dvb, mono] = await Promise.all([lib("PDFLib"), lib("fontkit"), meta(),
    asset("./fonts/DejaVuSans.ttf"), asset("./fonts/DejaVuSans-Bold.ttf"), asset("./fonts/DejaVuSansMono.ttf")]);
  const s = buildSections(st, task, settings, await nenMap());
  const doc = await PDFLib.PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${st.id} voor Gemini`);
  doc.setCreator("BPV Elektro (PWA)");
  const fonts = {
    dv: await doc.embedFont(dv, { subset: true }),
    dvb: await doc.embedFont(dvb, { subset: true }),
    mono: await doc.embedFont(mono, { subset: true }),
  };
  const pdf = new Layout(PDFLib, doc, fonts, `Gemini-pakket ${st.id} · ${st.korte_titel} · ${today()}`);
  pdf.addPage();

  pdf.heading(`${st.id} – ${st.titel}`, 15);
  pdf.p("Stuur dit hele PDF-bestand naar Gemini en typ alleen: \"Voer de master-prompt uit dit document uit.\" "
    + "Plak het antwoord daarna in de app (Verslag → Stap 2: Plak Gemini-antwoord).", 9);
  pdf.heading("MASTER-PROMPT");
  pdf.multi(m.master_prompt, { size: 9, lh: 4.4, box: { fill: [240, 244, 250], pad: 2 } });

  pdf.heading("1. Algemene gegevens");
  pdf.p(s.algemeen.join("\n"));
  pdf.heading("2. Klusvragen – beantwoord");
  for (const qa of s.beantwoord.length ? s.beantwoord : ["(nog niets beantwoord)"]) {
    const i = qa.indexOf("\nA: ");
    const q = i >= 0 ? qa.slice(0, i) : qa;
    const a = i >= 0 ? qa.slice(i + 4) : "";
    pdf.multi(q.replace(/^V: /, ""), { font: "dvb", size: 10, lh: 4.6 });
    pdf.p(a);
    pdf.ln(1);
  }
  if (s.open.length) {
    pdf.heading("2b. Nog niet beantwoord (* = minimaal nodig)", 11);
    pdf.p(s.open.join("\n"));
  }
  if (s.voorbeeldGekozen.length) {
    pdf.heading("2c. Gekozen praktijkvoorbeeld", 11);
    pdf.p(s.voorbeeldGekozen.join("\n"));
  }
  if (s.nenNormen.length) {
    pdf.heading("2d. Toepasselijke NEN-regels", 11);
    pdf.p(s.nenNormen.join("\n"));
  }
  pdf.heading("4. Beoordelingscriteria (BPV-boek) en competenties");
  pdf.p(s.criteria.join("\n"));
  pdf.p(`H6-competenties: ${s.h6}\nCompetenties uit het boek: ${s.competenties}`);
  pdf.heading("5. Al ingevuld (niet overschrijven)");
  pdf.p(s.ingevuld.join("\n") || "(nog niets)");
  pdf.heading("6. JSON-doelschema – in te vullen velden");
  pdf.p(dump(s.schema), 7, true);
  pdf.heading("7. Voorbeeld van de antwoordvorm");
  pdf.p(dump(s.voorbeeld), 7, true);

  pdf.addPage();
  pdf.heading("3. Foto's met toelichting");
  for (const f of s.fotos) {
    const blob = f.file ? await getFile(f.file) : null;
    let ok = false;
    if (blob) {
      try { await pdf.image(new Uint8Array(await blob.arrayBuffer()), 105); ok = true; } catch (err) { console.warn("Foto niet in PDF", f.file, err); }
    }
    if (!ok) pdf.ensure(20);
    pdf.multi(`${f.id} – ${f.label}${ok ? "" : "  (GEEN FOTO)"}`, { font: "dvb", size: 10, lh: 4.8 });
    pdf.p(`Bijschrift: ${f.caption || "–"}\nToelichting (wat/hoe/waarom): ${f.toelichting || "–"}`, 9);
    pdf.ln(4);
  }

  pdf.heading("8. Sjabloontekst van het verslag (context)");
  pdf.p(s.sjabloon.replaceAll("**", ""), 8);
  pdf.footers();
  return new Blob([await doc.save()], { type: "application/pdf" });
}
