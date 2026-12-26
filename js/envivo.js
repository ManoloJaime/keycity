import { db, requireRole, logout, applySiteName, esc, visibleGroups } from "./firebase.js?v=c19f1cc2";
import { collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { ref, onValue } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { rtdb, watchMyCalls, createCall, endCall, joinCall, callMode } from "./llamada.js?v=e8f5bbb8";
import { mountTeacherNav } from "./profe-nav.js?v=545fafd5";
import { noiseFilter, videoPipeline, hasOverlay, overlayBoxes, decodeGif } from "./efectos.js?v=2c34896f";

const { user, profile } = await requireRole(["teacher", "student"]);
const isT = profile.role === "teacher";
const uid = user.uid;
const $ = id => document.getElementById(id);
applySiteName();
$("logout").onclick = logout;
$("back-panel").hidden = !isT;
$("districts").hidden = isT;
if (isT) mountTeacherNav({ user, profile, active: "envivo" });

const shortName = n => { const p = String(n || "").trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0] || "?"; };
const myName = isT ? `Teacher ${String(profile.displayName || "").split(" ")[0]}`.trim() : shortName(profile.displayName || profile.username);

if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) {
  $("calls").innerHTML = `<p class="notice">Este navegador no permite videollamadas. Usa Chrome, Edge, Firefox o Safari actualizados.</p>`;
  throw new Error("Sin WebRTC");
}

// ================= Lista de llamadas =================
let calls = [];
let groups = [], students = [];

function renderCalls() {
  $("list-title").textContent = isT ? "Tus videollamadas activas" : "Clases en vivo";
  $("calls").innerHTML = calls.map(c => `
    <div class="call">
      <div><span class="live-dot"></span> <strong>${esc(c.label)}</strong>
        <div class="muted tiny">${esc(c.byName || "Profe")} · ${c.kind === "one" ? "llamada individual" : "clase del grupo"}</div></div>
      <div class="call-actions">
        <button class="btn btn-primary btn-sm" data-join="${c.id}">Entrar</button>
        ${isT ? `<button class="btn btn-danger btn-sm" data-end="${c.id}">Terminar</button>` : ""}
      </div>
    </div>`).join("") ||
    `<p class="muted">${isT ? "No tienes llamadas activas." : "No hay clases en vivo ahora. Cuando tu profe inicie una, aparecerá aquí."}</p>`;
}
$("calls").addEventListener("click", async e => {
  const { join, end } = e.target.dataset;
  if (join) enter(calls.find(c => c.id === join));
  if (end && confirm("¿Terminar la llamada para todos?")) await endCall(end).catch(err => alert("No se pudo terminar: " + err.code));
});

if (isT) {
  $("t-start").hidden = false;
  onValue(ref(rtdb, "calls"), s => {
    calls = Object.entries(s.val() || {}).map(([id, c]) => ({ id, ...c })).filter(c => c.by === uid);
    renderCalls();
  }, e => { console.error(e); $("calls").innerHTML = `<p class="notice">No se pudieron leer las llamadas. Revisa las reglas de Realtime Database (nodo <code>calls</code>).</p>`; });

  const [gs, us] = await Promise.all([
    getDocs(collection(db, "groups")),
    getDocs(query(collection(db, "users"), where("role", "==", "student")))
  ]);
  groups = visibleGroups(gs.docs.map(d => ({ id: d.id, ...d.data() })), uid).sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  students = us.docs.map(d => ({ id: d.id, ...d.data() })).filter(s => s.active === true && groups.some(g => g.id === s.groupId))
    .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName), "es"));
  const gname = id => groups.find(g => g.id === id)?.name || "Sin grupo";
  $("t-who").innerHTML =
    `<optgroup label="Clase con un grupo">${groups.map(g => `<option value="g:${g.id}">👥 ${esc(g.name)}</option>`).join("")}</optgroup>` +
    `<optgroup label="Llamada con un alumno">${students.map(s => `<option value="s:${s.id}">👤 ${esc(s.displayName || s.username)} · ${esc(gname(s.groupId))}</option>`).join("")}</optgroup>`;

  $("t-go").onclick = async () => {
    const [k, id] = $("t-who").value.split(":");
    if (!id) return;
    $("t-go").disabled = true;
    try {
      const label = k === "g" ? `Clase · ${gname(id)}` : `Con ${students.find(s => s.id === id)?.displayName || "alumno"}`;
      const callId = await createCall({ teacherUid: uid, teacherName: myName, kind: k === "g" ? "group" : "one",
        groupId: k === "g" ? id : null, studentUid: k === "s" ? id : null, label });
      await enter({ id: callId, label, kind: k === "g" ? "group" : "one", mode: callMode() });
    } catch (e) {
      console.error(e);
      alert("No se pudo iniciar la llamada. Revisa las reglas de Realtime Database (nodo calls).");
    } finally { $("t-go").disabled = false; }
  };
} else {
  watchMyCalls({ uid, groupId: profile.groupId }, list => { calls = list; renderCalls(); });
}

// ================= Dispositivos (micrófono, cámara, bocina) =================
const pref = k => { try { return localStorage.getItem("kc-" + k) || ""; } catch (e) { return ""; } };
const setPref = (k, v) => { try { localStorage.setItem("kc-" + k, v); } catch (e) { /* sin almacenamiento */ } };
const audioC = mic => ({ ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true });
// El profe captura en 720p (se ve nítido en el escenario grande); cada envío se reduce según el tamaño
// de la llamada. Los alumnos, en 640×360: se ven en recuadros chicos y así cuidan su internet.
const videoC = cam => ({ ...(cam ? { deviceId: { exact: cam } } : { facingMode: "user" }),
  width: { ideal: isT ? 1280 : 640 }, height: { ideal: isT ? 720 : 360 }, frameRate: { ideal: 15, max: 20 } });

// Pide cámara y micrófono con los dispositivos guardados; si alguno ya no existe, usa el predeterminado
async function getMedia() {
  const tries = [
    { audio: audioC(pref("mic")), video: videoC(pref("cam")) },
    { audio: audioC(""), video: videoC("") },
    { audio: audioC("") }
  ];
  for (const c of tries) { try { return await navigator.mediaDevices.getUserMedia(c); } catch (e) { console.warn(e.name); } }
  return null;
}
async function getTrack(kind, deviceId) {
  const s = await navigator.mediaDevices.getUserMedia(kind === "audio" ? { audio: audioC(deviceId) } : { video: videoC(deviceId) });
  return s.getTracks()[0];
}

// ---------- Cámara y micrófono, con efectos ----------
// cam.raw: lo que entrega el equipo · cam.fx: el efecto activo · cam.out: lo que se muestra y se envía
let cam = null;
let foldedBefore = null; // cómo estaba el menú lateral antes de entrar a la llamada
let share = null; // pantalla compartida: { disp, sv, prev: { video, audio }, mix, rewireMic }
const fxOn = kind => pref(kind === "audio" ? "noise" : "blur") === "1";
// Decoraciones (solo el profe): texto animado, figura e imágenes propias, cada una con posición y tamaño
const DECO_DEFAULT = { textOn: false, text: "¡Bienvenidos!", anim: "bounce", tx: 0.5, ty: 0.12, ts: 1,
  sticker: "", sx: 0.86, sy: 0.77, ss: 1, images: [] };
const MAX_IMGS = 8;
function getDeco() {
  let d = {};
  try { d = JSON.parse(pref("deco") || "{}"); } catch (e) { /* valores por defecto */ }
  // Versión anterior: posición "arriba/abajo" y esquina fija
  if (d.pos && d.ty === undefined) d.ty = d.pos === "bottom" ? 0.88 : 0.12;
  if (d.corner && d.sx === undefined) { d.sx = d.corner.endsWith("l") ? 0.14 : 0.86; d.sy = d.corner.startsWith("t") ? 0.23 : 0.77; }
  delete d.pos; delete d.corner;
  d = { ...DECO_DEFAULT, ...d };
  d.images = (Array.isArray(d.images) ? d.images : []).filter(i => i && i.id && (i.gif || pref("deco-img-" + i.id)));
  return d;
}
let deco = getDeco();
const saveDeco = () => setPref("deco", JSON.stringify(deco));
// Imágenes guardadas en este navegador (ya reducidas), listas para dibujarse.
// Las fotos van en localStorage; los GIF animados (más pesados) en IndexedDB.
const imgCache = new Map();   // id → Image, GIF separado en cuadros, o null mientras carga
const thumbUrl = new Map();   // id → dirección para la miniatura
let gifDb = null;
function gifStore(mode) {
  gifDb ??= new Promise((ok, fail) => {
    const r = indexedDB.open("kc-deco", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("gif");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  return gifDb.then(db => db.transaction("gif", mode).objectStore("gif"));
}
const idbReq = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const gifPut = async (id, blob) => idbReq((await gifStore("readwrite")).put(blob, id));
const gifGet = async id => idbReq((await gifStore("readonly")).get(id));
const gifDel = async id => idbReq((await gifStore("readwrite")).delete(id));

function imgEl(i) {
  if (imgCache.has(i.id)) return imgCache.get(i.id);
  imgCache.set(i.id, null);
  if (!i.gif) {
    const im = new Image();
    im.onload = () => { imgCache.set(i.id, im); applyDeco(true); };
    im.src = pref("deco-img-" + i.id);
  } else {
    gifGet(i.id).then(async blob => {
      if (!blob) throw new Error("GIF no encontrado");
      if (!thumbUrl.has(i.id)) { thumbUrl.set(i.id, URL.createObjectURL(blob)); drawThumbs(); }
      let anim = await decodeGif(blob).catch(e => { console.warn(e); return null; });
      if (!anim) { // navegador sin ImageDecoder: se ve quieto
        const im = new Image();
        im.src = thumbUrl.get(i.id);
        await im.decode();
        anim = im;
      }
      imgCache.set(i.id, anim);
      applyDeco(true);
    }).catch(e => {
      console.warn(e); // se borró del navegador: se quita de la lista
      deco.images = deco.images.filter(x => x.id !== i.id);
      saveDeco(); drawThumbs(); applyDeco(true);
    });
  }
  return null;
}
const thumbSrc = i => (i.gif ? thumbUrl.get(i.id) || "" : pref("deco-img-" + i.id));
const overlayOpts = () => {
  if (!isT) return {};
  const d = deco;
  return {
    text: d.textOn ? d.text : "", anim: d.anim, tx: d.tx, ty: d.ty, ts: d.ts,
    sticker: d.sticker, sx: d.sx, sy: d.sy, ss: d.ss,
    images: d.images.filter(i => i.on).map(i => ({ id: i.id, img: imgEl(i), x: i.x, y: i.y, s: i.s })).filter(i => i.img)
  };
};
const needVideoFx = () => fxOn("video") || hasOverlay(overlayOpts());
// Con texto encima, tu imagen ya no se muestra como espejo (si no, verías las letras al revés)
function updateMirror() {
  const off = hasOverlay(overlayOpts());
  tiles.get(uid)?.classList.toggle("no-mirror", off || !!share); // la pantalla compartida nunca va en espejo
  $("s-preview").classList.toggle("no-mirror", off);
  if (typeof resizeObs !== "undefined") renderEditors();
}
const FX_HELP = {
  audio: "Quita ruidos como ventilador, teclado o tráfico.",
  video: "La primera vez descarga unos 6 MB. En celulares viejos puede ir lento."
};
function fxMsg(kind, text, cls = "") {
  const el = $(kind === "audio" ? "s-noise-msg" : "s-blur-msg");
  el.textContent = text || FX_HELP[kind];
  el.className = "s-msg " + (cls || (text ? "" : "muted"));
}
async function openCam() {
  const s = await getMedia();
  cam = { raw: { audio: s?.getAudioTracks()[0] || null, video: s?.getVideoTracks()[0] || null }, fx: {}, out: new MediaStream() };
  for (const kind of ["audio", "video"]) { const t = await outTrack(kind); if (t) cam.out.addTrack(t); }
  return cam;
}
function closeCam() {
  if (!cam) return;
  for (const kind of ["audio", "video"]) { cam.fx[kind]?.stop(); cam.raw[kind]?.stop(); }
  cam.out.getTracks().forEach(t => t.stop());
  cam = null;
}
async function outTrack(kind) {
  const raw = cam.raw[kind];
  const need = kind === "audio" ? fxOn("audio") : needVideoFx();
  if (!raw || !need) { fxMsg(kind, ""); return raw; }
  const showMsg = kind === "audio" || fxOn("video"); // el mensaje del video es sobre el desenfoque
  try {
    if (showMsg) fxMsg(kind, "Cargando…");
    const fx = await (kind === "audio" ? noiseFilter(raw) : videoPipeline(raw, { blur: fxOn("video"), overlay: overlayOpts() }));
    cam.fx[kind] = fx;
    if (kind === "video" && !fx.native) fx.setOverlay(overlayOpts()); // por si una imagen terminó de cargar mientras tanto
    if (showMsg) fxMsg(kind, fx.native ? "✓ Activado (usando el desenfoque de tu equipo)" : "✓ Activado", "ok");
    else fxMsg(kind, "");
    return fx.track;
  } catch (e) {
    console.warn(e);
    fxMsg(kind, "No se pudo activar en este equipo o navegador.", "warn");
    return raw;
  }
}
// Rehace la pista al cambiar de dispositivo o al activar/desactivar un efecto, sin salir de la llamada
async function refreshTrack(kind) {
  // Mientras compartes pantalla, la cámara (y el micrófono, si se mezcla con el sonido) no se envían: se guardan para después
  const managed = () => !!share && (kind === "video" || !!share.mix);
  const old = managed() ? share.prev[kind] : cam.out.getTracks().find(t => t.kind === kind);
  const oldFx = cam.fx[kind];
  cam.fx[kind] = null;
  const t = await outTrack(kind);
  if (!cam) { t?.stop(); return; }
  if (old && t) t.enabled = old.enabled; // respeta si lo tenías apagado
  if (managed()) { share.prev[kind] = t; if (kind === "audio") share.rewireMic(t); }
  else if (session) session.replaceTrack(kind, t, { stop: false });
  else { if (old) cam.out.removeTrack(old); if (t) cam.out.addTrack(t); }
  if (oldFx && (oldFx.native || oldFx.track !== t)) oldFx.stop();
  const me = tiles.get(uid);
  if (me && kind === "video" && !share) me.querySelector("video").srcObject = cam.out;
  if (me && kind === "audio") meter(uid, cam.out.getAudioTracks()[0], me.querySelector(".lvl i"), me);
  if (session) syncButtons(cam.out);
  updateMirror();
  if ($("settings").open) showLocal();
}

// Nivel de sonido (0 a 1) de una pista de audio, para las barritas
let actx = null;
const meters = new Map(); // clave → { an, buf, el, tile }
function ensureAudioCtx() {
  actx ??= new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === "suspended") actx.resume().catch(() => {});
  return actx;
}
function meter(key, track, el, tileEl) {
  meters.get(key)?.src?.disconnect();
  meters.delete(key);
  if (!track) return;
  const ctx = ensureAudioCtx();
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  meters.set(key, { src, an, buf: new Float32Array(an.fftSize), el, tile: tileEl, track });
  if (!meterLoop) meterLoop = requestAnimationFrame(tickMeters);
}
let meterLoop = 0, lastSpoke = 0;
function levelOf(m) {
  m.an.getFloatTimeDomainData(m.buf);
  let sum = 0;
  for (const x of m.buf) sum += x * x;
  return Math.min(1, Math.sqrt(sum / m.buf.length) * 6);
}
function tickMeters() {
  meterLoop = 0;
  if (!meters.size) return;
  for (const [key, m] of meters) {
    const lv = levelOf(m);
    if (m.el) m.el.style.width = `${Math.round(lv * 100)}%`;
    if (m.tile) m.tile.classList.toggle("speaking", lv > 0.12);
    if (key === "settings") micStatus(lv, m.track);
    // Mientras hablas (y unos segundos después), tus compañeros te ven en mejor calidad
    if (key === uid && session) {
      if (lv > 0.12 && m.track.enabled) lastSpoke = Date.now();
      session.setSpeaking(Date.now() - lastSpoke < 2500);
    }
  }
  meterLoop = requestAnimationFrame(tickMeters);
}

// ================= Dentro de la llamada =================
let session = null;
let localStream = null;
const tiles = new Map(); // uid → elemento
const teacherIds = new Set(); // quién es el profe (va en grande al centro)
const isStageId = id => (id === uid ? isT : teacherIds.has(id));

function tile(id, name) {
  let t = tiles.get(id);
  if (!t) {
    t = document.createElement("div");
    t.className = "tile" + (id === uid ? " me" : "");
    // El video siempre va en silencio (así nunca lo bloquea el navegador); el sonido va en su propio <audio>
    t.innerHTML = `<video autoplay playsinline muted></video>${id === uid ? "" : "<audio autoplay></audio>"}
      <div class="avatar-ph"></div><div class="label"><span class="nm"></span> <span class="ic"></span><span class="lvl"><i></i></span></div><div class="state"></div>`;
    (isStageId(id) ? $("stage") : $("tiles")).append(t);
    tiles.set(id, t);
    layout();
  }
  if (name !== undefined) {
    t.querySelector(".nm").textContent = name;
    t.querySelector(".avatar-ph").textContent = String(name).replace(/^Teacher\s+/, "").charAt(0).toUpperCase();
  }
  return t;
}
function setIcons(id, info) {
  if (info.teacher && id !== uid) teacherIds.add(id);
  const t = tile(id);
  if (isStageId(id) && t.parentElement !== $("stage")) { $("stage").append(t); layout(); }
  t.querySelector(".ic").textContent = info.mic === false ? "🔇" : "";
  t.classList.toggle("cam-off", info.cam === false);
  t.classList.toggle("teacher", !!info.teacher);
}
function layout() {
  const n = tiles.size;
  $("stage-empty").hidden = !!$("stage").querySelector(".tile");
  $("room-count").textContent = n === 1 ? "Solo tú por ahora" : `${n} personas`;
}
function note(text) {
  const el = $("room-note");
  el.hidden = !text;
  el.textContent = text || "";
}

async function enter(call) {
  if (!call || session) return;
  if (!isT && !(call.studentUid === uid || (call.groupId && call.groupId === profile.groupId))) return alert("Esta llamada no es para ti.");

  ensureAudioCtx(); // se crea con el toque en "Entrar" para que el navegador deje medir el sonido
  // Cámara y micrófono (si los niega, entra solo a ver y escuchar)
  if (!cam) await openCam();
  const stream = cam.out;
  localStream = stream;
  const noMedia = !cam.raw.audio && !cam.raw.video;

  $("lobby").hidden = true;
  $("districts").hidden = true;
  $("room").hidden = false;
  document.body.classList.add("in-call");
  // En la llamada, el menú lateral se pliega solo para dejar más espacio al video
  if (isT) { foldedBefore = document.body.classList.contains("tnav-collapsed"); document.body.classList.add("tnav-collapsed"); }
  setupFxPanel(true);
  $("room-title").textContent = call.label || "Videollamada";
  $("b-muteall").hidden = !isT;
  $("b-leave").innerHTML = isT ? "⏹ <span>Terminar llamada</span>" : "📴 <span>Salir</span>";
  note(noMedia ? "No se pudo usar tu cámara ni tu micrófono: estás en la llamada solo para ver y escuchar. Revisa los permisos del navegador." : "");
  if (!noMedia && !cam.raw.video) note("No se pudo usar tu cámara: solo se comparte tu micrófono.");

  const mine = tile(uid, `${myName} (tú)`);
  if (stream.getVideoTracks().length) mine.querySelector("video").srcObject = stream;
  updateMirror();
  meter(uid, stream?.getAudioTracks()[0], mine.querySelector(".lvl i"), mine);
  setIcons(uid, { mic: !!stream?.getAudioTracks().length, cam: !!stream?.getVideoTracks().length, teacher: isT });
  syncButtons(stream);

  try {
    session = await joinCall({ id: call.id, me: uid, name: myName, teacher: isT, stream, mode: call.mode || "mesh" }, {
      onPeer: (id, info) => { if (info.teacher) teacherIds.add(id); tile(id, info.name || "?"); setIcons(id, info); },
      onPeerLeft: id => { meter(id, null); tiles.get(id)?.remove(); tiles.delete(id); layout(); },
      onStream: (id, s) => {
        const t = tile(id);
        const v = t.querySelector("video"), a = t.querySelector("audio");
        const vt = s.getVideoTracks(), at = s.getAudioTracks();
        // Se rearma cada vez que llega una pista para que el navegador tome las nuevas
        if (vt.length && !sameTracks(v.srcObject, vt)) { v.srcObject = new MediaStream(vt); v.play().catch(() => {}); }
        if (a && at.length && !sameTracks(a.srcObject, at)) {
          a.srcObject = new MediaStream(at);
          if (pref("spk") && a.setSinkId) a.setSinkId(pref("spk")).catch(() => {});
          playAudio(a);
          meter(id, at[0], t.querySelector(".lvl i"), t); // la barrita se mueve si su sonido te llega
        }
      },
      onState: (id, st) => {
        const t = tiles.get(id);
        if (!t) return;
        t.querySelector(".state").textContent =
          st === "connecting" || st === "new" ? "Conectando…" :
          st === "failed" ? "⚠ No se pudo conectar (red)" :
          st === "disconnected" ? "Reconectando…" : "";
      },
      onEnded: () => finish(isT ? "" : "La videollamada terminó."),
      onMuteAll: () => {
        stream?.getAudioTracks().forEach(t => (t.enabled = false));
        session?.setMedia("audio", false);
        syncButtons(stream);
        note("🔇 Tu profe silenció a todos. Puedes volver a activar tu micrófono cuando te toque hablar.");
      }
    });
    renderEditors(); // ya en la llamada: tus decoraciones se pueden arrastrar
  } catch (e) {
    console.error(e);
    finish(call.mode === "sfu"
      ? "No se pudo conectar con el servidor de video" + (e?.message ? ` (${e.message})` : "") + ". Intenta de nuevo en un momento."
      : "No se pudo entrar a la llamada. Revisa las reglas de Realtime Database (callPeers y callSignal).");
    return;
  }

  $("b-settings").onclick = () => openSettings();
  $("b-mic").onclick = () => toggle("audio");
  $("b-share").hidden = !isT || !navigator.mediaDevices?.getDisplayMedia;
  $("b-share").onclick = () => (share ? stopShare() : startShare());
  $("b-cam").onclick = () => toggle("video");
  $("b-muteall").onclick = () => { session.muteAll().catch(console.error); note("🔇 Silenciaste a todos los alumnos."); };
  $("b-leave").onclick = async () => {
    if (isT) {
      if (!confirm("¿Terminar la llamada para todos?")) return;
      await endCall(call.id).catch(console.error);
    }
    finish("");
  };
  // Al tocar la pantalla, reintentar reproducir (algunos celulares bloquean el sonido automático)
  $("tiles").onclick = () => $("tiles").querySelectorAll("video, audio").forEach(m => m.play().catch(() => {}));

  function toggle(kind) {
    const stream = localStream;
    // Con sonido de la pantalla: el botón apaga solo tu micrófono, no el sonido que compartes
    if (kind === "audio" && share?.mix) {
      const mic = share.prev.audio;
      if (!mic) return note("No hay micrófono disponible.");
      mic.enabled = !mic.enabled;
      session.setMicFlag(mic.enabled);
      syncButtons(stream);
      return setIcons(uid, { mic: mic.enabled, cam: true, teacher: isT });
    }
    const track = stream?.getTracks().find(t => t.kind === kind);
    if (!track) return note(kind === "audio" ? "No hay micrófono disponible." : "No hay cámara disponible.");
    session.setMedia(kind, !track.enabled);
    syncButtons(stream);
    setIcons(uid, { mic: !!stream.getAudioTracks()[0]?.enabled, cam: !!stream.getVideoTracks()[0]?.enabled, teacher: isT });
  }
}

const sameTracks = (ms, tracks) => !!ms && ms.getTracks().length === tracks.length && tracks.every(t => ms.getTracks().includes(t));

// Si el navegador bloquea el sonido automático, un toque en "Activar sonido" lo desbloquea para todos
function playAudio(a) {
  a.play().then(() => ($("b-sound").hidden = true)).catch(() => ($("b-sound").hidden = false));
}
$("b-sound").onclick = () => {
  document.querySelectorAll("#tiles audio").forEach(a => a.play().catch(() => {}));
  $("b-sound").hidden = true;
};

function syncButtons(stream) {
  const a = share?.mix ? share.prev.audio : stream?.getAudioTracks()[0];
  const v = share ? share.prev.video : stream?.getVideoTracks()[0];
  for (const [id, t] of [["b-mic", a], ["b-cam", v]]) {
    const on = !!t?.enabled;
    $(id).classList.toggle("on", on);
    $(id).setAttribute("aria-pressed", String(on));
    $(id).disabled = !t || (id === "b-cam" && !!share); // al compartir, la cámara espera
  }
  const sb = $("b-share");
  sb.classList.toggle("sharing", !!share);
  sb.setAttribute("aria-pressed", String(!!share));
  sb.innerHTML = share ? "🖥️ <span>Dejar de compartir</span>" : "🖥️ <span>Compartir</span>";
  sb.title = share ? "Dejar de compartir tu pantalla" : "Compartir tu pantalla";
}

// ---------- Compartir pantalla (solo el profe) ----------
// Mientras compartes, tus alumnos ven tu pantalla en lugar de tu cámara. Si eliges compartir el sonido
// (de una pestaña o de todo el equipo), se mezcla con tu micrófono.
async function startShare() {
  if (!session || share) return;
  if (!cam?.raw.video) return note("Para compartir tu pantalla, entra a la llamada con la cámara permitida (se usa el mismo canal de video).");
  let disp;
  try {
    disp = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 10, max: 15 }, width: { max: 1920 }, height: { max: 1080 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: "include", selfBrowserSurface: "exclude", surfaceSwitching: "include"
    });
  } catch (e) {
    if (e.name !== "NotAllowedError" && e.name !== "AbortError") { console.warn(e); note("No se pudo compartir la pantalla en este navegador."); }
    return;
  }
  if (!session) { disp.getTracks().forEach(t => t.stop()); return; }
  const sv = disp.getVideoTracks()[0];
  if ("contentHint" in sv) sv.contentHint = "detail"; // texto nítido
  const sa = disp.getAudioTracks()[0] || null;
  share = { disp, sv, prev: { video: cam.out.getVideoTracks()[0] || null, audio: null }, mix: null, rewireMic() {} };
  sv.addEventListener("ended", stopShare); // "Dejar de compartir" en la barra del navegador
  session.setSharing(true);
  session.replaceTrack("video", sv, { stop: false });

  if (sa) {
    const ctx = ensureAudioCtx();
    const dest = ctx.createMediaStreamDestination();
    const scr = ctx.createMediaStreamSource(new MediaStream([sa]));
    scr.connect(dest);
    let micSrc = null;
    const mix = { dest, scr, track: dest.stream.getAudioTracks()[0] };
    share.rewireMic = mic => {
      micSrc?.disconnect();
      micSrc = mic ? ctx.createMediaStreamSource(new MediaStream([mic])) : null;
      micSrc?.connect(dest);
      session?.setMicFlag(!!mic?.enabled);
    };
    share.prev.audio = cam.out.getAudioTracks()[0] || null;
    share.mix = mix;
    share.rewireMic(share.prev.audio);
    session.replaceTrack("audio", mix.track, { stop: false });
  }

  const me = tiles.get(uid);
  if (me) me.querySelector("video").srcObject = new MediaStream([sv]);
  me?.classList.add("sharing");
  updateMirror();
  syncButtons(localStream);
  setIcons(uid, { mic: !!(share.mix ? share.prev.audio : cam.out.getAudioTracks()[0])?.enabled, cam: true, teacher: isT });
  $("share-badge").textContent = sa ? "🖥️ Compartiendo tu pantalla con sonido" : "🖥️ Compartiendo tu pantalla";
  $("share-badge").hidden = false;
}
function stopShare() {
  if (!share) return;
  const s = share;
  share = null;
  if (session) {
    session.replaceTrack("video", s.prev.video, { stop: false });
    if (s.mix) { session.replaceTrack("audio", s.prev.audio, { stop: false }); session.setMicFlag(null); }
    session.setSharing(false);
  }
  s.disp.getTracks().forEach(t => t.stop());
  if (s.mix) { s.mix.scr.disconnect(); s.mix.track.stop(); s.rewireMic(null); }
  const me = tiles.get(uid);
  if (me) { me.classList.remove("sharing"); me.querySelector("video").srcObject = cam?.out || null; }
  updateMirror();
  if (session) {
    syncButtons(localStream);
    setIcons(uid, { mic: !!localStream?.getAudioTracks()[0]?.enabled, cam: !!localStream?.getVideoTracks()[0]?.enabled, teacher: isT });
  }
  $("share-badge").hidden = true;
}

// ---------- Pantalla completa ----------
// En iPhone el navegador no deja poner una página en pantalla completa: ahí la sala cubre toda la ventana.
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const isFull = () => !!fsElement() || $("room").classList.contains("fake-fs");
function setFakeFs(on) {
  $("room").classList.toggle("fake-fs", on);
  document.body.classList.toggle("fake-fs-on", on);
  syncFullBtn();
}
async function toggleFull(on = !isFull()) {
  const room = $("room");
  if (!on) {
    if (fsElement()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document).catch?.(() => {});
    setFakeFs(false);
    return;
  }
  const req = room.requestFullscreen || room.webkitRequestFullscreen;
  if (req) {
    try { await req.call(room, { navigationUI: "hide" }); syncFullBtn(); return; } catch (e) { /* sin permiso: modo de respaldo */ }
  }
  setFakeFs(true);
}
function syncFullBtn() {
  const on = isFull(), b = $("b-full");
  b.textContent = on ? "🗗" : "⛶";
  b.title = on ? "Salir de pantalla completa" : "Pantalla completa";
  b.setAttribute("aria-label", b.title);
  b.setAttribute("aria-pressed", String(on));
  b.classList.toggle("on", on);
  renderEditors();
}
$("b-full").onclick = () => toggleFull();
document.addEventListener("fullscreenchange", syncFullBtn);
document.addEventListener("webkitfullscreenchange", syncFullBtn);
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("room").classList.contains("fake-fs")) setFakeFs(false); });

function finish(msg) {
  if (isFull()) toggleFull(false);
  stopShare();
  session?.leave();
  session = null;
  [...meters.keys()].forEach(k => meter(k, null));
  closeCam();
  localStream = null;
  if ($("settings").open) $("settings").close();
  tiles.forEach(t => t.querySelectorAll("video, audio").forEach(m => (m.srcObject = null)));
  $("b-sound").hidden = true;
  tiles.forEach(t => t.remove());
  tiles.clear();
  $("room").hidden = true;
  $("lobby").hidden = false;
  document.body.classList.remove("in-call");
  if (isT && foldedBefore === false) document.body.classList.remove("tnav-collapsed");
  foldedBefore = null;
  setupFxPanel(false);
  teacherIds.clear();
  $("districts").hidden = isT;
  note("");
  if (msg) alert(msg);
}

// Al cerrar o recargar la página, salir de la llamada (al profe, además, se le termina por la desconexión)
window.addEventListener("pagehide", () => session?.leave());


// ================= Ajustes de audio y video =================
let heardAt = 0;

function micStatus(lv, track) {
  const msg = $("s-mic-msg");
  if (lv > 0.08) heardAt = Date.now();
  let text, cls = "";
  if (!track) { text = "No hay micrófono: revisa el permiso en el candado 🔒 junto a la dirección."; cls = "warn"; }
  else if (!track.enabled) { text = "Tu micrófono está apagado en la llamada. Actívalo con 🎤."; cls = "warn"; }
  else if (track.muted) { text = "El sistema tiene en silencio este micrófono. Revisa la configuración de sonido del equipo."; cls = "warn"; }
  else if (Date.now() - heardAt < 1500) { text = "✓ Se escucha tu micrófono"; cls = "ok"; }
  else text = "Habla para probar… Si hablas y la barra no se mueve, elige otro micrófono.";
  if (msg.textContent !== text) { msg.textContent = text; msg.className = "s-msg " + cls; }
}

async function fillDevices() {
  const devs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const opts = (kind, cur, none) => {
    const list = devs.filter(d => d.kind === kind);
    if (!list.length) return `<option value="">${none}</option>`;
    return list.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cur ? "selected" : ""}>${esc(d.label || `${none.split(" ")[0]} ${i + 1}`)}</option>`).join("");
  };
  const cur = kind => cam?.raw[kind]?.getSettings().deviceId || "";
  $("s-mic").innerHTML = opts("audioinput", cur("audio"), "Sin micrófono");
  $("s-cam").innerHTML = opts("videoinput", cur("video"), "Sin cámara");
  const canSink = "setSinkId" in HTMLMediaElement.prototype;
  $("s-spk-row").hidden = !canSink;
  if (canSink) $("s-spk").innerHTML = opts("audiooutput", pref("spk") || "default", "Bocina predeterminada");
  $("s-spk-msg").textContent = canSink ? "" : "Este navegador usa la bocina del sistema. Prueba el sonido y ajusta el volumen del equipo.";
}

function showLocal() {
  const s = cam?.out;
  const v = s?.getVideoTracks();
  $("s-preview").srcObject = v?.length ? new MediaStream(v) : null;
  renderEditors();
  meter("settings", s?.getAudioTracks()[0], $("s-level"));
}

async function openSettings() {
  ensureAudioCtx();
  if (!cam) await openCam(); // en la sala de espera: cámara y micrófono de prueba
  initFxControls();
  $("s-diag").hidden = !session;
  await fillDevices();
  showLocal();
  heardAt = 0;
  if (!$("settings").open) $("settings").showModal();
}
$("b-settings-lobby").onclick = () => openSettings();

// Casillas de efectos y decoraciones con lo guardado
function initFxControls() {
  $("s-noise").checked = fxOn("audio");
  $("s-blur").checked = fxOn("video");
  $("s-deco").hidden = !isT;
  if (isT) {
    const d = deco;
    $("d-text-on").checked = d.textOn; $("d-text").value = d.text; $("d-anim").value = d.anim;
    $("d-sticker").value = d.sticker;
    drawThumbs();
  }
  updateMirror();
  if (cam && !cam.fx.audio) fxMsg("audio", fxOn("audio") ? "No se pudo activar en este equipo o navegador." : "", fxOn("audio") ? "warn" : "");
  if (cam && !cam.fx.video && fxOn("video")) fxMsg("video", "No se pudo activar en este equipo o navegador.", "warn");
}

// Panel de efectos del profe durante la llamada: los mismos controles pasan del menú de Ajustes al panel
function setupFxPanel(inCall) {
  const show = inCall && isT;
  const grid = $("room-grid");
  $("fx-panel").hidden = !show;
  $("fx-toggle").hidden = !show;
  grid.classList.toggle("no-fx", !show);
  if (show) {
    $("fx-slot").append($("fx-box"));
    initFxControls();
    // En pantallas angostas el panel se abre encima del video: empieza plegado
    if (matchMedia("(max-width: 900px)").matches) setFxCollapsed(true, false);
    else setFxCollapsed(pref("fx-collapsed") === "1");
  } else {
    $("settings").insertBefore($("fx-box"), $("s-spk-row"));
  }
}
function setFxCollapsed(on, save = true) {
  $("room-grid").classList.toggle("fx-collapsed", on);
  $("fx-toggle").textContent = on ? "▶" : "◀";
  $("fx-toggle").setAttribute("aria-expanded", String(!on));
  if (save) setPref("fx-collapsed", on ? "1" : "0");
}
$("fx-toggle").onclick = () => setFxCollapsed(!$("room-grid").classList.contains("fx-collapsed"));

async function changeDevice(kind, deviceId) {
  setPref(kind === "audio" ? "mic" : "cam", deviceId);
  try {
    const raw = await getTrack(kind, deviceId);
    if (!cam) return raw.stop();
    const oldRaw = cam.raw[kind];
    cam.raw[kind] = raw;
    await refreshTrack(kind);
    if (oldRaw && oldRaw !== raw) oldRaw.stop();
  } catch (e) {
    console.warn(e);
    $(kind === "audio" ? "s-mic-msg" : "s-spk-msg").textContent = "No se pudo usar ese dispositivo. Prueba con otro.";
  }
}
// Efectos: reducción de ruido y fondo desenfocado
for (const [id, kind, key] of [["s-noise", "audio", "noise"], ["s-blur", "video", "blur"]]) {
  $(id).onchange = async e => {
    setPref(key, e.target.checked ? "1" : "0");
    if (!cam?.raw[kind]) return fxMsg(kind, kind === "audio" ? "No hay micrófono." : "No hay cámara.", "warn");
    e.target.disabled = true;
    await refreshTrack(kind);
    e.target.disabled = false;
  };
}
// Decoraciones: los cambios se ven al instante; solo se rearma el video si hace falta
let decoTimer = 0;
function decoChanged() {
  deco.textOn = $("d-text-on").checked;
  deco.text = $("d-text").value.slice(0, 30) || DECO_DEFAULT.text;
  deco.anim = $("d-anim").value;
  deco.sticker = $("d-sticker").value;
  saveDeco();
  applyDeco();
}
// light = true: solo redibuja (al arrastrar); nunca rearma la cámara
async function applyDeco(light = false) {
  updateMirror();
  const fx = cam?.fx.video;
  if (cam?.raw.video) {
    if (fx && !fx.native && needVideoFx() && fx.blur === fxOn("video")) fx.setOverlay(overlayOpts());
    else if (!light) await refreshTrack("video");
  }
  renderEditors();
}
["d-text-on", "d-anim", "d-sticker"].forEach(id => ($(id).onchange = decoChanged));
$("d-text").oninput = () => { clearTimeout(decoTimer); decoTimer = setTimeout(decoChanged, 250); };

// ---------- Imágenes propias ----------
function drawThumbs() {
  const box = $("d-imgs");
  box.innerHTML = "";
  for (const i of deco.images) {
    const el = document.createElement("div");
    el.className = "deco-thumb" + (i.on ? " on" : "");
    el.innerHTML = `<button type="button" class="t-show" title="${i.on ? "Quitar del video" : "Poner en el video"}"><img alt=""></button>
      <button type="button" class="t-del" title="Borrar imagen" aria-label="Borrar imagen">×</button>`;
    el.querySelector("img").src = thumbSrc(i);
    if (i.gif) { el.classList.add("gif"); imgEl(i); }
    el.querySelector(".t-show").onclick = () => { i.on = !i.on; saveDeco(); drawThumbs(); applyDeco(); };
    el.querySelector(".t-del").onclick = () => {
      if (!confirm("¿Borrar esta imagen?")) return;
      deco.images = deco.images.filter(x => x !== i);
      if (i.gif) { gifDel(i.id).catch(() => {}); if (thumbUrl.has(i.id)) URL.revokeObjectURL(thumbUrl.get(i.id)); thumbUrl.delete(i.id); }
      else try { localStorage.removeItem("kc-deco-img-" + i.id); } catch (e) { /* nada */ }
      imgCache.get(i.id)?.frames?.forEach(f => f.bmp.close());
      imgCache.delete(i.id);
      saveDeco(); drawThumbs(); applyDeco();
    };
    box.append(el);
  }
  $("d-img-add").hidden = deco.images.length >= MAX_IMGS;
}
// Reduce la imagen (máximo 512 px por lado) para que pese poco y se guarde en este navegador
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image();
    im.src = url;
    await im.decode();
    const k = Math.min(1, 512 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(im.naturalWidth * k));
    c.height = Math.max(1, Math.round(im.naturalHeight * k));
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
    const webp = c.toDataURL("image/webp", 0.85);
    return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/png");
  } finally { URL.revokeObjectURL(url); }
}
$("d-img-file").onchange = async e => {
  const files = [...e.target.files];
  e.target.value = "";
  const msg = $("d-img-msg");
  msg.textContent = "";
  for (const f of files) {
    if (deco.images.length >= MAX_IMGS) { msg.textContent = `Puedes guardar hasta ${MAX_IMGS} imágenes. Borra alguna para agregar otra.`; break; }
    if (!f.type.startsWith("image/")) continue;
    try {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const n = deco.images.length;
      const item = { id, on: true, x: 0.5 + (n % 3 - 1) * 0.08, y: 0.5 + (n % 3 - 1) * 0.06, s: 1 };
      if (f.type === "image/gif" && "ImageDecoder" in window) {
        // GIF animado: se guarda tal cual (para que siga moviéndose)
        if (f.size > 5 * 1024 * 1024) { msg.textContent = "Ese GIF pesa más de 5 MB. Busca uno más ligero."; continue; }
        const anim = await decodeGif(f);
        if (!anim) throw new Error("GIF sin cuadros");
        await gifPut(id, f);
        item.gif = true;
        imgCache.set(id, anim);
        thumbUrl.set(id, URL.createObjectURL(f));
      } else {
        if (f.type === "image/gif") msg.textContent = "Este navegador no puede mover los GIF: se verá quieto. Prueba con Chrome o Edge.";
        localStorage.setItem("kc-deco-img-" + id, await shrinkImage(f));
      }
      deco.images.push(item);
    } catch (err) {
      console.warn(err);
      msg.textContent = err?.name === "QuotaExceededError" ? "Ya no hay espacio en este navegador. Borra alguna imagen." : "No se pudo abrir esa imagen.";
    }
  }
  saveDeco(); drawThumbs(); applyDeco();
};

// ---------- Arrastrar las decoraciones sobre tu video ----------
// Funciona sobre tu video grande en la llamada y sobre la vista previa de Ajustes.
const editorHosts = () => [isT && session && !share ? tiles.get(uid) : null, $("settings").open ? $("s-preview-wrap") : null].filter(Boolean);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function contentRect(video) {
  const vw = video.videoWidth, vh = video.videoHeight, ew = video.clientWidth, eh = video.clientHeight;
  if (!vw || !vh || !ew || !eh) return null;
  const k = getComputedStyle(video).objectFit === "cover" ? Math.max(ew / vw, eh / vh) : Math.min(ew / vw, eh / vh);
  const w = vw * k, h = vh * k;
  return { x: (ew - w) / 2, y: (eh - h) / 2, w, h, vw, vh };
}
const LABEL = { text: "Texto", sticker: "Figura", img: "Imagen" };
function renderEditors() {
  document.querySelectorAll(".deco-edit").forEach(l => { if (!editorHosts().includes(l.parentElement)) l.remove(); });
  for (const host of editorHosts()) {
    const video = host.querySelector("video");
    let layer = host.querySelector(":scope > .deco-edit");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "deco-edit";
      host.append(layer);
      video.addEventListener("loadedmetadata", renderEditors);
      video.addEventListener("resize", renderEditors);
      resizeObs.observe(host);
    }
    const r = contentRect(video);
    const boxes = r && cam?.raw.video ? overlayBoxes(overlayOpts(), r.vw, r.vh) : [];
    layer.hidden = !boxes.length;
    if (!r) continue;
    Object.assign(layer.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
    layer.innerHTML = "";
    for (const b of boxes) {
      const el = document.createElement("div");
      el.className = "deco-box";
      el.dataset.kind = b.kind;
      if (b.id) el.dataset.id = b.id;
      el.title = `${LABEL[b.kind]}: arrástralo para moverlo` + (b.onlyY ? " (arriba o abajo)" : "");
      placeBox(el, b);
      el.innerHTML = `<span class="db-tag">${LABEL[b.kind]}</span><button type="button" class="db-x" title="Quitar" aria-label="Quitar">×</button><span class="db-rz" title="Cambiar tamaño"></span>`;
      layer.append(el);
    }
  }
}
function placeBox(el, b) {
  Object.assign(el.style, { left: (b.cx - b.w / 2) * 100 + "%", top: (b.cy - b.h / 2) * 100 + "%", width: b.w * 100 + "%", height: b.h * 100 + "%" });
}
const resizeObs = new ResizeObserver(() => renderEditors());

// Lee y escribe la posición y el tamaño de cada elemento
function decoItem(kind, id) {
  if (kind === "text") return { get: () => ({ x: deco.tx, y: deco.ty, s: deco.ts }), set: v => { deco.tx = v.x; deco.ty = v.y; deco.ts = v.s; } };
  if (kind === "sticker") return { get: () => ({ x: deco.sx, y: deco.sy, s: deco.ss }), set: v => { deco.sx = v.x; deco.sy = v.y; deco.ss = v.s; } };
  const i = deco.images.find(x => x.id === id);
  return i && { get: () => ({ x: i.x, y: i.y, s: i.s }), set: v => { i.x = v.x; i.y = v.y; i.s = v.s; } };
}
function removeDeco(kind, id) {
  if (kind === "text") { deco.textOn = false; $("d-text-on").checked = false; }
  if (kind === "sticker") { deco.sticker = ""; $("d-sticker").value = ""; }
  if (kind === "img") { const i = deco.images.find(x => x.id === id); if (i) i.on = false; drawThumbs(); }
  saveDeco(); applyDeco();
}
let dragFrame = 0;
function liveUpdate() {
  if (dragFrame) return;
  dragFrame = requestAnimationFrame(() => {
    dragFrame = 0;
    const fx = cam?.fx.video;
    if (fx && !fx.native) fx.setOverlay(overlayOpts());
  });
}
document.addEventListener("pointerdown", e => {
  const box = e.target.closest(".deco-box");
  if (!box || e.button > 0) return;
  const { kind, id } = box.dataset;
  if (e.target.closest(".db-x")) { e.preventDefault(); return removeDeco(kind, id); }
  const item = decoItem(kind, id);
  if (!item) return;
  e.preventDefault();
  const layer = box.parentElement, lr = layer.getBoundingClientRect();
  const start = item.get(), resize = !!e.target.closest(".db-rz");
  const onlyY = kind === "text" && deco.anim === "slide";
  const cx = lr.left + start.x * lr.width, cy = lr.top + start.y * lr.height;
  const d0 = Math.hypot(e.clientX - cx, e.clientY - cy) || 1;
  box.classList.add("dragging");
  box.setPointerCapture(e.pointerId);
  const move = ev => {
    const v = { ...start };
    if (resize) v.s = clamp(start.s * Math.hypot(ev.clientX - cx, ev.clientY - cy) / d0, 0.3, 3);
    else {
      if (!onlyY) v.x = clamp(start.x + (ev.clientX - e.clientX) / lr.width, 0, 1);
      v.y = clamp(start.y + (ev.clientY - e.clientY) / lr.height, 0, 1);
    }
    item.set(v);
    const r = contentRect(layer.parentElement.querySelector("video"));
    const find = () => r && overlayBoxes(overlayOpts(), r.vw, r.vh).find(x => x.kind === kind && (x.id || "") === (id || ""));
    let b = find();
    if (b) {
      // Que no se salga del cuadro (si cabe completo)
      const keep = (c, w) => (w >= 1 ? 0.5 : clamp(c, w / 2, 1 - w / 2));
      const fixed = { ...v, x: onlyY ? v.x : keep(v.x, b.w), y: keep(v.y, b.h) };
      if (fixed.x !== v.x || fixed.y !== v.y) { item.set(fixed); b = find(); }
      placeBox(box, b);
    }
    liveUpdate();
  };
  const up = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    box.removeEventListener("pointercancel", up);
    saveDeco();
    renderEditors();
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", up);
});
// Rueda del ratón sobre un elemento: más grande o más chico
let wheelTimer = 0;
document.addEventListener("wheel", e => {
  const box = e.target.closest(".deco-box");
  if (!box) return;
  e.preventDefault();
  const item = decoItem(box.dataset.kind, box.dataset.id);
  if (!item) return;
  const v = item.get();
  item.set({ ...v, s: clamp(v.s * (e.deltaY < 0 ? 1.08 : 1 / 1.08), 0.3, 3) });
  liveUpdate();
  renderEditors();
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(saveDeco, 300);
}, { passive: false });

$("s-mic").onchange = e => changeDevice("audio", e.target.value);
$("s-cam").onchange = e => changeDevice("video", e.target.value);
$("s-spk").onchange = e => {
  setPref("spk", e.target.value);
  document.querySelectorAll("#tiles audio").forEach(a => a.setSinkId?.(e.target.value).catch(() => {}));
};

// Tono de prueba por la bocina elegida
$("s-test").onclick = async () => {
  const ctx = ensureAudioCtx();
  const dest = ctx.createMediaStreamDestination();
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = 523;
  g.gain.setValueAtTime(0.0001, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
  o.connect(g).connect(dest);
  const a = new Audio();
  a.srcObject = dest.stream;
  if (pref("spk") && a.setSinkId) await a.setSinkId(pref("spk")).catch(() => {});
  await a.play().catch(() => {});
  o.start();
  o.stop(ctx.currentTime + 1);
  $("s-spk-msg").textContent = "¿Escuchaste un tono? Si no, elige otra bocina o sube el volumen del equipo.";
  setTimeout(() => { a.srcObject = null; }, 1200);
};

// ---------- Estado de la conexión (diagnóstico) ----------
// Muestra, cada 2 segundos, cómo va tu conexión y lo que recibes de cada persona.
let diagTimer = 0;
const LIMIT_TXT = { cpu: "tu equipo va al límite (cierra programas o apaga el desenfoque)", bandwidth: "tu internet de subida no alcanza", other: "otro motivo" };
const kb = v => (v == null ? "–" : v >= 1000 ? (v / 1000).toFixed(1) + " Mb/s" : v + " kb/s");
const ms = v => (v == null ? "–" : v + " ms");
async function drawDiag() {
  if (!session || !$("s-diag").open) return;
  let st;
  try { st = await session.stats(); } catch (e) { return; }
  const names = id => tiles.get(id)?.querySelector(".nm")?.textContent || id;
  const head = st.mode === "sfu" ? "Servidor de video (cada quien envía una vez)" : "Directa entre navegadores (malla)";
  const me = st.mode === "sfu" ? st.server : null;
  let up = 0, res = "", fps = 0, limit = "";
  if (me) ({ upKbps: up, sendRes: res, sendFps: fps, limit } = me);
  else st.peers.forEach(p => { up += p.upKbps || 0; res ||= p.sendRes; fps = Math.max(fps, p.sendFps || 0); limit ||= p.limit; });
  const rows = st.peers.map(p => `<tr><td>${esc(names(p.uid))}</td><td>${ms(p.rtt ?? me?.rtt)}</td><td>${kb(p.downKbps)}</td>
    <td>${p.resIn || "–"}${p.fpsIn ? " · " + p.fpsIn + " fps" : ""}</td><td>${p.loss == null ? "–" : p.loss + " %"}</td>
    ${me ? "" : `<td>${p.route === "relay" ? "TURN" : p.route || "–"}</td>`}</tr>`).join("");
  $("diag-body").innerHTML = `
    <p><strong>Conexión:</strong> ${head}${me ? ` · ping al servidor ${ms(me.rtt)} · ruta ${me.route === "relay" ? "por TURN" : me.route || "–"}` : ""}</p>
    <p><strong>Envías:</strong> ${kb(up)} · ${res || "sin video"}${fps ? " · " + fps + " fps" : ""}${me ? ` · recibes ${kb(me.downKbps)} en total` : ""}</p>
    ${limit ? `<p class="warn">⚠ Tu video se está reduciendo: ${LIMIT_TXT[limit] || limit}.</p>` : ""}
    ${rows ? `<table><thead><tr><th>Persona</th><th>Ping</th><th>Recibes</th><th>Video</th><th>Pérdida</th>${me ? "" : "<th>Ruta</th>"}</tr></thead><tbody>${rows}</tbody></table>` : "<p class='muted'>Todavía no hay nadie más en la llamada.</p>"}
    <p class="muted">Pérdida mayor a 5 % o ping mayor a 300 ms = mala red de esa persona (o la tuya, si les pasa a todos).</p>`;
}
$("s-diag").addEventListener("toggle", () => {
  clearInterval(diagTimer);
  if ($("s-diag").open) { drawDiag(); diagTimer = setInterval(drawDiag, 2000); }
});

$("s-close").onclick = () => $("settings").close();
$("settings").addEventListener("close", () => {
  meter("settings", null);
  $("s-preview").srcObject = null;
  clearInterval(diagTimer);
  $("s-diag").open = false;
  renderEditors();
  if (!session) closeCam(); // cámara de prueba: se apaga al cerrar

});
navigator.mediaDevices.addEventListener?.("devicechange", () => { if ($("settings").open) fillDevices(); });

// ---------- Desde Mis clases: envivo.html?grupo=<id> inicia (o retoma) la llamada con esa clase ----------
if (isT) {
  const g = new URLSearchParams(location.search).get("grupo");
  if (g && groups.some(x => x.id === g)) {
    history.replaceState(null, "", location.pathname); // que al recargar no se inicie otra
    const { get } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js");
    const open = Object.entries((await get(ref(rtdb, "calls"))).val() || {})
      .map(([id, c]) => ({ id, ...c })).find(c => c.by === uid && c.groupId === g);
    if (open) enter(open);
    else { $("t-who").value = "g:" + g; $("t-go").click(); }
  }
}
