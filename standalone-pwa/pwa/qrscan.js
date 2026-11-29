// QR-code scannen met de camera (iOS Safari én Android Chrome), volledig offline met de lokaal gebundelde jsQR.
// Valt terug op een foto van de QR als de camera niet beschikbaar is of geen toestemming krijgt.
import { h } from "../static/js/dom.js";
import { lib } from "./vendor.js";

const MAX_SIDE = 800; // kleiner = sneller decoderen; QR's van een pc-scherm blijven goed leesbaar

function decodeFrame(jsQR, source, w, h0, canvas) {
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h0));
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h0 * scale));
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  const img = g.getImageData(0, 0, canvas.width, canvas.height);
  const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
  return code && code.data ? code.data : null;
}

/** QR uit een afbeelding (File/Blob) → tekst of null. */
export async function decodeImage(blob) {
  const jsQR = await lib("jsQR");
  const bmp = await createImageBitmap(blob);
  try { return decodeFrame(jsQR, bmp, bmp.width, bmp.height, document.createElement("canvas")); } finally { bmp.close && bmp.close(); }
}

/** Opent de scanner. → Promise<string|null> (null = geannuleerd). */
export function scanQr({ titel = "📷 Scan QR-code", uitleg = "Richt de camera op de QR-code op je pc-scherm." } = {}) {
  return new Promise((resolve) => {
    let stream = null;
    let timer = null;
    let finished = false;
    const canvas = document.createElement("canvas");
    const video = h("video", { class: "qr-video", playsinline: true, muted: true, autoplay: true });
    video.setAttribute("playsinline", ""); // iOS: niet schermvullend afspelen
    const msg = h("p", { class: "small muted" }, uitleg);
    const file = h("input", { type: "file", accept: "image/*", hidden: true });
    const finish = (val) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
      back.remove();
      resolve(val);
    };
    file.addEventListener("change", async () => {
      const f = file.files[0];
      file.value = "";
      if (!f) return;
      try {
        const txt = await decodeImage(f);
        if (txt) finish(txt); else msg.textContent = "Geen QR-code gevonden op deze foto. Probeer het opnieuw.";
      } catch (err) { msg.textContent = `Foto niet leesbaar: ${err.message}`; }
    });
    const back = h("div", { class: "modal-backdrop" }, h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": "QR-scanner" },
      h("h2", {}, titel), video, msg,
      h("button", { class: "btn btn-ghost block", type: "button", onclick: () => file.click() }, "🖼️ Foto van de QR kiezen"),
      file,
      h("button", { class: "btn btn-ghost block", type: "button", onclick: () => finish(null) }, "Annuleren")));
    document.body.append(back);

    (async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        video.hidden = true;
        msg.textContent = "Camera niet beschikbaar in deze browser. Kies een foto van de QR-code.";
        return;
      }
      try {
        const jsQR = await lib("jsQR");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (finished) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        const tick = () => {
          if (finished) return;
          if (video.readyState >= 2 && video.videoWidth) {
            const txt = decodeFrame(jsQR, video, video.videoWidth, video.videoHeight, canvas);
            if (txt) { finish(txt); return; }
          }
          timer = setTimeout(tick, 150);
        };
        tick();
      } catch (err) {
        video.hidden = true;
        msg.textContent = `Camera niet gestart (${err.name === "NotAllowedError" ? "geen toestemming" : err.message}). Kies een foto van de QR-code.`;
      }
    })();
  });
}
