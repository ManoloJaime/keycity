import { db, requireRole, logout, applySiteName, esc } from "./firebase.js?v=20261221g";
import { collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { ref, onValue } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { rtdb, watchMyCalls, createCall, endCall, joinCall } from "./llamada.js?v=20261221g";
import { noiseFilter, videoPipeline, hasOverlay } from "./efectos.js?v=20261221g";

const { user, profile } = await requireRole(["teacher", "student"]);
const isT = profile.role === "teacher";
const uid = user.uid;
const $ = id => document.getElementById(id);
applySiteName();
$("logout").onclick = logout;
$("back-panel").hidden = !isT;
$("districts").hidden = isT;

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
  groups = gs.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  students = us.docs.map(d => ({ id: d.id, ...d.data() })).filter(s => s.active === true)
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
      await enter({ id: callId, label, kind: k === "g" ? "group" : "one" });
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
const videoC = cam => ({ ...(cam ? { deviceId: { exact: cam } } : { facingMode: "user" }),
  width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15, max: 20 } });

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
const fxOn = kind => pref(kind === "audio" ? "noise" : "blur") === "1";
// Decoraciones (solo el profe): texto animado y figura en una esquina
const DECO_DEFAULT = { textOn: false, text: "¡Bienvenidos!", anim: "bounce", pos: "top", sticker: "", corner: "br" };
const getDeco = () => { try { return { ...DECO_DEFAULT, ...JSON.parse(pref("deco") || "{}") }; } catch (e) { return { ...DECO_DEFAULT }; } };
const overlayOpts = () => {
  if (!isT) return {};
  const d = getDeco();
  return { text: d.textOn ? d.text : "", anim: d.anim, pos: d.pos, sticker: d.sticker, corner: d.corner };
};
const needVideoFx = () => fxOn("video") || hasOverlay(overlayOpts());
// Con texto encima, tu imagen ya no se muestra como espejo (si no, verías las letras al revés)
function updateMirror() {
  const off = hasOverlay(overlayOpts());
  tiles.get(uid)?.classList.toggle("no-mirror", off);
  $("s-preview").classList.toggle("no-mirror", off);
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
  const old = cam.out.getTracks().find(t => t.kind === kind);
  const oldFx = cam.fx[kind];
  cam.fx[kind] = null;
  const t = await outTrack(kind);
  if (!cam) { t?.stop(); return; }
  if (old && t) t.enabled = old.enabled; // respeta si lo tenías apagado
  if (session) session.replaceTrack(kind, t, { stop: false });
  else { if (old) cam.out.removeTrack(old); if (t) cam.out.addTrack(t); }
  if (oldFx && (oldFx.native || oldFx.track !== t)) oldFx.stop();
  const me = tiles.get(uid);
  if (me && kind === "video") me.querySelector("video").srcObject = cam.out;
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
    session = await joinCall({ id: call.id, me: uid, name: myName, teacher: isT, stream }, {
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
  } catch (e) {
    console.error(e);
    finish("No se pudo entrar a la llamada. Revisa las reglas de Realtime Database (callPeers y callSignal).");
    return;
  }

  $("b-settings").onclick = () => openSettings();
  $("b-mic").onclick = () => toggle("audio");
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
  const a = stream?.getAudioTracks()[0], v = stream?.getVideoTracks()[0];
  for (const [id, t] of [["b-mic", a], ["b-cam", v]]) {
    const on = !!t?.enabled;
    $(id).classList.toggle("on", on);
    $(id).setAttribute("aria-pressed", String(on));
    $(id).disabled = !t;
  }
}

function finish(msg) {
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
  meter("settings", s?.getAudioTracks()[0], $("s-level"));
}

async function openSettings() {
  ensureAudioCtx();
  if (!cam) await openCam(); // en la sala de espera: cámara y micrófono de prueba
  initFxControls();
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
    const d = getDeco();
    $("d-text-on").checked = d.textOn; $("d-text").value = d.text; $("d-anim").value = d.anim; $("d-pos").value = d.pos;
    $("d-sticker").value = d.sticker; $("d-corner").value = d.corner;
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
async function decoChanged() {
  setPref("deco", JSON.stringify({
    textOn: $("d-text-on").checked, text: $("d-text").value.slice(0, 30) || DECO_DEFAULT.text,
    anim: $("d-anim").value, pos: $("d-pos").value, sticker: $("d-sticker").value, corner: $("d-corner").value
  }));
  updateMirror();
  if (!cam?.raw.video) return;
  const fx = cam.fx.video;
  if (fx && !fx.native && needVideoFx() && fx.blur === fxOn("video")) fx.setOverlay(overlayOpts());
  else await refreshTrack("video");
}
["d-text-on", "d-anim", "d-pos", "d-sticker", "d-corner"].forEach(id => ($(id).onchange = decoChanged));
$("d-text").oninput = () => { clearTimeout(decoTimer); decoTimer = setTimeout(decoChanged, 250); };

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

$("s-close").onclick = () => $("settings").close();
$("settings").addEventListener("close", () => {
  meter("settings", null);
  $("s-preview").srcObject = null;
  if (!session) closeCam(); // cámara de prueba: se apaga al cerrar

});
navigator.mediaDevices.addEventListener?.("devicechange", () => { if ($("settings").open) fillDevices(); });
