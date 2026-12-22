import { db, requireRole, logout, applySiteName, esc } from "./firebase.js?v=20261221b";
import { collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { ref, onValue } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { rtdb, watchMyCalls, createCall, endCall, joinCall } from "./llamada.js?v=20261221b";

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

// ================= Dentro de la llamada =================
let session = null;
const tiles = new Map(); // uid → elemento

function tile(id, name) {
  let t = tiles.get(id);
  if (!t) {
    t = document.createElement("div");
    t.className = "tile" + (id === uid ? " me" : "");
    // El video siempre va en silencio (así nunca lo bloquea el navegador); el sonido va en su propio <audio>
    t.innerHTML = `<video autoplay playsinline muted></video>${id === uid ? "" : "<audio autoplay></audio>"}
      <div class="avatar-ph"></div><div class="label"><span class="nm"></span> <span class="ic"></span></div><div class="state"></div>`;
    $("tiles").append(t);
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
  const t = tile(id);
  t.querySelector(".ic").textContent = info.mic === false ? "🔇" : "";
  t.classList.toggle("cam-off", info.cam === false);
  t.classList.toggle("teacher", !!info.teacher);
}
function layout() {
  const n = tiles.size;
  $("tiles").dataset.n = String(Math.min(n, 9));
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

  // Cámara y micrófono (si los niega, entra solo a ver y escuchar)
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15, max: 20 }, facingMode: "user" }
    });
  } catch (e) {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e2) { stream = null; }
  }

  $("lobby").hidden = true;
  $("districts").hidden = true;
  $("room").hidden = false;
  $("room-title").textContent = call.label || "Videollamada";
  $("b-muteall").hidden = !isT;
  $("b-leave").innerHTML = isT ? "⏹ <span>Terminar llamada</span>" : "📴 <span>Salir</span>";
  note(stream ? "" : "No se pudo usar tu cámara ni tu micrófono: estás en la llamada solo para ver y escuchar. Revisa los permisos del navegador.");
  if (stream && !stream.getVideoTracks().length) note("No se pudo usar tu cámara: solo se comparte tu micrófono.");

  const mine = tile(uid, `${myName} (tú)`);
  if (stream) mine.querySelector("video").srcObject = stream;
  setIcons(uid, { mic: !!stream?.getAudioTracks().length, cam: !!stream?.getVideoTracks().length, teacher: isT });
  syncButtons(stream);

  try {
    session = await joinCall({ id: call.id, me: uid, name: myName, teacher: isT, stream }, {
      onPeer: (id, info) => { tile(id, info.name || "?"); setIcons(id, info); },
      onPeerLeft: id => { tiles.get(id)?.remove(); tiles.delete(id); layout(); },
      onStream: (id, s) => {
        const t = tile(id);
        const v = t.querySelector("video"), a = t.querySelector("audio");
        const vt = s.getVideoTracks(), at = s.getAudioTracks();
        // Se rearma cada vez que llega una pista para que el navegador tome las nuevas
        if (vt.length && !sameTracks(v.srcObject, vt)) { v.srcObject = new MediaStream(vt); v.play().catch(() => {}); }
        if (a && at.length && !sameTracks(a.srcObject, at)) { a.srcObject = new MediaStream(at); playAudio(a); }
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
  tiles.forEach(t => t.querySelectorAll("video, audio").forEach(m => (m.srcObject = null)));
  $("b-sound").hidden = true;
  tiles.forEach(t => t.remove());
  tiles.clear();
  $("room").hidden = true;
  $("lobby").hidden = false;
  $("districts").hidden = isT;
  note("");
  if (msg) alert(msg);
}

// Al cerrar o recargar la página, salir de la llamada (al profe, además, se le termina por la desconexión)
window.addEventListener("pagehide", () => session?.leave());
