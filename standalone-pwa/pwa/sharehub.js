// "📱 Deel app & QR": de telefoon als deel-hub, zonder laptop of internet.
//   - QR-codes op het scherm: installatie via de laptop-hotspot (start_hotspot_install.py) en de Git-koppeling.
//   - De volledige app (uit de Service Worker-cache) of het CA-certificaat delen via AirDrop / Quick Share / WhatsApp.
//   - Een ontvangen app-pakket (.zip) installeren: eerst verplicht een .zip-back-up (updater.installPackage).
import { h, toast } from "../static/js/dom.js";
import { meta } from "./appdata.js";
import { saveBlob } from "./share.js";
import { appPackage, getConfig, gitPayload, installPackage } from "./updater.js";
import { lib } from "./vendor.js";

export const HOTSPOT_INSTALL_URL = "https://192.168.137.1:8443/install"; // start_hotspot_install.py
export const SHARE_HASH = "#/delen";
const CA_PATH = "./data/BPV-Elektro-CA.crt"; // build_pwa.CA_IN_APP
const CA_NAME = "BPV-Elektro-CA.crt";

/** QR-code als canvas (zwart op wit, met stille zone), volledig offline via vendor/qrcode.js. */
export async function qrCanvas(text, label) {
  const qrcode = await lib("qrcode");
  qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
  const qr = qrcode(0, "M");
  qr.addData(String(text), "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const cell = Math.max(4, Math.floor(320 / (n + 8)));
  const size = (n + 8) * cell;
  const c = h("canvas", { class: "qr-canvas", width: size, height: size, role: "img", "aria-label": label });
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, size, size);
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) g.fillRect((col + 4) * cell, (r + 4) * cell, cell, cell);
  return c;
}

const topbar = () => h("header", { class: "topbar" },
  h("a", { class: "icon-btn", href: "#/", "aria-label": "Terug" }, "←"),
  h("div", { class: "topbar-title" }, "📱 Deel app & QR"));

async function qrBox(kind, text, label) {
  const box = h("div", { class: "qr-box", "data-qr": kind });
  box.replaceChildren(await qrCanvas(text, label));
  return box;
}

async function gitCard() {
  const cfg = await getConfig();
  const box = await qrBox("git", gitPayload(cfg), "Git-koppel-QR");
  const withToken = h("input", { type: "checkbox", name: "qr_token", onchange: async () => {
    box.replaceChildren(await qrCanvas(gitPayload(cfg, withToken.checked ? cfg.token : ""), "Git-koppel-QR"));
    warn.hidden = !withToken.checked;
  } });
  const warn = h("p", { class: "small danger", hidden: true },
    "Deze QR bevat nu je token. Laat hem alleen scannen door je eigen telefoon en maak er geen foto of screenshot van.");
  return h("section", { class: "card" },
    h("h3", {}, "🔗 Git-koppel-QR"),
    h("p", { class: "small muted" }, `Scan op de andere telefoon met 📷 Scan update-QR: ${cfg.repo || "–"} · ${cfg.branch || "main"}.`),
    box,
    cfg.token ? h("label", { class: "row gap small" }, withToken, "Read-only token meenemen") : null,
    warn);
}

export async function renderShareHub(ctx) {
  const m = await meta().catch(() => ({}));
  const versie = String(m.versie || "").replace(/-pwa$/, "");
  const busy = async (btn, work) => {
    btn.disabled = true;
    try { await work(); } catch (err) { toast(err.message, 7000); } finally { btn.disabled = false; }
  };
  const shareApp = h("button", { class: "btn btn-primary block", type: "button", onclick: () => busy(shareApp, async () => {
    toast("App-pakket maken…", 3000);
    const pkg = await appPackage();
    await saveBlob(pkg.blob, `bpv-app-update-v${pkg.versie}.zip`);
  }) }, `📤 Deel volledige app (bpv-app-update-v${versie}.zip)`);
  const shareCa = h("button", { class: "btn btn-secondary block", type: "button", onclick: () => busy(shareCa, async () => {
    const r = await fetch(CA_PATH);
    if (!r.ok) throw new Error("Er zit geen certificaat in deze app-versie (bouw de app met start_hotspot_install.bat)");
    await saveBlob(new Blob([await r.arrayBuffer()], { type: "application/x-x509-ca-cert" }), CA_NAME);
  }) }, `🔐 Deel CA-certificaat (${CA_NAME})`);
  const file = h("input", { type: "file", accept: ".zip,application/zip", hidden: true });
  const install = h("button", { class: "btn btn-primary block", type: "button", onclick: () => file.click() }, "📥 Installeer app-pakket (.zip)");
  file.addEventListener("change", () => {
    const f = file.files[0];
    file.value = "";
    if (f) busy(install, () => installPackage(f));
  });

  ctx.app.replaceChildren(topbar(), h("main", { class: "container" },
    h("section", { class: "card" },
      h("h3", {}, "📶 Installatie-QR (laptop-hotspot)"),
      h("p", { class: "small muted" }, "Laptop: start_hotspot_install.bat. Andere telefoon: eerst verbinden met de wifi BPV-Elektro (QR 1 op het laptopscherm), dan deze QR scannen met de camera."),
      await qrBox("install", HOTSPOT_INSTALL_URL, "Installatie-QR"),
      h("p", { class: "small qr-text" }, HOTSPOT_INSTALL_URL)),
    await gitCard(),
    h("section", { class: "card" },
      h("h3", {}, "📤 Offline delen"),
      h("p", { class: "small muted" }, "Via AirDrop, Quick Share of WhatsApp, zonder laptop of internet. Lukt delen niet direct, dan komt het bestand in Downloads: deel het van daaruit. De andere telefoon heeft de app al nodig om het pakket te installeren."),
      shareApp, shareCa),
    h("section", { class: "card" },
      h("h3", {}, "📥 Ontvangen app-pakket"),
      h("p", { class: "small muted" }, "Alleen een ondertekend BPV-pakket wordt geïnstalleerd. Eerst wordt automatisch een volledige back-up (.zip) gemaakt van je voortgang, foto's en handtekeningen."),
      install, file),
    h("footer", { class: "app-footer small muted" }, `BPV Elektro v${m.versie || "?"}`)));
  window.scrollTo(0, 0);
}

/** Kaart onder Instellingen. */
export function shareCard() {
  return h("section", { class: "card" },
    h("h3", {}, "📱 Deel app & QR"),
    h("p", { class: "small muted" }, "QR-codes voor een andere telefoon, de app of het certificaat offline delen, of een ontvangen app-pakket installeren."),
    h("a", { class: "btn btn-secondary block", href: SHARE_HASH }, "📱 Deel app & QR"));
}
