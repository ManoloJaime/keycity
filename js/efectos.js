// Efectos para la videollamada. Se descargan solo la primera vez que alguien los activa.
//  · Reducción de ruido: RNNoise (filtro de ruido de código abierto de Xiph), vía @sapphi-red/web-noise-suppressor (MIT). ~150 KB.
//  · Fondo desenfocado: MediaPipe Selfie Segmentation de Google (Apache-2.0), que separa a la persona de su fondo. ~6 MB.
//    Si el equipo trae desenfoque propio (algunas computadoras con Windows o ChromeOS), se usa ese, que no gasta nada.
const NS = "https://cdn.jsdelivr.net/npm/@sapphi-red/web-noise-suppressor@0.4.2/dist/";
const SS = "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1675465747/";

// ---------- Reducción de ruido ----------
let rnnoiseWasm = null, workletUrl = null;
export async function noiseFilter(rawTrack) {
  const { loadRnnoise, RnnoiseWorkletNode } = await import(NS + "index.js");
  const ctx = new AudioContext({ sampleRate: 48000 }); // RNNoise trabaja a 48 kHz
  // El procesador se descarga con fetch y se carga desde memoria: funciona igual en todos los navegadores
  workletUrl ??= fetch(NS + "rnnoise/workletProcessor.js")
    .then(r => { if (!r.ok) throw new Error("No se pudo descargar el filtro de ruido"); return r.text(); })
    .then(code => URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
  await ctx.audioWorklet.addModule(await workletUrl);
  rnnoiseWasm ??= loadRnnoise({ url: NS + "rnnoise.wasm", simdUrl: NS + "rnnoise_simd.wasm" });
  const node = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary: await rnnoiseWasm });
  const src = ctx.createMediaStreamSource(new MediaStream([rawTrack]));
  const dest = ctx.createMediaStreamDestination();
  src.connect(node).connect(dest);
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  const track = dest.stream.getAudioTracks()[0];
  return {
    track,
    stop() { track.stop(); src.disconnect(); node.destroy(); ctx.close().catch(() => {}); }
  };
}

// ---------- Video: fondo desenfocado y decoraciones ----------
// Todo se dibuja en un lienzo (canvas) y de ahí sale el video que se envía, así que los demás ven lo mismo que tú.
let ssScript = null;
const loadScript = src => new Promise((ok, fail) => {
  const s = document.createElement("script");
  s.src = src;
  s.crossOrigin = "anonymous";
  s.onload = ok;
  s.onerror = () => fail(new Error("No se pudo descargar " + src));
  document.head.append(s);
});
const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// ¿El navegador sabe desenfocar en el lienzo? (Chrome, Edge y Firefox sí; Safari no siempre)
const CAN_FILTER = (() => {
  const g = canvas(1, 1).getContext("2d");
  if (!("filter" in g)) return false;
  g.filter = "blur(2px)";
  return g.filter === "blur(2px)";
})();
const IS_PHONE = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;

// Desenfoque por pasos para navegadores sin filtro: achicar y agrandar de a poco deja un difuminado suave
function stepBlur(src, W, H, levels, pool) {
  let cur = src, w = W, h = H;
  for (let i = 0; i < levels; i++) {
    w = Math.max(2, w >> 1); h = Math.max(2, h >> 1);
    const c = pool[i] ??= canvas(w, h);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(cur, 0, 0, w, h);
    cur = c;
  }
  return cur; // se agranda al dibujarlo con suavizado
}

// opts: { blur: true/false, overlay: ver drawOverlay }
export async function videoPipeline(rawTrack, opts = {}) {
  let overlay = opts.overlay || {};
  let native = false;

  // Desenfoque propio del equipo (algunas computadoras con Windows o ChromeOS): no gasta nada
  if (opts.blur) {
    const caps = rawTrack.getCapabilities?.() || {};
    if (Array.isArray(caps.backgroundBlur) && caps.backgroundBlur.includes(true)) {
      try { await rawTrack.applyConstraints({ advanced: [{ backgroundBlur: true }] }); native = true; } catch (e) { /* MediaPipe */ }
    }
  }
  const useSeg = opts.blur && !native;

  const { width: W = 640, height: H = 360 } = rawTrack.getSettings();
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([rawTrack]);
  await video.play().catch(() => {});

  const out = canvas(W, H), ctx = out.getContext("2d");
  // El fondo borroso y la silueta se trabajan en chico (la mitad, o la cuarta parte en 720p):
  // como van borrosos, no se nota y cuesta mucho menos
  const k = W > 960 ? 4 : 2;
  const hw = Math.round(W / k), hh = Math.round(H / k);
  // La silueta se calcula sobre una copia chica del cuadro (el modelo trabaja a 256 px de todos modos)
  const segIn = document.createElement("canvas");
  segIn.width = 320; segIn.height = Math.round(320 * H / W);
  const segx = segIn.getContext("2d");
  const bg = canvas(hw, hh), bgx = bg.getContext("2d");           // fondo borroso (a media resolución)
  let maskA = canvas(hw, hh), maskB = canvas(hw, hh);               // silueta suavizada en el tiempo
  const soft = canvas(hw, hh), softx = soft.getContext("2d");        // silueta con bordes difuminados
  const pool = [], poolMask = [];

  // La silueta se calcula unas 8 veces por segundo (es lo que más cuesta); el video se dibuja en cada cuadro
  // usando la última silueta. Así el desenfoque gasta mucho menos sin que se note.
  let haveMask = false;
  function updateMask(mask) {
    // 1) Silueta: mezcla 60 % la nueva y 40 % la anterior para que el contorno no tiemble
    const mx = maskB.getContext("2d");
    mx.globalCompositeOperation = "copy"; mx.globalAlpha = haveMask ? 0.4 : 0; mx.drawImage(maskA, 0, 0);
    mx.globalCompositeOperation = "lighter"; mx.globalAlpha = haveMask ? 0.6 : 1; mx.drawImage(mask, 0, 0, hw, hh);
    mx.globalAlpha = 1;
    [maskA, maskB] = [maskB, maskA];
    // 2) Bordes suaves
    softx.globalCompositeOperation = "copy";
    if (CAN_FILTER) { softx.filter = `blur(${6 / k}px)`; softx.drawImage(maskA, 0, 0); softx.filter = "none"; }
    else softx.drawImage(stepBlur(maskA, hw, hh, 1, poolMask), 0, 0, hw, hh);
    haveMask = true;
  }
  function compose(frame, withMask) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (withMask && haveMask) {
      // 3) Fondo borroso
      if (CAN_FILTER) { bgx.filter = `blur(${20 / k}px)`; bgx.drawImage(frame, -24 / k, -24 / k, hw + 48 / k, hh + 48 / k); bgx.filter = "none"; }
      else bgx.drawImage(stepBlur(frame, W, H, 4, pool), 0, 0, hw, hh);
      // 4) Persona nítida encima del fondo borroso
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(soft, 0, 0, W, H);
      ctx.globalCompositeOperation = "source-in";
      ctx.drawImage(frame, 0, 0, W, H);
      ctx.globalCompositeOperation = "destination-over";
      ctx.drawImage(bg, 0, 0, W, H);
    } else {
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(frame, 0, 0, W, H);
    }
    ctx.restore();
    drawOverlay(ctx, W, H, performance.now() / 1000, overlay);
  }

  let seg = null;
  if (useSeg) {
    ssScript ??= loadScript(SS + "selfie_segmentation.js");
    await ssScript;
    seg = new window.SelfieSegmentation({ locateFile: f => SS + f });
    // En computadora, el modelo preciso; en celular, el rápido
    seg.setOptions({ modelSelection: IS_PHONE ? 1 : 0 });
    seg.onResults(r => { updateMask(r.segmentationMask); compose(video, true); });
    await seg.initialize();
  }

  // Con desenfoque: un cuadro por cada cuadro de la cámara; la silueta, cada ~120 ms.
  // Sin desenfoque: 15 por segundo (para animar las decoraciones).
  const SEG_MS = 120;
  let stopped = false, busy = false, anim = 0, lastSeg = 0;
  if (seg) {
    const next = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(frame) : setTimeout(frame, 66));
    async function frame() {
      if (stopped) return;
      if (video.readyState >= 2) {
        const now = performance.now();
        if (!busy && now - lastSeg >= SEG_MS) {
          busy = true;
          lastSeg = now;
          try {
            segx.drawImage(video, 0, 0, segIn.width, segIn.height);
            await seg.send({ image: segIn });
          } catch (e) { /* cuadro perdido */ }
          busy = false;
        } else if (!busy) compose(video, true);
      }
      next();
    }
    next();
  } else {
    anim = setInterval(() => { if (video.readyState >= 2) compose(video, false); }, 66);
  }

  const track = out.captureStream(15).getVideoTracks()[0];
  return {
    track,
    native,
    blur: !!opts.blur,
    setOverlay(o) { overlay = o || {}; },
    stop() {
      stopped = true;
      clearInterval(anim);
      track.stop();
      video.srcObject = null;
      seg?.close().catch(() => {});
      if (native) rawTrack.applyConstraints({ advanced: [{ backgroundBlur: false }] }).catch(() => {});
    }
  };
}

// ---------- Decoraciones (dibujadas con código: texto animado, figuras propias e imágenes del profe) ----------
// Posiciones en fracciones del cuadro (0 a 1, del centro de cada elemento) y tamaño como factor (1 = normal).
// o = { text, anim, tx, ty, ts, sticker, sx, sy, ss, images: [{ id, img, x, y, s }] }
export const hasOverlay = o => !!(o && ((o.text && o.text.trim()) || o.sticker || o.images?.length));

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function drawOverlay(g, W, H, t, o) {
  if (!hasOverlay(o)) return;
  g.save();
  for (const im of o.images || []) drawImageDeco(g, W, H, im, t);
  if (o.sticker) drawSticker(g, W, H, t, o.sticker, o);
  if (o.text && o.text.trim()) drawBanner(g, W, H, t, o.text.trim().slice(0, 30), o);
  g.restore();
}

// Tamaños de cada elemento en pixeles del cuadro (los usa el dibujo y el editor de arrastre)
const textSize = (H, o) => Math.round(H * 0.095 * (o.ts || 1));
let measureCtx = null;
function bannerBox(W, H, text, o) {
  const size = textSize(H, o);
  measureCtx ??= document.createElement("canvas").getContext("2d");
  measureCtx.font = `800 ${size}px "Baloo 2", "Nunito", system-ui, sans-serif`;
  const tw = measureCtx.measureText(text).width;
  return { size, bw: tw + size * 1.2, bh: size * 1.45 };
}
const stickerSize = (H, o) => H * 0.34 * (o.ss || 1);
function imageBox(H, im) {
  const h = H * 0.3 * (im.s || 1);
  const iw = im.img?.naturalWidth || im.img?.width || 0, ih = im.img?.naturalHeight || im.img?.height || 0;
  const ar = iw && ih ? iw / ih : 1;
  return { w: h * ar, h };
}

// Cajas de cada elemento, en fracciones del cuadro: para poder arrastrarlos sobre el video
export function overlayBoxes(o, W, H) {
  const out = [];
  if (!hasOverlay(o)) return out;
  for (const im of o.images || []) {
    const { w, h } = imageBox(H, im);
    out.push({ kind: "img", id: im.id, cx: im.x, cy: im.y, w: w / W, h: h / H });
  }
  if (o.sticker) { const s = stickerSize(H, o); out.push({ kind: "sticker", cx: o.sx, cy: o.sy, w: s / W, h: s / H }); }
  if (o.text && o.text.trim()) {
    const { bw, bh } = bannerBox(W, H, o.text.trim().slice(0, 30), o);
    // Al deslizar, el texto cruza todo el ancho: solo se mueve hacia arriba o abajo
    out.push(o.anim === "slide" ? { kind: "text", cx: 0.5, cy: o.ty, w: 1, h: bh / H, onlyY: true }
                                : { kind: "text", cx: o.tx, cy: o.ty, w: bw / W, h: bh / H });
  }
  return out;
}

// GIF animado ya separado en cuadros: { frames: [{ bmp, end }], total } (end y total en milisegundos)
function gifFrame(a, t) {
  const ms = (t * 1000) % a.total;
  let lo = 0, hi = a.frames.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (a.frames[mid].end > ms) hi = mid; else lo = mid + 1; }
  return a.frames[lo].bmp;
}

function drawImageDeco(g, W, H, im, t) {
  const src = im.img?.frames ? gifFrame(im.img, t) : im.img;
  if (!src || (src.complete === false) || !(src.naturalWidth || src.width)) return;
  const { w, h } = imageBox(H, im);
  g.save();
  g.shadowColor = "rgba(0,0,0,.3)"; g.shadowBlur = h * 0.05; g.shadowOffsetY = h * 0.02;
  g.drawImage(src, im.x * W - w / 2, im.y * H - h / 2, w, h);
  g.restore();
}

function drawBanner(g, W, H, t, text, o) {
  const anim = o.anim || "bounce";
  const { size, bw, bh } = bannerBox(W, H, text, o);
  g.font = `800 ${size}px "Baloo 2", "Nunito", system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  let cx = (o.tx ?? 0.5) * W, cy = (o.ty ?? 0.12) * H;
  let scale = 1;
  if (anim === "bounce") { cy += Math.sin(t * 4) * H * 0.012; scale = 1 + Math.sin(t * 4) * 0.03; }
  if (anim === "slide") { const span = W + bw; cx = W + bw / 2 - ((t * W * 0.22) % span); }
  g.save();
  g.translate(cx, cy);
  g.scale(scale, scale);
  g.shadowColor = "rgba(0,0,0,.35)"; g.shadowBlur = size * 0.4; g.shadowOffsetY = size * 0.08;
  roundRect(g, -bw / 2, -bh / 2, bw, bh, bh / 2);
  g.fillStyle = "rgba(31, 41, 76, .82)";
  g.fill();
  g.shadowColor = "transparent";
  if (anim === "glow") {
    const x = ((t * 0.6) % 1.6 - 0.3) * bw - bw / 2;
    const grad = g.createLinearGradient(x - bw * 0.3, 0, x + bw * 0.3, 0);
    grad.addColorStop(0, "#ffc928"); grad.addColorStop(0.5, "#ffffff"); grad.addColorStop(1, "#ffc928");
    g.fillStyle = grad;
  } else g.fillStyle = "#ffc928";
  g.fillText(text, 0, size * 0.04);
  g.restore();
}

function drawSticker(g, W, H, t, kind, o) {
  const s = stickerSize(H, o);
  g.save();
  g.translate((o.sx ?? 0.85) * W, (o.sy ?? 0.78) * H);
  if (kind === "bear") drawBear(g, s, t);
  if (kind === "stars") drawStars(g, s, t);
  if (kind === "balloons") drawBalloons(g, s, t);
  g.restore();
}

function circle(g, x, y, r, fill) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); }

// Osito original: se balancea y saluda con una patita
function drawBear(g, s, t) {
  const u = s / 100, brown = "#a8693a", light = "#e7b98a", dark = "#3b2416";
  g.rotate(Math.sin(t * 2) * 0.05);
  g.translate(0, 6 * u);
  // cuerpo
  g.beginPath(); g.ellipse(0, 24 * u, 26 * u, 24 * u, 0, 0, Math.PI * 2); g.fillStyle = brown; g.fill();
  g.beginPath(); g.ellipse(0, 28 * u, 15 * u, 14 * u, 0, 0, Math.PI * 2); g.fillStyle = light; g.fill();
  // patita que saluda
  g.save(); g.translate(22 * u, 10 * u); g.rotate(-0.9 + Math.sin(t * 6) * 0.45);
  g.beginPath(); g.ellipse(0, -14 * u, 8 * u, 15 * u, 0, 0, Math.PI * 2); g.fillStyle = brown; g.fill(); g.restore();
  // patita quieta
  g.beginPath(); g.ellipse(-24 * u, 22 * u, 8 * u, 13 * u, 0.4, 0, Math.PI * 2); g.fillStyle = brown; g.fill();
  // cabeza
  circle(g, -19 * u, -40 * u, 10 * u, brown); circle(g, 19 * u, -40 * u, 10 * u, brown);
  circle(g, -19 * u, -40 * u, 5 * u, light); circle(g, 19 * u, -40 * u, 5 * u, light);
  circle(g, 0, -22 * u, 26 * u, brown);
  g.beginPath(); g.ellipse(0, -14 * u, 12 * u, 9 * u, 0, 0, Math.PI * 2); g.fillStyle = light; g.fill();
  // ojos que parpadean
  const blink = (t % 3.2) < 0.12;
  if (blink) { g.fillStyle = dark; g.fillRect(-12 * u, -27 * u, 7 * u, 1.6 * u); g.fillRect(5 * u, -27 * u, 7 * u, 1.6 * u); }
  else { circle(g, -8.5 * u, -27 * u, 3.4 * u, dark); circle(g, 8.5 * u, -27 * u, 3.4 * u, dark); circle(g, -7.5 * u, -28 * u, 1.1 * u, "#fff"); circle(g, 9.5 * u, -28 * u, 1.1 * u, "#fff"); }
  // nariz y sonrisa
  g.beginPath(); g.ellipse(0, -17 * u, 4 * u, 3 * u, 0, 0, Math.PI * 2); g.fillStyle = dark; g.fill();
  g.beginPath(); g.arc(0, -13 * u, 5 * u, 0.15 * Math.PI, 0.85 * Math.PI); g.strokeStyle = dark; g.lineWidth = 1.8 * u; g.lineCap = "round"; g.stroke();
  // cachetes
  circle(g, -15 * u, -15 * u, 3.5 * u, "rgba(240,120,120,.55)"); circle(g, 15 * u, -15 * u, 3.5 * u, "rgba(240,120,120,.55)");
}

function star(g, r, fill) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  g.closePath(); g.fillStyle = fill; g.fill();
}
function drawStars(g, s, t) {
  const u = s / 100;
  [[-18, 8, 26, 0], [22, -20, 18, 1.3], [24, 28, 13, 2.4]].forEach(([x, y, r, ph]) => {
    const k = 0.8 + 0.25 * Math.sin(t * 3 + ph);
    g.save(); g.translate(x * u, y * u); g.rotate(Math.sin(t + ph) * 0.2); g.scale(k, k);
    g.shadowColor = "rgba(255,201,40,.8)"; g.shadowBlur = 12 * u;
    star(g, r * u, "#ffc928"); g.restore();
  });
}
function drawBalloons(g, s, t) {
  const u = s / 100;
  [[-22, -6, "#ff5f7a", 0], [0, -22, "#4fb3ff", 1.1], [22, -4, "#8bd35b", 2.2]].forEach(([x, y, c, ph]) => {
    const dy = Math.sin(t * 1.6 + ph) * 4 * u, dx = Math.sin(t * 1.1 + ph) * 2 * u;
    const bx = x * u + dx, by = y * u + dy;
    g.beginPath(); g.moveTo(bx, by + 20 * u);
    g.quadraticCurveTo(bx + 6 * u, by + 34 * u, 0, 48 * u); g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = 1.4 * u; g.stroke();
    g.beginPath(); g.ellipse(bx, by, 14 * u, 18 * u, 0, 0, Math.PI * 2); g.fillStyle = c; g.fill();
    g.beginPath(); g.ellipse(bx - 5 * u, by - 7 * u, 3 * u, 5 * u, -0.5, 0, Math.PI * 2); g.fillStyle = "rgba(255,255,255,.45)"; g.fill();
  });
}

// ---------- GIF animados ----------
// Separa el GIF en cuadros listos para dibujar (máximo 360 px por lado y 200 cuadros).
// Usa ImageDecoder (Chrome, Edge y Firefox recientes). Si el navegador no lo tiene, regresa null.
export async function decodeGif(blob) {
  if (!("ImageDecoder" in window)) return null;
  const dec = new ImageDecoder({ data: await blob.arrayBuffer(), type: "image/gif" });
  try {
    await dec.tracks.ready;
    await dec.completed;
    const count = Math.min(dec.tracks.selectedTrack?.frameCount || 1, 200);
    const frames = [];
    let end = 0, width = 0, height = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const k = Math.min(1, 360 / Math.max(image.displayWidth, image.displayHeight));
      width = Math.max(1, Math.round(image.displayWidth * k));
      height = Math.max(1, Math.round(image.displayHeight * k));
      const bmp = await createImageBitmap(image, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
      // Duración en microsegundos; como los navegadores, los cuadros de 10 ms o menos duran 100 ms
      let ms = (image.duration || 0) / 1000;
      if (ms <= 10) ms = 100;
      image.close();
      end += ms;
      frames.push({ bmp, end });
    }
    return frames.length ? { frames, total: end, width, height } : null;
  } finally { dec.close(); }
}
