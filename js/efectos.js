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

// ---------- Fondo desenfocado ----------
let ssScript = null;
const loadScript = src => new Promise((ok, fail) => {
  const s = document.createElement("script");
  s.src = src;
  s.crossOrigin = "anonymous";
  s.onload = ok;
  s.onerror = () => fail(new Error("No se pudo descargar " + src));
  document.head.append(s);
});

export async function blurFilter(rawTrack) {
  // 1) Desenfoque propio del equipo, si lo tiene
  const caps = rawTrack.getCapabilities?.() || {};
  if (Array.isArray(caps.backgroundBlur) && caps.backgroundBlur.includes(true)) {
    try {
      await rawTrack.applyConstraints({ advanced: [{ backgroundBlur: true }] });
      return { track: rawTrack, native: true, stop() { rawTrack.applyConstraints({ advanced: [{ backgroundBlur: false }] }).catch(() => {}); } };
    } catch (e) { /* se usa MediaPipe */ }
  }

  // 2) MediaPipe: separa a la persona y desenfoca lo demás
  ssScript ??= loadScript(SS + "selfie_segmentation.js");
  await ssScript;
  const seg = new window.SelfieSegmentation({ locateFile: f => SS + f });
  seg.setOptions({ modelSelection: 1 }); // modelo horizontal: más rápido para video

  const { width: W = 640, height: H = 360 } = rawTrack.getSettings();
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([rawTrack]);
  await video.play().catch(() => {});

  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const ctx = out.getContext("2d");
  // El desenfoque se hace achicando la imagen y volviéndola a agrandar: es barato y funciona en todos los navegadores
  const small = document.createElement("canvas");
  small.width = 40; small.height = Math.max(1, Math.round(40 * H / W));
  const sctx = small.getContext("2d");
  sctx.imageSmoothingQuality = "high";

  seg.onResults(r => {
    sctx.drawImage(r.image, 0, 0, small.width, small.height);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(r.segmentationMask, 0, 0, W, H);        // la silueta de la persona
    ctx.globalCompositeOperation = "source-in";
    ctx.drawImage(r.image, 0, 0, W, H);                    // la persona, nítida
    ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(small, 0, 0, W, H);                      // detrás, el fondo borroso
    ctx.restore();
  });
  await seg.initialize();

  let stopped = false, busy = false;
  const next = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(frame) : setTimeout(frame, 66));
  async function frame() {
    if (stopped) return;
    if (!busy && video.readyState >= 2) {
      busy = true;
      try { await seg.send({ image: video }); } catch (e) { /* cuadro perdido */ }
      busy = false;
    }
    next();
  }
  next();

  const track = out.captureStream(15).getVideoTracks()[0];
  return {
    track,
    stop() { stopped = true; track.stop(); video.srcObject = null; seg.close().catch(() => {}); }
  };
}
