// Videollamadas de Key City: video directo entre navegadores (WebRTC).
// Firebase Realtime Database solo sirve para que los navegadores se encuentren:
//   calls/{id}               → datos de la llamada (la crea y la borra el profe)
//   callPeers/{id}/{uid}     → quién está dentro, con cámara/micrófono encendidos o no
//   callSignal/{id}/{uid}/…  → mensajes de conexión (oferta, respuesta, candidatos) para ese usuario
// Cada participante se conecta con cada uno de los demás ("malla"): pensado para grupos de hasta ~7.
import {
  getDatabase, ref, set, update, remove, push, onValue, onChildAdded, onChildRemoved, onChildChanged,
  onDisconnect, query, orderByChild, equalTo, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { app } from "./firebase.js?v=20261221l";

export const rtdb = getDatabase(app);

// Servidores para atravesar routers. STUN es gratis; si en alguna red (escuela, datos del celular)
// la llamada no conecta, hay que agregar aquí un servidor TURN, por ejemplo:
// { urls: "turn:servidor:3478", username: "…", credential: "…" }
export const ICE_SERVERS = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }
];

// ---------- Llamadas activas visibles para un alumno (su grupo o 1 a 1 con él) ----------
export function watchMyCalls({ uid, groupId }, onChange) {
  const found = { group: {}, one: {} };
  const emit = () => onChange([...Object.values(found.group), ...Object.values(found.one)]
    .sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0)));
  const offs = [];
  if (groupId) offs.push(onValue(query(ref(rtdb, "calls"), orderByChild("groupId"), equalTo(groupId)), s => {
    found.group = Object.fromEntries(Object.entries(s.val() || {}).map(([id, c]) => [id, { id, ...c }]));
    emit();
  }, e => console.warn("calls (grupo):", e.code)));
  offs.push(onValue(query(ref(rtdb, "calls"), orderByChild("studentUid"), equalTo(uid)), s => {
    found.one = Object.fromEntries(Object.entries(s.val() || {}).map(([id, c]) => [id, { id, ...c }]));
    emit();
  }, e => console.warn("calls (1 a 1):", e.code)));
  return () => offs.forEach(off => off());
}

// ---------- El profe crea y termina llamadas ----------
export async function createCall({ teacherUid, teacherName, kind, groupId = null, studentUid = null, label }) {
  const callRef = push(ref(rtdb, "calls"));
  await set(callRef, { by: teacherUid, byName: teacherName, kind, groupId, studentUid, label, startedAt: serverTimestamp() });
  return callRef.key;
}
export async function endCall(id) {
  await update(ref(rtdb), { [`calls/${id}`]: null, [`callPeers/${id}`]: null, [`callSignal/${id}`]: null });
}

// ---------- Entrar a una llamada ----------
// hooks: onPeer(uid, info) · onPeerLeft(uid) · onStream(uid, stream) · onState(uid, estado) · onEnded() · onMuteAll()
export async function joinCall({ id, me, name, teacher, stream }, hooks = {}) {
  const peers = new Map(); // uid → { pc, pending: [], info, retried }
  const offs = [];
  let left = false;

  const myPeer = ref(rtdb, `callPeers/${id}/${me}`);
  const inbox = ref(rtdb, `callSignal/${id}/${me}`);
  const send = (to, msg) => push(ref(rtdb, `callSignal/${id}/${to}`), { from: me, ...msg }).catch(e => console.warn("señal:", e.code));

  await remove(inbox).catch(() => {});
  await onDisconnect(myPeer).remove();
  if (teacher) {
    // Si el profe se desconecta, la llamada termina para todos
    await onDisconnect(ref(rtdb, `calls/${id}`)).remove();
    await onDisconnect(ref(rtdb, `callPeers/${id}`)).remove();
    await onDisconnect(ref(rtdb, `callSignal/${id}`)).remove();
  }
  // micFlag: al compartir pantalla con sonido, lo que se envía es una mezcla; el micrófono real se indica aparte
  let micFlag = null;
  const media = () => ({
    cam: !!stream?.getVideoTracks()[0]?.enabled,
    mic: micFlag ?? !!stream?.getAudioTracks()[0]?.enabled
  });
  await set(myPeer, { name, teacher: !!teacher, ...media(), at: serverTimestamp() });

  function connection(uid) {
    if (peers.has(uid)) return peers.get(uid);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const p = { pc, pending: [], info: {}, retried: false };
    peers.set(uid, p);
    const remoteStream = new MediaStream();
    pc.ontrack = e => {
      if (!remoteStream.getTracks().includes(e.track)) remoteStream.addTrack(e.track);
      hooks.onStream?.(uid, remoteStream);
      // Algunas pistas llegan "en pausa" y se activan después: avisar otra vez
      e.track.onunmute = () => hooks.onStream?.(uid, remoteStream);
    };
    pc.onicecandidate = e => { if (e.candidate) send(uid, { type: "ice", cand: JSON.stringify(e.candidate) }); };
    pc.onconnectionstatechange = () => {
      hooks.onState?.(uid, pc.connectionState);
      if (pc.connectionState === "connected") applyQuality();
      // Un reintento si la conexión falla (por ejemplo, al cambiar de red)
      if (pc.connectionState === "failed" && me < uid && !p.retried) { p.retried = true; offer(uid, true); }
    };
    return p;
  }

  // ---------- Calidad según quién ve a quién ----------
  // Tu cámara se captura en 640×360; aquí se decide qué tanto se reduce para cada persona.
  //  · Profe → todos: buena calidad.
  //  · Alumno → profe: calidad media (el profe necesita ver bien a cada alumno).
  //  · Alumno → compañeros: miniatura, salvo cuando está hablando.
  //  · Si tu página está oculta (otra pestaña o app), no se manda video.
  let speaking = false, sharing = false;
  const tierFor = uid => {
    const n = peers.size + 1;
    // Pantalla compartida: resolución completa (para leer texto), pocos cuadros por segundo
    if (sharing) return { scale: 1, fps: 10, br: n <= 4 ? 1200000 : n <= 8 ? 800000 : 550000 };
    const toTeacher = !!peers.get(uid)?.info?.teacher;
    if (teacher) return { scale: 1, fps: 15, br: n <= 4 ? 600000 : n <= 8 ? 400000 : 280000 };
    if (n <= 3) return { scale: 1, fps: 15, br: 450000 };              // llamada 1 a 1 o de tres
    if (toTeacher) return { scale: 1.5, fps: 15, br: 300000 };          // 427×240
    if (speaking) return { scale: 2, fps: 15, br: 220000 };             // 320×180
    return { scale: 4, fps: 10, br: 80000 };                            // 160×90
  };
  function applyQuality() {
    const hidden = document.visibilityState === "hidden";
    peers.forEach((p, uid) => {
      if (p.pc.connectionState !== "connected") return;
      const t = tierFor(uid);
      p.pc.getSenders().filter(snd => snd.track?.kind === "video").forEach(snd => {
        const prm = snd.getParameters();
        if (!prm.encodings?.length) prm.encodings = [{}];
        // Al compartir pantalla sigues enviando aunque cambies de pestaña o de programa
        Object.assign(prm.encodings[0], { active: sharing || !hidden, maxBitrate: t.br, maxFramerate: t.fps, scaleResolutionDownBy: t.scale });
        prm.degradationPreference = sharing ? "maintain-resolution" : "balanced";
        snd.setParameters(prm).catch(() => {});
      });
    });
  }
  const onVisibility = () => applyQuality();
  document.addEventListener("visibilitychange", onVisibility);

  // Audio ligero: Opus con DTX (casi no manda datos mientras estás callado), en mono y a 28 kbps.
  // Se ajusta la descripción que le mandamos al otro: así su navegador nos envía el audio así.
  const lightAudio = sdp => {
    const pt = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];
    if (!pt) return sdp;
    return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\r\n]*)`), (line, prm) => {
      const extra = ["usedtx=1", "maxaveragebitrate=28000", "stereo=0"].filter(x => !prm.includes(x.split("=")[0]));
      return extra.length ? `a=fmtp:${pt} ${prm};${extra.join(";")}` : line;
    });
  };

  // Quien ofrece crea los canales de audio y video; quien responde usa los que le llegan (attachLocal)
  function addTransceivers(pc) {
    if (pc.getTransceivers().length) return;
    for (const kind of ["audio", "video"]) {
      const track = stream?.getTracks().find(t => t.kind === kind);
      if (track) pc.addTransceiver(track, { direction: "sendrecv", streams: [stream] });
      else pc.addTransceiver(kind, { direction: "recvonly" });
    }
  }
  function attachLocal(pc) {
    for (const tr of pc.getTransceivers()) {
      const kind = tr.receiver.track?.kind;
      const track = stream?.getTracks().find(t => t.kind === kind);
      if (track && !tr.sender.track) {
        tr.sender.replaceTrack(track);
        tr.sender.setStreams?.(stream);
        tr.direction = "sendrecv";
      }
    }
  }

  async function offer(uid, restart = false) {
    const { pc } = connection(uid);
    addTransceivers(pc);
    const o = await pc.createOffer(restart ? { iceRestart: true } : undefined);
    await pc.setLocalDescription(o);
    send(uid, { type: "offer", sdp: lightAudio(o.sdp) });
  }

  async function flush(p) {
    for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
  }

  // Mensajes que me mandan
  offs.push(onChildAdded(inbox, async snap => {
    const m = snap.val();
    remove(snap.ref).catch(() => {});
    if (!m?.from || left) return;
    const p = connection(m.from);
    try {
      if (m.type === "offer") {
        await p.pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
        attachLocal(p.pc);
        await flush(p);
        const a = await p.pc.createAnswer();
        await p.pc.setLocalDescription(a);
        send(m.from, { type: "answer", sdp: lightAudio(a.sdp) });
      } else if (m.type === "answer") {
        await p.pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
        await flush(p);
      } else if (m.type === "ice") {
        const c = JSON.parse(m.cand);
        if (p.pc.remoteDescription) await p.pc.addIceCandidate(c).catch(() => {});
        else p.pending.push(c);
      }
    } catch (e) { console.warn("conexión con", m.from, e); }
  }));

  // Quién entra y quién sale. Para no chocar, de cada pareja ofrece el de uid "menor".
  const peersRef = ref(rtdb, `callPeers/${id}`);
  offs.push(onChildAdded(peersRef, s => {
    if (s.key === me || left) return;
    const p = connection(s.key);
    p.info = s.val() || {};
    hooks.onPeer?.(s.key, p.info);
    if (me < s.key) offer(s.key).catch(e => console.warn(e));
    applyQuality();
  }));
  offs.push(onChildChanged(peersRef, s => {
    if (s.key === me) return;
    const p = peers.get(s.key);
    if (p) { p.info = s.val() || {}; hooks.onPeer?.(s.key, p.info); applyQuality(); }
  }));
  offs.push(onChildRemoved(peersRef, s => {
    if (s.key === me) return;
    peers.get(s.key)?.pc.close();
    peers.delete(s.key);
    hooks.onPeerLeft?.(s.key);
    applyQuality();
  }));

  // La llamada terminó o el profe silenció a todos (solo cuenta si pasa después de entrar)
  let lastMute;
  offs.push(onValue(ref(rtdb, `calls/${id}`), s => {
    if (left) return;
    const c = s.val();
    if (!c) { leave(); hooks.onEnded?.(); return; }
    if (lastMute === undefined) { lastMute = c.muteAll || 0; return; }
    if (!teacher && c.muteAll && c.muteAll !== lastMute) { lastMute = c.muteAll; hooks.onMuteAll?.(); }
  }));

  function leave() {
    if (left) return;
    left = true;
    document.removeEventListener("visibilitychange", onVisibility);
    offs.forEach(off => off());
    peers.forEach(p => p.pc.close());
    peers.clear();
    remove(myPeer).catch(() => {});
    remove(inbox).catch(() => {});
    onDisconnect(myPeer).cancel().catch(() => {});
    stream?.getTracks().forEach(t => t.stop());
  }

  return {
    leave,
    setMedia(kind, on) {
      stream?.getTracks().filter(t => t.kind === kind).forEach(t => (t.enabled = on));
      update(myPeer, media()).catch(() => {});
    },
    muteAll: () => update(ref(rtdb, `calls/${id}`), { muteAll: Date.now() }),
    count: () => peers.size + 1,
    // Lo llama la página según tu micrófono: al hablar, tus compañeros te ven en mejor calidad
    setSpeaking(on) { if (on !== speaking) { speaking = on; applyQuality(); } },
    // Compartir pantalla: cambia la calidad del video que envías
    setSharing(on) { sharing = !!on; applyQuality(); },
    setMicFlag(on) { micFlag = on; update(myPeer, media()).catch(() => {}); },
    // Cambiar de micrófono o cámara sin salir de la llamada
    // stop: false cuando la pista vieja sigue en uso (p. ej. la cámara original debajo de un efecto)
    replaceTrack(kind, track, { stop = true } = {}) {
      if (stream) {
        stream.getTracks().filter(t => t.kind === kind).forEach(t => { stream.removeTrack(t); if (stop) t.stop(); });
        if (track) stream.addTrack(track);
      }
      peers.forEach(p => p.pc.getTransceivers().forEach(tr => {
        if (tr.receiver.track?.kind === kind) tr.sender.replaceTrack(track).catch(e => console.warn("replaceTrack", e));
      }));
      update(myPeer, media()).catch(() => {});
      setTimeout(applyQuality, 300);
    }
  };
}
