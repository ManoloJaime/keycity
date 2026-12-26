// Juego en vivo: competencia en tiempo real (Realtime Database).
//   live/{clase}             → { gameId, title, host, hostName, state: lobby|question|reveal|podium, q, total, time,
//                                question: { q, options }, startAt, correct, counts, podium }
//   livePlayers/{clase}/{uid} → { name, score, last: { ok, pts } }
//   liveAnswers/{clase}/{q}/{uid} → { c, at }   (solo el profe las lee)
// El profe (vivo.html?id=<juego>) lo proyecta; los alumnos entran desde su cuenta (vivo.html) y responden en su dispositivo.
import { app, db, requireRole, applySiteName, esc, ownerOf } from "./firebase.js?v=c19f1cc2";
import { doc, getDoc, getDocs, collection, query, where, updateDoc, increment } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { getDatabase, ref, set, update, get, remove, onValue, onDisconnect, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { LIVE_COLORS, LIVE_SHAPES, livePoints, PODIUM_COINS } from "./juegos.js?v=988ad3d1";

const { user, profile } = await requireRole(["student", "teacher"]);
applySiteName();
const rtdb = getDatabase(app);
const $ = id => document.getElementById(id);
const stage = $("v-stage");
const uid = user.uid;
const isT = profile.role === "teacher";
const shortName = n => { const p = String(n || "").trim().split(/\s+/); return (p[0] + (p[1] ? " " + p[1][0] + "." : "")).slice(0, 40) || "Alumno"; };
const MEDALS = ["🥇", "🥈", "🥉"];
// Realtime Database puede devolver una lista como objeto { 0: …, 1: … }
const arr = v => Array.isArray(v) ? v : v && typeof v === "object" ? Object.keys(v).sort((a, b) => a - b).map(k => v[k]) : [];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
let offset = 0; // diferencia con el reloj del servidor
onValue(ref(rtdb, ".info/serverTimeOffset"), s => (offset = Number(s.val()) || 0));
const now = () => Date.now() + offset;
const ranking = players => Object.entries(players || {}).map(([id, p]) => ({ id, ...p })).sort((a, b) => (b.score || 0) - (a.score || 0) || String(a.name).localeCompare(b.name, "es"));

if (isT) host(); else play();

// =====================================================================
// PROFE
// =====================================================================
async function host() {
  $("v-back").href = "materiales.html";
  const id = new URLSearchParams(location.search).get("id");
  const ms = id && await getDoc(doc(db, "materials", id)).catch(() => null);
  const game = ms?.exists() ? { id: ms.id, ...ms.data() } : null;
  if (!game?.game || game.game.template !== "vivo") {
    stage.innerHTML = `<div class="v-card"><h1>🏆 Juego en vivo</h1><p>Elige un juego en vivo en <a href="materiales.html">📚 Materiales → Juegos</a> y presiona “Jugar en vivo con una clase”.</p></div>`;
    return;
  }
  const qs = game.game.items, time = game.game.time || 20;
  const gs = await getDocs(collection(db, "groups"));
  const myGroups = gs.docs.map(d => ({ id: d.id, ...d.data() })).filter(g => ownerOf(g) === uid).sort((a, b) => String(a.name).localeCompare(b.name, "es", { numeric: true }));
  let g = null, players = {}, timer = 0, offAns = null, revealing = false;

  // ---- Elegir clase ----
  stage.innerHTML = `<div class="v-card">
    <p class="muted">🏆 Juego en vivo</p><h1>${esc(game.title)}</h1>
    <p>${plural(qs.length, "pregunta", "preguntas")} · ${time} segundos cada una</p>
    ${myGroups.length ? `<label class="v-pick">¿Con qué clase? <select id="v-group">${myGroups.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></label>
      <button class="btn btn-primary v-go" id="v-open">Abrir sala</button>` : `<p class="notice">Todavía no tienes clases.</p>`}
    <p class="muted small">Tus alumnos verán un aviso en Key City para entrar con su cuenta. Proyecta esta pantalla en el salón o compártela en la llamada.</p></div>`;
  if (!myGroups.length) return;
  $("v-open").onclick = async () => {
    g = $("v-group").value;
    $("v-open").disabled = true;
    try {
      // Que sus alumnos estén al día en "members" (las reglas los reconocen por ahí)
      const us = await getDocs(query(collection(db, "users"), where("role", "==", "student")));
      const upd = {};
      us.docs.filter(d => d.data().groupId === g).forEach(d => {
        const s = d.data();
        upd[`members/${d.id}`] = { name: shortName(s.displayName || s.username), groupId: g, active: s.active === true, role: "student" };
      });
      upd[`livePlayers/${g}`] = null;
      upd[`liveAnswers/${g}`] = null;
      await update(ref(rtdb), upd);
      await set(ref(rtdb, `live/${g}`), { gameId: game.id, title: game.title, host: uid, hostName: profile.displayName || "Profe", state: "lobby", q: -1, total: qs.length, time, startedAt: serverTimestamp() });
      // Si cierras esta pestaña, el juego termina
      [`live/${g}`, `livePlayers/${g}`, `liveAnswers/${g}`].forEach(p => onDisconnect(ref(rtdb, p)).remove());
      onValue(ref(rtdb, `livePlayers/${g}`), s => { players = s.val() || {}; onPlayers(); });
      lobby();
    } catch (e) { console.error(e); alert("No se pudo abrir la sala (" + (e.code || e.message) + "). ¿Publicaste las reglas nuevas de Realtime Database?"); $("v-open").disabled = false; }
  };
  const className = () => myGroups.find(x => x.id === g)?.name || "";
  let screen = "";
  function onPlayers() {
    if (screen === "lobby") lobby();
    if (screen === "question") $("v-count") && ($("v-count").textContent = `${answered} de ${Object.keys(players).length}`);
  }

  // ---- Sala de espera ----
  function lobby() {
    screen = "lobby";
    const list = ranking(players);
    stage.innerHTML = `<div class="v-lobby">
      <p class="v-class">${esc(className())}</p><h1>${esc(game.title)}</h1>
      <div class="v-join">📲 Entren a <b>Key City</b> con su cuenta: les aparece el aviso <b>🏆 Juego en vivo</b>.</div>
      <p class="v-n"><b>${list.length}</b> ${list.length === 1 ? "jugador" : "jugadores"}</p>
      <div class="v-players">${list.map(p => `<span class="v-chip">${esc(p.name)}</span>`).join("") || `<span class="muted">Esperando a que entren…</span>`}</div>
      <div class="g-row"><button class="btn btn-ghost" id="v-cancel">Cancelar</button><button class="btn btn-primary v-go" id="v-start" ${list.length ? "" : "disabled"}>▶ Empezar</button></div></div>`;
    $("v-start").onclick = () => ask(0);
    $("v-cancel").onclick = end;
  }

  // ---- Pregunta ----
  let answered = 0, qi = 0, startAt = 0;
  async function ask(i) {
    qi = i; answered = 0; revealing = false; screen = "question";
    const it = qs[i];
    await update(ref(rtdb, `live/${g}`), { state: "question", q: i, question: { q: it.q, options: it.options }, startAt: serverTimestamp(), correct: null, counts: null });
    startAt = (await get(ref(rtdb, `live/${g}/startAt`))).val() || now();
    stage.innerHTML = `<div class="v-q">
      <div class="v-qhead"><span>Pregunta ${i + 1} de ${qs.length}</span><span class="v-timer" id="v-timer">${time}</span><span>Respuestas: <b id="v-count">0 de ${Object.keys(players).length}</b></span></div>
      <h1 class="v-question">${esc(it.q)}</h1>
      <div class="v-opts">${it.options.map((o, k) => `<div class="v-opt" style="--qc:${LIVE_COLORS[k]}"><span>${LIVE_SHAPES[k]}</span>${esc(o)}</div>`).join("")}</div>
      <div class="g-row"><button class="btn btn-ghost" id="v-skip">⏭ Mostrar respuesta</button></div></div>`;
    $("v-skip").onclick = reveal;
    offAns?.();
    offAns = onValue(ref(rtdb, `liveAnswers/${g}/${i}`), s => {
      answered = Object.keys(s.val() || {}).length;
      if ($("v-count")) $("v-count").textContent = `${answered} de ${Object.keys(players).length}`;
      if (answered && answered >= Object.keys(players).length) reveal();
    });
    clearInterval(timer);
    timer = setInterval(() => {
      const left = Math.max(0, Math.ceil(time - (now() - startAt) / 1000));
      if ($("v-timer")) { $("v-timer").textContent = left; $("v-timer").classList.toggle("low", left <= 5); }
      if (left <= 0) reveal();
    }, 250);
  }

  // ---- Respuesta correcta y puntos ----
  async function reveal() {
    if (revealing || screen !== "question") return;
    revealing = true; clearInterval(timer); offAns?.();
    const it = qs[qi];
    const ans = (await get(ref(rtdb, `liveAnswers/${g}/${qi}`))).val() || {};
    const counts = it.options.map(() => 0);
    const upd = {};
    Object.entries(players).forEach(([pid, p]) => {
      const a = ans[pid];
      if (a && counts[a.c] !== undefined) counts[a.c]++;
      const ok = !!a && a.c === it.correct;
      const pts = ok ? livePoints(Math.max(0, (a.at || startAt) - startAt), time) : 0;
      upd[`livePlayers/${g}/${pid}/score`] = (p.score || 0) + pts;
      upd[`livePlayers/${g}/${pid}/last`] = { ok, pts, answered: !!a };
    });
    await update(ref(rtdb), upd);
    await update(ref(rtdb, `live/${g}`), { state: "reveal", correct: it.correct, counts });
    screen = "reveal";
    const max = Math.max(1, ...counts);
    const last = qi === qs.length - 1;
    const top = ranking(players).slice(0, 5);
    stage.innerHTML = `<div class="v-q">
      <div class="v-qhead"><span>Pregunta ${qi + 1} de ${qs.length}</span></div>
      <h1 class="v-question">${esc(it.q)}</h1>
      <div class="v-bars">${it.options.map((o, k) => `<div class="v-barcol ${k === it.correct ? "right" : "dim"}" style="--qc:${LIVE_COLORS[k]}">
        <b>${counts[k]}</b><span class="v-barfill" style="height:${(counts[k] / max) * 100}%"></span><span class="v-barlbl">${LIVE_SHAPES[k]} ${esc(o)} ${k === it.correct ? "✔" : ""}</span></div>`).join("")}</div>
      <div class="v-top"><h2>Marcador</h2>${top.map((p, n) => `<div class="v-row"><span>${n + 1}. ${esc(p.name)}</span><b>${p.score || 0}</b></div>`).join("")}</div>
      <div class="g-row"><button class="btn btn-primary v-go" id="v-next">${last ? "🏆 Ver podio" : "Siguiente ▶"}</button></div></div>`;
    $("v-next").onclick = () => (last ? podium() : ask(qi + 1));
  }

  // ---- Podio y monedas ----
  async function podium() {
    screen = "podium";
    const top = ranking(players).filter(p => (p.score || 0) > 0).slice(0, 3).map((p, n) => ({ id: p.id, name: p.name, score: p.score || 0, coins: PODIUM_COINS[n] }));
    await update(ref(rtdb, `live/${g}`), { state: "podium", podium: top });
    const given = [];
    for (const p of top) {
      try { await updateDoc(doc(db, "users", p.id), { coins: increment(p.coins) }); given.push(p.id); } catch (e) { console.warn("monedas:", e); }
    }
    const order = [1, 0, 2].filter(n => top[n]);
    stage.innerHTML = `<div class="v-podium-wrap">
      <h1>🏆 ¡Podio!</h1>
      <div class="v-podium">${order.map(n => `<div class="v-step s${n + 1}"><span class="v-medal">${MEDALS[n]}</span><b>${esc(top[n].name)}</b><small>${top[n].score} pts</small>
        <span class="v-block">${n + 1}</span><small class="v-coins">${given.includes(top[n].id) ? `+${top[n].coins} 🪙` : ""}</small></div>`).join("") || `<p>Nadie sumó puntos esta vez.</p>`}</div>
      <details class="v-all"><summary>Ver todos (${Object.keys(players).length})</summary>${ranking(players).map((p, n) => `<div class="v-row"><span>${n + 1}. ${esc(p.name)}</span><b>${p.score || 0}</b></div>`).join("")}</details>
      <div class="g-row"><button class="btn btn-primary v-go" id="v-end">Terminar</button></div></div>`;
    $("v-end").onclick = end;
  }
  async function end() {
    clearInterval(timer); offAns?.();
    if (g) await update(ref(rtdb), { [`live/${g}`]: null, [`livePlayers/${g}`]: null, [`liveAnswers/${g}`]: null }).catch(() => {});
    location.href = "materiales.html";
  }
}

// =====================================================================
// ALUMNO
// =====================================================================
function play() {
  const g = profile.groupId;
  if (!g) { stage.innerHTML = `<div class="v-card"><h1>🏆 Juego en vivo</h1><p>Todavía no tienes clase.</p></div>`; return; }
  const myName = shortName(profile.displayName || profile.username);
  let live = null, players = {}, joined = false, answeredQ = -1, timer = 0;

  onValue(ref(rtdb, `live/${g}`), s => { live = s.val(); draw(); },
    e => { stage.innerHTML = `<div class="v-card"><h1>🏆 Juego en vivo</h1><p>No hay juego en vivo ahora. Cuando tu profe empiece uno, aparecerá aquí.</p></div>`; console.warn(e.code); });
  onValue(ref(rtdb, `livePlayers/${g}`), s => { players = s.val() || {}; if (live && ["lobby", "reveal", "podium"].includes(live.state)) draw(); }, () => {});

  async function join() {
    if (joined) return;
    joined = true;
    try {
      const me = await get(ref(rtdb, `livePlayers/${g}/${uid}`));
      if (!me.exists()) await set(ref(rtdb, `livePlayers/${g}/${uid}`), { name: myName, score: 0 });
    } catch (e) { joined = false; console.warn("unirse:", e.code); }
  }

  function draw() {
    clearInterval(timer);
    if (!live) {
      joined = false;
      stage.innerHTML = `<div class="v-card"><h1>🏆 Juego en vivo</h1><p>No hay juego en vivo ahora. Cuando tu profe empiece uno, aparecerá aquí.</p><a class="btn" href="app.html">Volver</a></div>`;
      return;
    }
    join();
    const me = players[uid] || { name: myName, score: 0 };
    const rank = ranking(players).findIndex(p => p.id === uid) + 1;
    const scoreBar = `<div class="v-me"><span>${esc(me.name)}</span><b>${me.score || 0} pts</b></div>`;

    if (live.state === "lobby") {
      stage.innerHTML = `<div class="v-card v-wait"><p class="muted">🏆 ${esc(live.title)}</p><h1>¡Ya estás dentro, ${esc(myName.split(" ")[0])}!</h1>
        <p>Espera a que tu profe empiece.</p><div class="v-dots"><i></i><i></i><i></i></div>
        <p class="muted small">${plural(Object.keys(players).length, "jugador", "jugadores")} en la sala</p></div>`;
    } else if (live.state === "question") {
      const qn = live.q, qd = { ...(live.question || {}), options: arr(live.question?.options) };
      if (answeredQ === qn) {
        stage.innerHTML = `${scoreBar}<div class="v-card v-wait"><h1>¡Respuesta enviada! ⏳</h1><p>Espera a que todos respondan…</p></div>`;
        return;
      }
      stage.innerHTML = `${scoreBar}<div class="v-play">
        <div class="v-qhead"><span>Pregunta ${qn + 1} de ${live.total}</span><span class="v-timer" id="v-timer">${live.time}</span></div>
        <h2 class="v-question sm">${esc(qd.q || "")}</h2>
        <div class="v-answers">${(qd.options || []).map((o, k) => `<button class="v-ans" data-k="${k}" style="--qc:${LIVE_COLORS[k]}"><span>${LIVE_SHAPES[k]}</span>${esc(o)}</button>`).join("")}</div></div>`;
      stage.querySelector(".v-answers").onclick = async e => {
        const b = e.target.closest("[data-k]");
        if (!b || answeredQ === qn) return;
        answeredQ = qn;
        stage.querySelectorAll(".v-ans").forEach(x => (x.disabled = true));
        b.classList.add("picked");
        try { await set(ref(rtdb, `liveAnswers/${g}/${qn}/${uid}`), { c: +b.dataset.k, at: serverTimestamp() }); }
        catch (err) { console.warn(err); }
        draw();
      };
      const tick = () => {
        const left = Math.max(0, Math.ceil(live.time - (now() - (live.startAt || now())) / 1000));
        if ($("v-timer")) { $("v-timer").textContent = left; $("v-timer").classList.toggle("low", left <= 5); }
        if (left <= 0) { clearInterval(timer); stage.querySelectorAll(".v-ans").forEach(x => (x.disabled = true)); }
      };
      tick(); timer = setInterval(tick, 250);
    } else if (live.state === "reveal") {
      const last = me.last || {};
      const ok = last.ok, pts = last.pts || 0;
      const correct = arr(live.question?.options)[live.correct];
      stage.innerHTML = `${scoreBar}<div class="v-card v-result ${ok ? "ok" : "bad"}">
        <h1>${ok ? "✅ ¡Correcto!" : last.answered ? "❌ Incorrecto" : "⏰ Se acabó el tiempo"}</h1>
        ${ok ? `<p class="v-pts">+${pts}</p>` : `<p>La respuesta era <b>${esc(correct || "")}</b></p>`}
        <p class="v-rank">${rank ? `Vas en el lugar <b>${rank}</b> de ${Object.keys(players).length}` : ""}</p></div>`;
    } else if (live.state === "podium") {
      const pod = arr(live.podium);
      const mine = pod.findIndex(p => p.id === uid);
      stage.innerHTML = `<div class="v-card v-result ${mine >= 0 ? "ok" : ""}">
        <h1>${mine >= 0 ? `${MEDALS[mine]} ¡Lugar ${mine + 1}!` : "🏁 ¡Fin del juego!"}</h1>
        ${mine >= 0 ? `<p class="v-pts">+${pod[mine].coins} 🪙</p><p>¡Ganaste monedas para La Tienda!</p>` : `<p>Quedaste en el lugar <b>${rank}</b> con <b>${me.score || 0}</b> puntos.</p>`}
        <div class="v-mini-podium">${pod.map((p, n) => `<div>${MEDALS[n]} ${esc(p.name)} · ${p.score}</div>`).join("")}</div>
        <a class="btn" href="app.html">Volver a Key City</a></div>`;
    }
  }
}
