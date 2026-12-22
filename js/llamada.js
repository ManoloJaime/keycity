// Videollamadas de Key City: video directo entre navegadores (WebRTC).
// Firebase Realtime Database solo sirve para que los navegadores se encuentren:
//   calls/{id}               → datos de la llamada (la crea y la borra el profe)
//   callPeers/{id}/{uid}     → quién está dentro, con cámara/micrófono encendidos o no
//   callSignal/{id}/{uid}/…  → mensajes de conexión (oferta, respuesta, candidatos) para ese usuario
// Dos formas de llevar el video:
//  · "mesh": cada participante se conecta con cada uno de los demás. Sin servidor; para grupos chicos.
//  · "sfu":  cada quien manda su video una sola vez a Cloudflare Realtime y de ahí se reparte.
//            Las operaciones pasan por tu Worker (CALL_SERVER en firebase-config.js), que guarda la clave.
import {
  getDatabase, ref, set, update, remove, push, onValue, onChildAdded, onChildRemoved, onChildChanged,
  onDisconnect, query, orderByChild, equalTo, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { app, auth, CALL_SERVER } from "./firebase.js?v=c1d32764";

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

// Forma de las llamadas nuevas: con servidor si está configurado
export const callMode = () => (CALL_SERVER ? "sfu" : "mesh");

// ---------- El profe crea y termina llamadas ----------
export async function createCall({ teacherUid, teacherName, kind, groupId = null, studentUid = null, label }) {
  const callRef = push(ref(rtdb, "calls"));
  const mode = callMode(); // todos los de una llamada usan la misma forma
  await set(callRef, { by: teacherUid, byName: teacherName, kind, groupId, studentUid, label, mode, startedAt: serverTimestamp() });
  return callRef.key;
}
export async function endCall(id) {
  await update(ref(rtdb), { [`calls/${id}`]: null, [`callPeers/${id}`]: null, [`callSignal/${id}`]: null });
}

// ---------- Entrar a una llamada ----------
// hooks: onPeer(uid, info) · onPeerLeft(uid) · onStream(uid, stream) · onState(uid, estado) · onEnded() · onMuteAll()
// mode: "mesh" o "sfu" (el que dice la llamada)
export async function joinCall({ id, me, name, teacher, stream, mode = "mesh" }, hooks = {}) {
  const offs = [];
  const infos = new Map(); // uid → lo que publica en callPeers
  let left = false;

  const myPeer = ref(rtdb, `callPeers/${id}/${me}`);
  // micFlag: al compartir pantalla con sonido, lo que se envía es una mezcla; el micrófono real se indica aparte
  let micFlag = null;
  const media = () => ({
    cam: !!stream?.getVideoTracks()[0]?.enabled,
    mic: micFlag ?? !!stream?.getAudioTracks()[0]?.enabled
  });

  const ctx = { id, me, teacher, stream, hooks, infos, isLeft: () => left, setMine: v => update(myPeer, v).catch(() => {}) };
  const tr = mode === "sfu" && CALL_SERVER ? await sfuTransport(ctx) : meshTransport(ctx);

  await onDisconnect(myPeer).remove();
  if (teacher) {
    // Si el profe se desconecta, la llamada termina para todos
    await onDisconnect(ref(rtdb, `calls/${id}`)).remove();
    await onDisconnect(ref(rtdb, `callPeers/${id}`)).remove();
    await onDisconnect(ref(rtdb, `callSignal/${id}`)).remove();
  }
  await set(myPeer, { name, teacher: !!teacher, ...media(), ...tr.mine(), at: serverTimestamp() });

  // Quién entra y quién sale
  const peersRef = ref(rtdb, `callPeers/${id}`);
  offs.push(onChildAdded(peersRef, s => {
    if (s.key === me || left) return;
    infos.set(s.key, s.val() || {});
    hooks.onPeer?.(s.key, infos.get(s.key));
    tr.peerAdded(s.key);
  }));
  offs.push(onChildChanged(peersRef, s => {
    if (s.key === me || left) return;
    const before = infos.get(s.key) || {};
    infos.set(s.key, s.val() || {});
    hooks.onPeer?.(s.key, infos.get(s.key));
    tr.peerChanged(s.key, before);
  }));
  offs.push(onChildRemoved(peersRef, s => {
    if (s.key === me) return;
    infos.delete(s.key);
    tr.peerRemoved(s.key);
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

  const onVisibility = () => tr.applyQuality();
  document.addEventListener("visibilitychange", onVisibility);

  function leave() {
    if (left) return;
    left = true;
    document.removeEventListener("visibilitychange", onVisibility);
    offs.forEach(off => off());
    tr.close();
    remove(myPeer).catch(() => {});
    onDisconnect(myPeer).cancel().catch(() => {});
    stream?.getTracks().forEach(t => t.stop());
  }

  return {
    leave,
    mode: tr.mode,
    setMedia(kind, on) {
      stream?.getTracks().filter(t => t.kind === kind).forEach(t => (t.enabled = on));
      tr.applyQuality();
      update(myPeer, media()).catch(() => {});
    },
    muteAll: () => update(ref(rtdb, `calls/${id}`), { muteAll: Date.now() }),
    count: () => infos.size + 1,
    // Lo llama la página según tu micrófono: al hablar, tus compañeros te ven en mejor calidad
    setSpeaking(on) { tr.setSpeaking(on); },
    // Compartir pantalla: cambia la calidad del video que envías
    setSharing(on) { tr.setSharing(!!on); },
    setMicFlag(on) { micFlag = on; update(myPeer, media()).catch(() => {}); },
    // Cambiar de micrófono o cámara sin salir de la llamada
    // stop: false cuando la pista vieja sigue en uso (p. ej. la cámara original debajo de un efecto)
    replaceTrack(kind, track, { stop = true } = {}) {
      if (stream) {
        stream.getTracks().filter(t => t.kind === kind).forEach(t => { stream.removeTrack(t); if (stop) t.stop(); });
        if (track) stream.addTrack(track);
      }
      tr.replaceTrack(kind, track);
      update(myPeer, media()).catch(() => {});
    },
    // Estado de la conexión (para el panel de diagnóstico)
    stats: () => tr.stats()
  };
}

// Audio ligero: Opus con DTX (casi no manda datos mientras estás callado), en mono y a 28 kbps.
// Se ajusta la descripción del otro lado: así nuestro navegador envía el audio así.
function lightAudio(sdp) {
  const pt = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];
  if (!pt) return sdp;
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\r\n]*)`), (line, prm) => {
    const extra = ["usedtx=1", "maxaveragebitrate=28000", "stereo=0"].filter(x => !prm.includes(x.split("=")[0]));
    return extra.length ? `a=fmtp:${pt} ${prm};${extra.join(";")}` : line;
  });
}

// =====================================================================
// Malla: cada navegador se conecta con cada uno de los demás
// callSignal/{id}/{uid}/… guarda los mensajes de conexión (oferta, respuesta, candidatos)
// =====================================================================
function meshTransport({ id, me, teacher, stream, hooks, infos, isLeft }) {
  const peers = new Map(); // uid → { pc, pending: [], retried }
  const offs = [];
  const inbox = ref(rtdb, `callSignal/${id}/${me}`);
  const send = (to, msg) => push(ref(rtdb, `callSignal/${id}/${to}`), { from: me, ...msg }).catch(e => console.warn("señal:", e.code));
  remove(inbox).catch(() => {});

  function connection(uid) {
    if (peers.has(uid)) return peers.get(uid);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const p = { pc, pending: [], retried: false };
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
    const toTeacher = !!infos.get(uid)?.teacher;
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
    if (!m?.from || isLeft()) return;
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

  return {
    mode: "mesh",
    mine: () => ({}),
    // Para no chocar, de cada pareja ofrece el de uid "menor"
    peerAdded(uid) { connection(uid); if (me < uid) offer(uid).catch(e => console.warn(e)); applyQuality(); },
    peerChanged() { applyQuality(); },
    peerRemoved(uid) { peers.get(uid)?.pc.close(); peers.delete(uid); applyQuality(); },
    applyQuality,
    setSpeaking(on) { if (on !== speaking) { speaking = on; applyQuality(); } },
    setSharing(on) { sharing = on; applyQuality(); },
    replaceTrack(kind, track) {
      peers.forEach(p => p.pc.getTransceivers().forEach(tr => {
        if (tr.receiver.track?.kind === kind) tr.sender.replaceTrack(track).catch(e => console.warn("replaceTrack", e));
      }));
      setTimeout(applyQuality, 300);
    },
    async stats() {
      const out = [];
      for (const [uid, p] of peers) out.push({ uid, ...(await summarize(p.pc)) });
      return { mode: "mesh", peers: out };
    },
    close() {
      offs.forEach(off => off());
      peers.forEach(p => p.pc.close());
      peers.clear();
      remove(inbox).catch(() => {});
    }
  };
}

// =====================================================================
// Servidor (Cloudflare Realtime SFU): una sola conexión por persona.
// Publicas tu audio y tu video (en 3 tamaños: f = completo, h = mitad, q = cuarto) y pides los de los demás.
// Cada quien escoge qué tamaño recibe de cada persona.
// =====================================================================
const LAYERS = [
  { rid: "f", scaleResolutionDownBy: 1, maxBitrate: 450000, maxFramerate: 15 },
  { rid: "h", scaleResolutionDownBy: 2, maxBitrate: 200000, maxFramerate: 15 },
  { rid: "q", scaleResolutionDownBy: 4, maxBitrate: 80000, maxFramerate: 10 }
];

async function sfuTransport({ id, me, teacher, stream, hooks, infos, isLeft, setMine }) {
  // 1) Tu sesión en el servidor (el Worker revisa que de verdad estés en esta llamada)
  const idToken = await auth.currentUser.getIdToken();
  const start = await fetch(CALL_SERVER.replace(/\/$/, "") + "/session", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + idToken },
    body: JSON.stringify({ callId: id })
  }).then(r => r.json().then(j => (r.ok ? j : Promise.reject(new Error(j.error || r.status)))));
  const { sessionId, token, iceServers } = start;

  // Todas las operaciones van en fila: el servidor pide terminar una antes de empezar otra
  let chain = Promise.resolve();
  const serial = fn => (chain = chain.catch(() => {}).then(fn));
  const api = (op, body) => fetch(CALL_SERVER.replace(/\/$/, "") + "/sfu", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, op, body })
  }).then(async r => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.errorCode) throw new Error(j.errorDescription || j.error || "HTTP " + r.status);
    return j;
  });

  const pc = new RTCPeerConnection({ iceServers: iceServers || ICE_SERVERS, bundlePolicy: "max-bundle" });
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    infos.forEach((_, uid) => hooks.onState?.(uid, st === "connected" ? "connected" : st));
  };

  // 2) Publicar: siempre un canal de audio y uno de video (aunque no haya cámara, para poder cambiarla después)
  const a0 = stream?.getAudioTracks()[0], v0 = stream?.getVideoTracks()[0];
  const tx = {
    audio: pc.addTransceiver(a0 || "audio", { direction: "sendonly" }),
    video: pc.addTransceiver(v0 || "video", { direction: "sendonly", sendEncodings: LAYERS.map(l => ({ ...l })) })
  };
  if (!a0) tx.audio.sender.replaceTrack(null);
  if (!v0) tx.video.sender.replaceTrack(null);
  await serial(async () => {
    await pc.setLocalDescription(await pc.createOffer());
    const r = await api("tracks/new", {
      sessionDescription: { type: "offer", sdp: pc.localDescription.sdp },
      tracks: [{ location: "local", mid: tx.audio.mid, trackName: "audio" }, { location: "local", mid: tx.video.mid, trackName: "video" }]
    });
    await pc.setRemoteDescription({ type: "answer", sdp: lightAudio(r.sessionDescription.sdp) });
  });

  // 3) Recibir: por cada persona, su audio y su video
  const pulls = new Map();   // uid → { session, mids: { audio, video }, stream, rid }
  const byMid = new Map();   // mid → uid
  pc.ontrack = e => {
    const uid = byMid.get(e.transceiver.mid);
    const p = uid && pulls.get(uid);
    if (!p) return;
    p.stream.getTracks().filter(t => t.kind === e.track.kind).forEach(t => p.stream.removeTrack(t));
    p.stream.addTrack(e.track);
    hooks.onStream?.(uid, p.stream);
    e.track.onunmute = () => hooks.onStream?.(uid, p.stream);
  };

  // ¿Qué tamaño quiero de cada quien?
  //  · Del profe: completo. · Si soy el profe: completo con pocos alumnos, mitad con más.
  //  · De un compañero: cuarto; mitad mientras habla. · Con la página oculta: el más chico.
  let speaking = false, sharing = false;
  const talking = new Set();
  function wantRid(uid) {
    if (document.visibilityState === "hidden") return "q";
    const n = infos.size + 1;
    if (infos.get(uid)?.teacher) return "f";
    if (teacher) return n <= 4 ? "f" : "h";
    if (n <= 3) return "f";
    return talking.has(uid) ? "h" : "q";
  }

  async function pull(uid) {
    const session = infos.get(uid)?.sfu;
    if (!session || isLeft()) return;
    const old = pulls.get(uid);
    if (old?.session === session) return;
    if (old) await drop(uid);
    const p = { session, mids: {}, stream: new MediaStream(), rid: wantRid(uid) };
    pulls.set(uid, p);
    await serial(async () => {
      if (pulls.get(uid) !== p || isLeft()) return;
      const r = await api("tracks/new", {
        tracks: [
          { location: "remote", sessionId: session, trackName: "audio" },
          { location: "remote", sessionId: session, trackName: "video",
            simulcast: { preferredRid: p.rid, priorityOrdering: "asciibetical", ridNotAvailable: "asciibetical" } }
        ]
      });
      for (const t of r.tracks || []) {
        if (t.errorCode) { console.warn("No se pudo recibir", uid, t.trackName, t.errorDescription || t.errorCode); continue; }
        p.mids[t.trackName] = t.mid;
        byMid.set(t.mid, uid);
      }
      if (r.requiresImmediateRenegotiation) {
        await pc.setRemoteDescription(r.sessionDescription);
        await pc.setLocalDescription(await pc.createAnswer());
        await api("renegotiate", { sessionDescription: { type: "answer", sdp: pc.localDescription.sdp } });
      }
    }).catch(e => console.warn("recibir de", uid, e));
  }
  async function drop(uid) {
    const p = pulls.get(uid);
    if (!p) return;
    pulls.delete(uid);
    const mids = Object.values(p.mids);
    mids.forEach(m => byMid.delete(m));
    if (mids.length && !isLeft()) await serial(() => api("tracks/close", { tracks: mids.map(mid => ({ mid })), force: true })).catch(() => {});
  }
  // Cambia el tamaño que recibes de cada quien (solo si cambió)
  function applyReceive() {
    const changes = [];
    pulls.forEach((p, uid) => {
      const rid = wantRid(uid);
      if (rid !== p.rid && p.mids.video) { p.rid = rid; changes.push({ mid: p.mids.video, simulcast: { preferredRid: rid } }); }
    });
    if (changes.length) serial(() => api("tracks/update", { tracks: changes })).catch(e => console.warn("calidad:", e));
  }

  // Lo que envías: sin video si la página está oculta (salvo al compartir pantalla);
  // al compartir, solo la capa completa y con prioridad a la nitidez.
  function applySend() {
    const snd = tx.video.sender;
    const prm = snd.getParameters();
    if (!prm.encodings?.length) return;
    const hidden = document.visibilityState === "hidden";
    const on = !!snd.track?.enabled && (sharing || !hidden);
    const n = infos.size + 1;
    prm.encodings.forEach((e, i) => {
      const l = LAYERS[i] || LAYERS[0];
      if (sharing) Object.assign(e, { active: on && i === 0, maxBitrate: 1500000, maxFramerate: 10 });
      else Object.assign(e, {
        // Nadie pide tu video completo si eres alumno en un grupo grande: no se manda
        active: on && !(i === 0 && !teacher && n > 4),
        maxBitrate: i === 0 && teacher ? 700000 : l.maxBitrate, maxFramerate: l.maxFramerate
      });
    });
    prm.degradationPreference = sharing ? "maintain-resolution" : "balanced";
    snd.setParameters(prm).catch(() => {});
  }
  function applyQuality() { applySend(); applyReceive(); }

  // Quién está hablando (por el nivel del audio que te llega), revisado cada segundo
  const talkTimer = setInterval(async () => {
    if (teacher || isLeft()) return; // el profe siempre recibe a todos igual
    const lv = new Map();
    (await pc.getStats()).forEach(s => {
      if (s.type === "inbound-rtp" && s.kind === "audio" && byMid.has(s.mid)) lv.set(byMid.get(s.mid), s.audioLevel || 0);
    });
    let changed = false;
    lv.forEach((v, uid) => {
      const on = v > 0.04;
      if (on !== talking.has(uid)) { on ? talking.add(uid) : talking.delete(uid); changed = true; }
    });
    if (changed) applyReceive();
  }, 1000);

  setTimeout(applySend, 500);
  return {
    mode: "sfu",
    mine: () => ({ sfu: sessionId }),
    peerAdded(uid) { pull(uid); applyQuality(); },
    peerChanged(uid) { pull(uid); applyQuality(); },
    peerRemoved(uid) { talking.delete(uid); drop(uid); applyQuality(); },
    applyQuality,
    setSpeaking(on) { speaking = on; },
    setSharing(on) { sharing = on; applySend(); },
    replaceTrack(kind, track) {
      tx[kind].sender.replaceTrack(track).catch(e => console.warn("replaceTrack", e));
      setTimeout(applySend, 300);
    },
    async stats() {
      const s = await summarize(pc);
      return { mode: "sfu", server: s, peers: [...pulls.keys()].map(uid => ({ uid, ...summarizeMids(s.raw, Object.values(pulls.get(uid).mids)) })) };
    },
    close() {
      clearInterval(talkTimer);
      pc.close();
      setMine({ sfu: null });
    }
  };
}

// ---------- Diagnóstico: resume las estadísticas de una conexión ----------
const prevBytes = new WeakMap();
async function summarize(pc) {
  const rep = await pc.getStats();
  const now = performance.now();
  const last = prevBytes.get(pc) || { t: now, out: 0, in: 0, byId: {} };
  let out = 0, inn = 0, rtt = null, route = "", limit = "", fpsOut = 0, w = 0, h = 0;
  const raw = [];
  rep.forEach(s => {
    if (s.type === "outbound-rtp") {
      out += s.bytesSent || 0;
      if (s.kind === "video" && (s.framesPerSecond || 0) >= fpsOut) {
        fpsOut = s.framesPerSecond || 0; w = s.frameWidth || w; h = s.frameHeight || h;
        if (s.qualityLimitationReason && s.qualityLimitationReason !== "none") limit = s.qualityLimitationReason;
      }
    }
    if (s.type === "inbound-rtp") { inn += s.bytesReceived || 0; raw.push(s); }
    if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") {
      rtt = s.currentRoundTripTime;
      const lc = rep.get(s.localCandidateId), rc = rep.get(s.remoteCandidateId);
      route = lc?.candidateType === "relay" || rc?.candidateType === "relay" ? "relay" : "directa";
    }
  });
  const dt = Math.max(0.5, (now - last.t) / 1000);
  const byId = {};
  raw.forEach(s => (byId[s.id] = { b: s.bytesReceived || 0, t: now }));
  raw.forEach(s => { const p = last.byId[s.id]; s._kbps = p ? Math.round(((s.bytesReceived - p.b) * 8) / 1000 / dt) : null; });
  prevBytes.set(pc, { t: now, out, in: inn, byId });
  const v = raw.find(s => s.kind === "video");
  return {
    rtt: rtt == null ? null : Math.round(rtt * 1000),
    route,
    upKbps: last.out ? Math.round(((out - last.out) * 8) / 1000 / dt) : null,
    downKbps: last.in ? Math.round(((inn - last.in) * 8) / 1000 / dt) : null,
    sendRes: w ? `${w}×${h}` : "", sendFps: Math.round(fpsOut), limit,
    fpsIn: v ? Math.round(v.framesPerSecond || 0) : null,
    resIn: v?.frameWidth ? `${v.frameWidth}×${v.frameHeight}` : "",
    loss: lossPct(raw),
    raw
  };
}
function lossPct(list) {
  let lost = 0, got = 0;
  list.forEach(s => { lost += Math.max(0, s.packetsLost || 0); got += s.packetsReceived || 0; });
  return got + lost ? Math.round((lost / (got + lost)) * 1000) / 10 : null;
}
function summarizeMids(raw, mids) {
  const mine = raw.filter(s => mids.includes(s.mid));
  const v = mine.find(s => s.kind === "video");
  const kb = mine.reduce((a, s) => a + (s._kbps || 0), 0);
  return { downKbps: kb || null, fpsIn: v ? Math.round(v.framesPerSecond || 0) : null,
    resIn: v?.frameWidth ? `${v.frameWidth}×${v.frameHeight}` : "", loss: lossPct(mine) };
}
