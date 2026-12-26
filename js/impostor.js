// El Impostor (palabra secreta). Todos reciben la misma palabra en inglés menos el impostor.
// Por turnos, cada quien da una pista en inglés; luego discuten en el chat y votan. Si atrapan al impostor,
// él todavía puede ganar si adivina la palabra.
//   impostor/{clase}          → partida: { host, hostName, hostTeacher, state: lobby|clues|vote|guess|result, round, cat, clueRounds,
//                                order: [uid], turn, turnStart, voteStart, guessStart, options, reveal, used }
//   impostorPlayers/{clase}/{uid} → { name, color, score }
//   impostorRoles/{clase}/{uid}   → { imp, word, cat }        (cada quien lee solo el suyo)
//   impostorSecret/{clase}        → { word, imp }             (solo quien dirige la partida)
//   impostorClues/{clase}/{ronda}/{uid_vuelta} → { uid, text, at }
//   impostorVotes/{clase}/{ronda}/{uid} → uid votado o "skip"  (solo quien dirige la partida)
//   impostorGuess/{clase}/{ronda} → palabra que intenta el impostor
//   impostorChat/{clase}/{id}     → { uid, name, text, t }
import { app, db, requireRole, applySiteName, esc, ownerOf } from "./firebase.js?v=f03801f4";
import { getDatabase, ref, set, update, get, onValue, onDisconnect, push, serverTimestamp, query, limitToLast } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { defaultColor } from "./avatar.js?v=336389a9";
import { LISTS, LEVELS, listOf } from "./impostor-listas.js?v=10cb4427";

const { user, profile } = await requireRole(["student", "teacher"]);
applySiteName();
const rtdb = getDatabase(app);
const $ = id => document.getElementById(id);
const uid = user.uid, isT = profile.role === "teacher";
const stage = $("im-stage");
const myName = (() => { const p = String(profile.displayName || profile.username || "").trim().split(/\s+/); return (p[0] + (p[1] ? " " + p[1][0] + "." : "")).slice(0, 30) || "Player"; })();
const myColor = isT ? "#16794a" : defaultColor(uid);
let offset = 0;
onValue(ref(rtdb, ".info/serverTimeOffset"), s => (offset = Number(s.val()) || 0));
const now = () => Date.now() + offset;
const shuffle = a => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const TURN_S = 45, VOTE_S = 75, GUESS_S = 25;

// Filtro básico (igual de estricto que en La Plaza)
const BAD = [/\bpendej/, /\bput[oa]s?\b/, /\bverg(a|as|azo)\b/, /\bching/, /\bcabron/, /\bculer/, /\bmierd/, /\bjot[oa]s?\b/, /\bfuck/, /\bshit/, /\bbitch/, /\bdick\b/, /\bass(hole)?\b/, /\bidiot/, /\bstupid/];
const CONTACT = /(https?:\/\/|www\.|\.(com|net|org|mx|gg|io)\b|@\w|\d[\d\s.-]{6,}\d|\b(insta|instagram|whats|whatsapp|snap|tiktok|discord|telegram|facebook)\b)/i;
const blocked = t => BAD.some(r => r.test(norm(t))) || CONTACT.test(t);

// ---------- Clase ----------
let g = isT ? new URLSearchParams(location.search).get("grupo") : profile.groupId;
if (isT) $("im-back").href = "juegos.html";
if (!g) {
  if (isT) {
    const gs = await getDocs(collection(db, "groups"));
    const mine = gs.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => ownerOf(x) === uid).sort((a, b) => String(a.name).localeCompare(b.name, "es", { numeric: true }));
    stage.innerHTML = `<div class="imp-card"><h1>🕵️ El Impostor</h1><p>¿Con qué clase quieres jugar?</p>
      <div class="imp-pick">${mine.map(x => `<a class="btn" href="impostor.html?grupo=${x.id}">${esc(x.name)}</a>`).join("") || `<p class="muted">Todavía no tienes clases.</p>`}</div></div>`;
  } else stage.innerHTML = `<div class="imp-card"><h1>🕵️ El Impostor</h1><p>Todavía no tienes clase.</p></div>`;
  throw new Error("sin clase");
}
const P = {
  game: `impostor/${g}`, players: `impostorPlayers/${g}`, role: `impostorRoles/${g}/${uid}`, roles: `impostorRoles/${g}`, secret: `impostorSecret/${g}`,
  clues: `impostorClues/${g}`, votes: `impostorVotes/${g}`, guess: `impostorGuess/${g}`, chat: `impostorChat/${g}`
};

let game = null, players = {}, myRole = null, clues = {}, secret = null, votesNow = {}, guessNow = null, plazaOpen = isT, joined = false;
let offClues = null, offVotes = null, offGuess = null, offSecret = null, tick = 0, hostTick = 0;
const amHost = () => game?.host === uid;
const orderList = () => Array.isArray(game?.order) ? game.order : Object.values(game?.order || {});
const inOrder = () => orderList().includes(uid);
const nameOf = id => players[id]?.name || "—";
const activeOrder = () => orderList().filter(id => players[id]);

// ---------- Suscripciones ----------
if (!isT) onValue(ref(rtdb, `settings/${g}/open`), s => { plazaOpen = s.val() === true; draw(); }, () => {});
onValue(ref(rtdb, P.game), s => {
  const prevRound = game?.round;
  game = s.val();
  if (!game) { joined = false; myRole = null; }
  if (game && game.round !== prevRound) watchRound();
  if (game && !isT && !joined) join();
  if (amHost() && !offSecret) offSecret = onValue(ref(rtdb, P.secret), x => (secret = x.val()));
  draw(); hostLoop();
}, e => { stage.innerHTML = `<div class="imp-card"><h1>🕵️ El Impostor</h1><p>No se pudo conectar (${esc(e.code || e.message)}).</p><p class="muted small">Tu profe debe abrir La Plaza de tu clase.</p></div>`; });
onValue(ref(rtdb, P.players), s => { players = s.val() || {}; drawPlayers(); if (game?.state === "lobby") draw(); hostLoop(); }, () => {});
onValue(ref(rtdb, P.role), s => { myRole = s.val(); draw(); }, () => {});
onValue(query(ref(rtdb, P.chat), limitToLast(60)), s => drawChat(s.val() || {}), () => {});

function watchRound() {
  offClues?.(); offVotes?.(); offGuess?.();
  const r = game.round || 0;
  offClues = onValue(ref(rtdb, `${P.clues}/${r}`), s => { clues = s.val() || {}; draw(); hostLoop(); }, () => {});
  offVotes = amHost() ? onValue(ref(rtdb, `${P.votes}/${r}`), s => { votesNow = s.val() || {}; drawVoteCount(); hostLoop(); }, () => {}) : null;
  offGuess = onValue(ref(rtdb, `${P.guess}/${r}`), s => { guessNow = s.val(); hostLoop(); }, () => {});
}

async function join() {
  joined = true;
  try {
    const me = ref(rtdb, `${P.players}/${uid}`);
    const cur = await get(me);
    if (!cur.exists()) await set(me, { name: myName, color: myColor, score: 0 });
    onDisconnect(me).remove();
  } catch (e) { joined = false; console.warn("unirse:", e.code); }
}

// ---------- Crear / terminar ----------
async function createGame() {
  try {
    await set(ref(rtdb, P.game), { host: uid, hostName: myName, hostTeacher: isT, state: "lobby", round: 0, cat: isT ? "food" : "food", clueRounds: 2, createdAt: serverTimestamp() });
    // Si quien dirige se va, la partida termina
    Object.values(P).filter(p => p !== P.role).forEach(p => onDisconnect(ref(rtdb, p)).remove());
  } catch (e) { alert("No se pudo crear la partida (" + (e.code || e.message) + ")."); }
}
async function endGame() {
  if (!confirm("¿Terminar la partida para todos?")) return;
  const upd = {}; Object.values(P).filter(p => p !== P.role).forEach(p => (upd[p] = null));
  await update(ref(rtdb), upd).catch(() => {});
}

// ---------- Quien dirige: empezar ronda ----------
async function startRound() {
  const ids = shuffle(Object.keys(players));
  if (ids.length < 3) { alert("Se necesitan al menos 3 jugadores."); return; }
  const list = listOf(game.cat);
  const used = Array.isArray(game.used) ? game.used : Object.values(game.used || {});
  const left = list.words.filter(w => !used.includes(w));
  const word = (left.length ? left : list.words)[Math.floor(Math.random() * (left.length || list.words.length))];
  const imp = ids[Math.floor(Math.random() * ids.length)];
  const r = (game.round || 0) + 1;
  const upd = { [P.roles]: null, [`${P.clues}/${r}`]: null, [`${P.votes}/${r}`]: null, [`${P.guess}/${r}`]: null, [P.secret]: { word, imp } };
  ids.forEach(id => (upd[`${P.roles}/${id}`] = { imp: id === imp, word: id === imp ? "" : word, cat: list.label }));
  delete upd[P.roles];
  await update(ref(rtdb), upd);
  await update(ref(rtdb, P.game), { state: "clues", round: r, order: ids, turn: 0, turnStart: serverTimestamp(), voteStart: null, guessStart: null, options: null, reveal: null,
    used: [...used, word].slice(-40) });
}

// ---------- Quien dirige: avanzar el juego ----------
function hostLoop() {
  if (!amHost() || !game) return;
  clearInterval(hostTick);
  hostTick = setInterval(hostStep, 1000);
  hostStep();
}
let stepping = false;
async function hostStep() {
  if (!amHost() || !game || stepping) return;
  stepping = true;
  try {
    const order = orderList(), n = order.length, total = n * (game.clueRounds || 2);
    if (game.state === "clues") {
      if (game.turn >= total) { await update(ref(rtdb, P.game), { state: "vote", voteStart: serverTimestamp() }); return; }
      const who = order[game.turn % n], pass = Math.floor(game.turn / n);
      const done = clues[`${who}_${pass}`];
      const late = now() - (game.turnStart || now()) > TURN_S * 1000;
      if (done || late || !players[who]) await update(ref(rtdb, P.game), { turn: game.turn + 1, turnStart: serverTimestamp() });
    } else if (game.state === "vote") {
      const voters = activeOrder();
      const all = voters.length && voters.every(id => votesNow[id]);
      if (all || now() - (game.voteStart || now()) > VOTE_S * 1000) await tally();
    } else if (game.state === "guess") {
      if (guessNow || now() - (game.guessStart || now()) > GUESS_S * 1000) await finish(true, guessNow || "");
    }
  } catch (e) { console.warn("partida:", e.code || e); }
  finally { stepping = false; }
}
async function tally() {
  const counts = {};
  Object.values(votesNow).forEach(v => (counts[v] = (counts[v] || 0) + 1));
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const top = ranked[0], tie = ranked[1] && ranked[1][1] === top?.[1];
  const out = top && !tie && top[0] !== "skip" ? top[0] : null;
  const caught = out && out === secret?.imp;
  if (caught) {
    const others = shuffle(listOf(game.cat).words.filter(w => w !== secret.word)).slice(0, 3);
    await update(ref(rtdb, P.game), { state: "guess", guessStart: serverTimestamp(), options: shuffle([secret.word, ...others]), reveal: { out, counts } });
  } else await finish(false, "", { out, counts });
}
async function finish(caught, guess, extra = null) {
  const word = secret?.word || "", imp = secret?.imp;
  const guessOk = caught && norm(guess) === norm(word);
  const winner = caught && !guessOk ? "crew" : "imp";
  const base = extra || game.reveal || {};
  const upd = {};
  const order = activeOrder();
  if (winner === "crew") order.filter(id => id !== imp).forEach(id => (upd[`${P.players}/${id}/score`] = (players[id]?.score || 0) + 1 + (votesNow[id] === imp ? 1 : 0)));
  else if (players[imp]) upd[`${P.players}/${imp}/score`] = (players[imp]?.score || 0) + 3;
  await update(ref(rtdb), upd).catch(() => {});
  await update(ref(rtdb, P.game), { state: "result", reveal: { ...base, imp, word, caught: !!caught, guess: guess || "", guessOk, winner, voters: votesNow } });
}

// ---------- Acciones de jugadores ----------
async function sendClue(text) {
  text = String(text || "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!text) return;
  if (blocked(text)) { alert("🙅 Esa pista tiene palabras no permitidas."); return; }
  if (myRole && !myRole.imp && myRole.word && norm(text).split(" ").some(w => w && norm(myRole.word).split(" ").includes(w)))
    { alert("No puedes usar la palabra secreta en tu pista. 😉"); return; }
  const order = orderList(), pass = Math.floor(game.turn / order.length);
  await set(ref(rtdb, `${P.clues}/${game.round}/${uid}_${pass}`), { uid, text, at: serverTimestamp() }).catch(e => alert("No se pudo enviar (" + (e.code || e.message) + ")."));
}
async function vote(target) {
  await set(ref(rtdb, `${P.votes}/${game.round}/${uid}`), target).catch(e => alert("No se pudo votar (" + (e.code || e.message) + ")."));
  myVote = { round: game.round, target }; draw();
}
let myVote = null;
async function guessWord(w) { await set(ref(rtdb, `${P.guess}/${game.round}`), w).catch(e => alert("No se pudo enviar (" + (e.code || e.message) + ").")); }

// ---------- Chat ----------
const QUICK = ["I think it's…", "Who is the impostor?", "I'm not the impostor!", "Your clue is strange.", "I agree.", "I don't agree.", "Good clue!", "It's very suspicious…"];
$("im-quick").innerHTML = QUICK.map(q => `<button type="button" class="imp-qbtn">${esc(q)}</button>`).join("");
$("im-quick").onclick = e => { const b = e.target.closest(".imp-qbtn"); if (b) { $("im-chat-in").value = b.textContent.replace("…", " "); $("im-chat-in").focus(); } };
$("im-chat-form").onsubmit = async e => {
  e.preventDefault();
  const t = $("im-chat-in").value.trim().slice(0, 100);
  if (!t) return;
  if (blocked(t)) { alert("🙅 Ese mensaje tiene palabras no permitidas."); return; }
  $("im-chat-in").value = "";
  await push(ref(rtdb, P.chat), { uid, name: isT ? `⭐ ${myName}` : myName, text: t, t: serverTimestamp() }).catch(err => alert("No se pudo enviar (" + (err.code || err.message) + ")."));
};
function drawChat(all) {
  const list = Object.values(all).sort((a, b) => (a.t || 0) - (b.t || 0));
  $("im-chat").innerHTML = list.map(m => `<p class="${m.uid === uid ? "me" : ""}"><b>${esc(m.name)}:</b> ${esc(m.text)}</p>`).join("") || `<p class="muted small">No messages yet.</p>`;
  $("im-chat").scrollTop = $("im-chat").scrollHeight;
}

// ---------- Pintar ----------
function drawPlayers() {
  const list = Object.entries(players).map(([id, p]) => ({ id, ...p })).sort((a, b) => (b.score || 0) - (a.score || 0) || String(a.name).localeCompare(b.name));
  $("im-players").innerHTML = list.map(p => `<div class="imp-pl ${p.id === uid ? "me" : ""} ${game?.state && game.state !== "lobby" && !orderList().includes(p.id) ? "wait" : ""}">
    <span class="imp-dot" style="--c:${esc(p.color || "#888")}">${esc((p.name || "?")[0].toUpperCase())}</span><span class="grow" data-notranslate>${esc(p.name)}</span><b>${p.score || 0}</b></div>`).join("")
    || `<p class="muted small">Nadie todavía.</p>`;
}
function drawVoteCount() { const el = $("im-votecount"); if (el) el.textContent = `${Object.keys(votesNow).length} de ${activeOrder().length}`; }
const timerHtml = (start, secs) => `<span class="imp-timer" data-start="${start || 0}" data-secs="${secs}">${secs}</span>`;
function ticker() {
  clearInterval(tick);
  tick = setInterval(() => document.querySelectorAll(".imp-timer").forEach(el => {
    const left = Math.max(0, Math.ceil(+el.dataset.secs - (now() - +el.dataset.start) / 1000));
    el.textContent = left; el.classList.toggle("low", left <= 10);
  }), 250);
}
function clueTable() {
  const order = orderList(), passes = game.clueRounds || 2;
  return `<div class="imp-clues">${order.map(id => `<div class="imp-crow ${players[id] ? "" : "gone"}"><span class="imp-dot" style="--c:${esc(players[id]?.color || "#888")}">${esc((nameOf(id) || "?")[0].toUpperCase())}</span>
    <b data-notranslate>${esc(nameOf(id))}</b>${Array.from({ length: passes }, (_, k) => { const c = clues[`${id}_${k}`]; return `<span class="imp-clue ${c ? "" : "empty"}" data-notranslate>${c ? esc(c.text) : "…"}</span>`; }).join("")}</div>`).join("")}</div>`;
}
function roleCard() {
  if (isT && amHost()) return secret ? `<div class="imp-role host">👀 Solo tú lo ves: la palabra es <b data-notranslate>${esc(secret.word)}</b> y el impostor es <b data-notranslate>${esc(nameOf(secret.imp))}</b>.</div>` : "";
  if (!myRole || !inOrder()) return `<div class="imp-role wait">⏳ Entrarás en la siguiente ronda.</div>`;
  return myRole.imp
    ? `<div class="imp-role imp">🕵️ <b>¡Eres el IMPOSTOR!</b><br><small>Tema: <span data-notranslate>${esc(myRole.cat)}</span>. No sabes la palabra: escucha las pistas y disimula.</small></div>`
    : `<div class="imp-role crew">🔑 Tu palabra secreta: <b data-notranslate>${esc(myRole.word)}</b><br><small>Da pistas en inglés sin decirla. ¡Encuentra al impostor!</small></div>`;
}
function draw() {
  $("im-side").hidden = !game;
  drawPlayers(); ticker();
  if (!game) {
    const canCreate = isT || plazaOpen;
    stage.innerHTML = `<div class="imp-card imp-hero"><div class="imp-logo">🕵️</div><h1>El Impostor</h1>
      <p>Todos reciben la misma <b>palabra secreta en inglés</b>… menos uno: <b>el impostor</b>.</p>
      <ol class="imp-how"><li>Por turnos, cada quien da una <b>pista en inglés</b> sobre la palabra (sin decirla).</li>
        <li>Discutan en el chat y <b>voten</b> por quien crean que es el impostor.</li>
        <li>Si lo atrapan, ¡todavía puede ganar si <b>adivina la palabra</b>!</li></ol>
      ${canCreate ? `<button class="btn btn-primary imp-go" id="im-create">🎮 Crear partida</button>` : `<p class="notice">🔒 Se puede jugar cuando tu profe abre La Plaza.</p>`}
      <p class="muted small">Se necesitan al menos 3 jugadores de tu clase.</p></div>`;
    $("im-create")?.addEventListener("click", createGame);
    return;
  }
  const host = amHost();
  const hostBar = host ? `<div class="imp-hostbar"><span>🎛️ Tú diriges la partida</span><button class="btn btn-ghost btn-sm" id="im-end">Terminar partida</button></div>` : `<p class="muted small imp-by">Partida de <span data-notranslate>${esc(game.hostName || "")}</span>${game.hostTeacher ? " (profe)" : ""}</p>`;

  if (game.state === "lobby") {
    const n = Object.keys(players).length;
    stage.innerHTML = `${hostBar}<div class="imp-card"><div class="imp-logo">🕵️</div><h1>Sala de espera</h1>
      <p><b>${n}</b> ${n === 1 ? "jugador" : "jugadores"} · tema: <b data-notranslate>${esc(listOf(game.cat).label)}</b></p>
      ${host ? `<div class="imp-setup">
        <label>Tema de las palabras <select id="im-cat">${Object.entries(LEVELS).map(([lv, lbl]) => `<optgroup label="${lbl}">${LISTS.filter(l => l.level === lv).map(l => `<option value="${l.id}" ${l.id === game.cat ? "selected" : ""}>${l.label}</option>`).join("")}</optgroup>`).join("")}</select></label>
        <label>Pistas por jugador <select id="im-cr"><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label></div>
        <button class="btn btn-primary imp-go" id="im-start" ${n >= 3 ? "" : "disabled"}>▶ Empezar ronda</button>
        ${n < 3 ? `<p class="muted small">Faltan ${3 - n} para empezar.</p>` : ""}`
        : `<p>Espera a que <span data-notranslate>${esc(game.hostName || "")}</span> empiece…</p><div class="v-dots"><i></i><i></i><i></i></div>`}</div>`;
    if (host) {
      $("im-cr").value = String(game.clueRounds || 2);
      $("im-cat").onchange = e => update(ref(rtdb, P.game), { cat: e.target.value });
      $("im-cr").onchange = e => update(ref(rtdb, P.game), { clueRounds: Number(e.target.value) });
      $("im-start").onclick = startRound;
    }
  } else if (game.state === "clues") {
    const order = orderList(), n = order.length, who = order[game.turn % n], pass = Math.floor(game.turn / n);
    const mine = who === uid && inOrder();
    stage.innerHTML = `${hostBar}${roleCard()}
      <div class="imp-card"><div class="imp-q"><span>Ronda ${game.round} · pista ${pass + 1} de ${game.clueRounds || 2}</span>${timerHtml(game.turnStart, TURN_S)}</div>
        ${mine ? `<h2>✏️ ¡Tu turno! Escribe una pista en inglés</h2>
          <form id="im-clue" class="imp-clueform"><input maxlength="40" placeholder="One word or a short phrase…" autocomplete="off" aria-label="Tu pista" required><button class="btn btn-primary">Enviar pista</button></form>`
          : `<h2>Turno de <span data-notranslate>${esc(nameOf(who))}</span>…</h2>`}
        ${clueTable()}</div>`;
    if (mine) { const f = $("im-clue"); f.onsubmit = e => { e.preventDefault(); sendClue(f.querySelector("input").value); }; f.querySelector("input").focus(); }
  } else if (game.state === "vote") {
    const voted = myVote?.round === game.round;
    const can = inOrder() && !isT;
    stage.innerHTML = `${hostBar}${roleCard()}
      <div class="imp-card"><div class="imp-q"><span>🗳️ ¡A votar! Discutan en el chat</span>${timerHtml(game.voteStart, VOTE_S)}</div>
        ${clueTable()}
        ${can ? (voted ? `<p class="imp-voted">✅ Ya votaste. Esperando a los demás…</p>`
          : `<h2>¿Quién es el impostor?</h2><div class="imp-votes">${orderList().filter(id => id !== uid && players[id]).map(id => `<button class="imp-vbtn" data-v="${id}"><span class="imp-dot" style="--c:${esc(players[id].color)}">${esc(nameOf(id)[0])}</span><span data-notranslate>${esc(nameOf(id))}</span></button>`).join("")}
            <button class="imp-vbtn skip" data-v="skip">🤷 No sé (saltar)</button></div>`) : `<p class="muted">Los jugadores están votando…</p>`}
        ${host ? `<p class="muted small">Votos: <b id="im-votecount"></b></p>` : ""}</div>`;
    stage.querySelectorAll("[data-v]").forEach(b => (b.onclick = () => vote(b.dataset.v)));
    drawVoteCount();
  } else if (game.state === "guess") {
    const amImp = myRole?.imp && inOrder();
    const opts = Array.isArray(game.options) ? game.options : Object.values(game.options || {});
    stage.innerHTML = `${hostBar}<div class="imp-card"><div class="imp-q"><span>🎯 ¡Atraparon a <span data-notranslate>${esc(nameOf(game.reveal?.out))}</span>!</span>${timerHtml(game.guessStart, GUESS_S)}</div>
      ${amImp ? `<h2>Última oportunidad: ¿cuál era la palabra secreta?</h2><div class="imp-opts">${opts.map(w => `<button class="imp-obtn" data-w="${esc(w)}" data-notranslate>${esc(w)}</button>`).join("")}</div>`
        : `<h2>El impostor intenta adivinar la palabra…</h2><div class="v-dots"><i></i><i></i><i></i></div>`}</div>`;
    stage.querySelectorAll("[data-w]").forEach(b => (b.onclick = () => { stage.querySelectorAll("[data-w]").forEach(x => (x.disabled = true)); guessWord(b.dataset.w); }));
  } else if (game.state === "result") {
    const r = game.reveal || {};
    const crewWin = r.winner === "crew";
    const meImp = r.imp === uid, iWon = inOrder() && (crewWin ? !meImp : meImp);
    const counts = r.counts || {};
    stage.innerHTML = `${hostBar}<div class="imp-card imp-result ${crewWin ? "crew" : "imp"}">
      <div class="imp-logo">${crewWin ? "🎉" : "🕵️"}</div>
      <h1>${crewWin ? "¡Ganó la tripulación!" : "¡Ganó el impostor!"}</h1>
      ${inOrder() && !isT ? `<p class="imp-you">${iWon ? "🏆 ¡Ganaste esta ronda!" : "😅 Esta vez no…"}</p>` : ""}
      <p>El impostor era <b data-notranslate>${esc(nameOf(r.imp))}</b> y la palabra era <b data-notranslate>${esc(r.word || "")}</b>.</p>
      <p class="muted">${r.caught ? (r.guessOk ? "Lo atraparon, pero adivinó la palabra. 😮" : `Lo atraparon y no adivinó${r.guess ? ` (dijo <span data-notranslate>“${esc(r.guess)}”</span>)` : ""}.`) : (r.out ? `Votaron por <span data-notranslate>${esc(nameOf(r.out))}</span>, pero era inocente.` : "Nadie fue expulsado (empate o se saltaron).")}</p>
      <div class="imp-tally">${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([id, c]) => `<span><span data-notranslate>${id === "skip" ? "🤷" : esc(nameOf(id))}</span>: ${c}</span>`).join("")}</div>
      ${clueTable()}
      ${host ? `<div class="g-row"><button class="btn btn-primary imp-go" id="im-next">▶ Otra ronda</button></div>` : `<p class="muted small">Espera la siguiente ronda…</p>`}</div>`;
    $("im-next")?.addEventListener("click", startRound);
  }
  $("im-end")?.addEventListener("click", endGame);
}
draw();
