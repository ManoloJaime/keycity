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
import { app } from "./firebase.js?v=20261221c";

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
  const media = () => ({
    cam: !!stream?.getVideoTracks()[0]?.enabled,
    mic: !!stream?.getAudioTracks()[0]?.enabled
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
      if (pc.connectionState === "connected") limitBitrate(pc);
      // Un reintento si la conexión falla (por ejemplo, al cambiar de red)
      if (pc.connectionState === "failed" && me < uid && !p.retried) { p.retried = true; offer(uid, true); }
    };
    return p;
  }

  // Calidad según cuántos hay: con más gente, menos bits por persona
  function limitBitrate(pc) {
    const max = peers.size > 3 ? 250000 : 600000;
    pc.getSenders().filter(s => s.track?.kind === "video").forEach(s => {
      const prm = s.getParameters();
      if (!prm.encodings?.length) prm.encodings = [{}];
      prm.encodings[0].maxBitrate = max;
      s.setParameters(prm).catch(() => {});
    });
  }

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
    send(uid, { type: "offer", sdp: o.sdp });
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
        send(m.from, { type: "answer", sdp: a.sdp });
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
  }));
  offs.push(onChildChanged(peersRef, s => {
    if (s.key === me) return;
    const p = peers.get(s.key);
    if (p) { p.info = s.val() || {}; hooks.onPeer?.(s.key, p.info); }
  }));
  offs.push(onChildRemoved(peersRef, s => {
    if (s.key === me) return;
    peers.get(s.key)?.pc.close();
    peers.delete(s.key);
    hooks.onPeerLeft?.(s.key);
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
    // Cambiar de micrófono o cámara sin salir de la llamada
    replaceTrack(kind, track) {
      if (stream) {
        stream.getTracks().filter(t => t.kind === kind).forEach(t => { stream.removeTrack(t); t.stop(); });
        if (track) stream.addTrack(track);
      }
      peers.forEach(p => p.pc.getTransceivers().forEach(tr => {
        if (tr.receiver.track?.kind === kind) tr.sender.replaceTrack(track).catch(e => console.warn("replaceTrack", e));
      }));
      update(myPeer, media()).catch(() => {});
    }
  };
}
