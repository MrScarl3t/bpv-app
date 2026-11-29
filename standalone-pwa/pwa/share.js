// Bestand opslaan/delen op Android en iOS: Web Share API met bestanden (→ Bestanden, Downloads, Gemini, Drive…),
// anders een gewone download. iOS staat delen alleen direct na een tik toe: duurt het maken langer,
// dan verschijnt een knop "Opslaan / delen" die een nieuwe tik oplevert.
import { h } from "../static/js/dom.js";

const mobile = () => !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "downloaded";
}

async function tryShare(file) {
  try {
    await navigator.share({ files: [file], title: file.name });
    return "shared";
  } catch (err) {
    if (err && err.name === "AbortError") return "cancelled";
    if (err && err.name === "NotAllowedError") return "need-tap";
    console.warn("Delen niet gelukt, val terug op download", err);
    return null;
  }
}

function tapToSave(file, blob) {
  return new Promise((resolve) => {
    const close = (r) => { back.remove(); resolve(r); };
    const back = h("div", { class: "modal-backdrop" }, h("div", { class: "modal", role: "dialog", "aria-modal": "true" },
      h("div", { class: "modal-icon" }, "📦"),
      h("h2", {}, "Bestand klaar"),
      h("p", {}, file.name),
      h("button", { class: "btn btn-primary block", type: "button", onclick: async () => {
        const r = await tryShare(file);
        close(r && r !== "need-tap" ? r : download(blob, file.name));
      } }, "📤 Opslaan / delen"),
      h("button", { class: "btn btn-ghost block", type: "button", onclick: () => close(download(blob, file.name)) }, "⬇️ Gewone download"),
      h("button", { class: "btn btn-ghost block", type: "button", onclick: () => close("cancelled") }, "Annuleren")));
    document.body.append(back);
  });
}

/** → "shared" | "downloaded" | "cancelled" */
export async function saveBlob(blob, filename, { share = true } = {}) {
  const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
  if (share && mobile() && navigator.canShare && navigator.canShare({ files: [file] })) {
    const r = await tryShare(file);
    if (r === "need-tap") return tapToSave(file, blob);
    if (r) return r;
  }
  return download(blob, filename);
}
