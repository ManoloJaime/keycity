import { app, db, requireRole, logout, applySiteName, esc, visibleGroups } from "./firebase.js?v=f03801f4";
import {
  getDatabase, ref, get, set, update, remove, push, onValue, onChildAdded, onChildChanged, onChildRemoved,
  onDisconnect, serverTimestamp, query, limitToLast
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { collection, getDocs, query as fsQuery, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { mountTeacherNav } from "./profe-nav.js?v=ea67bb0d";
import { avatarHtml, swapAvatar, warmAvatar, SPRITES, PALETTE, defaultColor, lookOf, dirFrom } from "./avatar.js?v=336389a9";
import { watchFocus } from "./foco.js?v=018af87c";

const { user, profile } = await requireRole(["student", "teacher"]);
const isT = profile.role === "teacher";
const uid = user.uid;
const rtdb = getDatabase(app);
const $ = id => document.getElementById(id);
applySiteName();

// ================= Ajustes =================
const CATS = { greet: "👋 Greetings", ask: "❓ Questions", answer: "💬 Answers", react: "😄 Reactions", school: "📚 School" };
const DEFAULT_PHRASES = [
  ["greet", "Hi! 👋"], ["greet", "Hello everyone!"], ["greet", "Good morning!"], ["greet", "Welcome!"], ["greet", "See you later!"], ["greet", "Bye! 👋"],
  ["ask", "How are you?"], ["ask", "What's your favorite food?"], ["ask", "What's your favorite song?"], ["ask", "Do you want to play?"],
  ["ask", "Can you help me?"], ["ask", "What did you do today?"], ["ask", "Do you like video games?"], ["ask", "Where are you?"],
  ["answer", "I'm fine, thanks!"], ["answer", "I'm tired 😴"], ["answer", "Yes, sure!"], ["answer", "No, thanks."], ["answer", "I don't know 🤔"],
  ["answer", "Me too!"], ["answer", "I like pizza 🍕"], ["answer", "I like music 🎧"], ["answer", "I'm at the fountain ⛲"],
  ["react", "Cool! 😎"], ["react", "Awesome! 🤩"], ["react", "LOL 😂"], ["react", "Wow! 😮"], ["react", "Nice job! 👏"],
  ["react", "Oops! 😅"], ["react", "Thank you! 🙏"], ["react", "Sorry! 🙇"],
  ["school", "I finished my homework ✅"], ["school", "The exam was easy!"], ["school", "The exam was hard 😬"],
  ["school", "Let's study together 📚"], ["school", "Follow me! ➡️"], ["school", "Let's go to the café ☕"]
];

// Filtro: groserías comunes (se revisa el texto normalizado) y datos de contacto / redes
const BAD = [/\bpendej/, /\bput[oa]s?\b/, /\bverg(a|as|azo)\b/, /\bching/, /\bcabron/, /\bculer/, /\bmierd/, /\bjot[oa]s?\b/,
  /\bmaric/, /\bpinch[ei]/, /\bmamad/, /\bestupid/, /\bidiota/, /\bimbecil/, /\bnaco/, /\bfuck/, /\bshit/, /\bbitch/,
  /\bdick\b/, /\bbastard/, /\bass(hole)?\b/, /\bsex(o|y|ual)?\b/, /\bporn/, /\bnudes?\b/, /\bkys\b/, /\bkill (yourself|urself)/, /\bmatate\b/];
const CONTACT = /(https?:\/\/|www\.|\.(com|net|org|mx|gg|ly|io)\b|@\w|\d[\d\s.-]{6,}\d|\b(insta|instagram|whats|whatsapp|wsp|wa\.me|snap|snapchat|tiktok|discord|telegram|facebook|fb|roblox|free ?fire|dm|md)\b)/i;
let extraWords = [];
const normalize = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/0/g, "o").replace(/1/g, "i").replace(/3/g, "e").replace(/4/g, "a").replace(/5/g, "s").replace(/\$/g, "s");
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isBad = t => { const n = normalize(t); return BAD.some(r => r.test(n)) || extraWords.some(w => new RegExp(`\\b${escRe(w)}`).test(n)); };
const hasContact = t => CONTACT.test(t);

// Zona caminable (coordenadas virtuales 1000 × 600)
const WALK = { x0: 40, x1: 960, y0: 345, y1: 560 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Puertas de los edificios (coordenadas 1000 × 600): al acercarse aparece "Entrar"
const DOORS = [
  { id: "library", x: 135, x0: 20, x1: 250, name: "a la Biblioteca", icon: "📚", student: "app.html", teacher: "materiales.html" },
  { id: "games", x: 290, x0: 240, x1: 340, name: "al Salón de juegos", icon: "🎮", student: "juegos.html", teacher: "juegos.html" },
  { id: "school", x: 500, x0: 330, x1: 670, name: "a La Escuela", icon: "🏫", student: "escuela.html", teacher: "profe-examenes.html" },
  { id: "shop", x: 710, x0: 660, x1: 760, name: "a La Tienda", icon: "🛍️", student: "tienda.html", teacher: "tienda.html" }
];
const DOOR_Y = 352, NEAR = 55;

// ================= Estado =================
let offset = 0;
onValue(ref(rtdb, ".info/serverTimeOffset"), s => (offset = s.val() || 0));
const now = () => Date.now() + offset;

let myName = "", myColor = isT ? "#16794a" : defaultColor(uid), myLook = {};
let phrases = {};
let room = null, inRoom = false, settings = {}, mySanction = null;
let listeners = [];
let online = {}, sanctionsAll = {}, members = {};
let cooldown = false, recheckTimer = null;
const els = new Map();

// ================= Cabecera =================
$("logout").onclick = async () => { await exitRoom(); logout(); };
$("who").textContent = isT ? (profile.displayName || "Profe") : profile.username;
if (isT) {
  $("coins").hidden = true;
  $("districts").hidden = true;
  $("back-panel").hidden = false;
  $("teacher-panel").hidden = false;
  $("t-clear").hidden = false;
  mountTeacherNav({ user, profile, active: "plaza", onLogout: async () => { await exitRoom(); logout(); } });
} else $("coins").textContent = `🪙 ${profile.coins ?? 0}`;

const overlay = html => { $("overlay").innerHTML = html; $("overlay").hidden = !html; };
const status = t => ($("chat-status").textContent = t || "");

// ================= Avatares =================
// Posición real en pantalla (aunque vaya a medio camino), en coordenadas virtuales 1000 × 600
function currentPos(el) {
  const room = $("room").getBoundingClientRect();
  const cs = getComputedStyle(el);
  const x = (parseFloat(cs.left) / room.width) * 1000, y = (parseFloat(cs.top) / room.height) * 600;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : { x: el._x, y: el._y };
}

function placeAvatar(id, p) {
  let el = els.get(id), first = false;
  if (!el) {
    el = document.createElement("div");
    el.className = SPRITES.enabled ? "avatar has-sprite" : "avatar";
    el.innerHTML = `<div class="bubble" hidden></div><div class="fig"></div><div class="tag"></div>`;
    $("avatars").append(el);
    els.set(id, el);
    first = true;
  }
  const from = first ? { x: p.x, y: p.y } : currentPos(el);
  const px = from.x, py = from.y;
  const dist = Math.hypot(p.x - px, p.y - py);
  const secs = first ? 0 : Math.max(0.15, dist / 260);
  el.style.transitionDuration = `${secs}s`;
  el.style.left = `${p.x / 10}%`;
  el.style.top = `${p.y / 6}%`;
  el.style.zIndex = Math.round(p.y);
  el.style.setProperty("--c", p.color);
  const look = lookOf(p), dir = Number(p.dir) || 0, sit = !!p.sit && dist <= 1;
  const lookKey = JSON.stringify(look) + (p.teacher ? "T" : "") + dir + (sit ? "S" : "");
  if (el._look !== lookKey) {
    el._look = lookKey;
    swapAvatar(el.querySelector(".fig"), avatarHtml(look, !!p.teacher, dir, true, sit)); // sin parpadeo
    warmAvatar(look, !!p.teacher); // las demás direcciones y poses, en segundo plano
  }
  if (id === uid) { mySit = sit; updateSitBtn(); checkDoor(p, secs); }
  if (dist > 1) {
    el.classList.add("walking");
    clearTimeout(el._wt);
    el._wt = setTimeout(() => el.classList.remove("walking"), secs * 1000);
  }
  el.classList.toggle("teacher", !!p.teacher);
  el.classList.toggle("away", !!p.away); // salió de la página (otra pestaña, ventana o app)
  el.classList.toggle("me", id === uid);
  el.querySelector(".tag").textContent = (p.teacher ? `⭐ ${p.name}` : p.name) + (p.away ? " 💤" : "");
  el._x = p.x; el._y = p.y;
}

function dropAvatar(id) { els.get(id)?.remove(); els.delete(id); if (id === uid) { mySit = false; updateSitBtn(); } }

// Sentarse / pararse. Va en una actualización aparte para que caminar funcione aunque las reglas no la acepten.
let mySit = false;
function updateSitBtn() {
  const b = $("sit-btn");
  b.disabled = !inRoom || !els.has(uid);
  b.textContent = mySit ? "🧍 Pararse" : "🪑 Sentarse";
}
function setSit(on) {
  return update(playerRef(), { sit: on ? true : null }).catch(err => {
    console.error(err);
    if (on) $("chat-status").textContent = "No se pudo sentar (revisa las reglas de la base de datos).";
  });
}
$("sit-btn").onclick = () => { if (inRoom) setSit(!mySit); };

// Ausente: si el alumno se va a otra pestaña, ventana o aplicación, su personaje se ve como ausente.
// Va en una actualización aparte, igual que sentarse.
function setAway(on) {
  if (!inRoom) return;
  update(playerRef(), { away: on ? true : null }).catch(e => console.warn("No se pudo marcar ausencia:", e.code));
}
let focusWatch = null;
function startFocusWatch() {
  if (isT || focusWatch) return;
  focusWatch = watchFocus({ minMs: 3000, onLeave: () => setAway(true), onReturn: () => setAway(false) });
}

function showBubble(id, text) {
  const el = els.get(id);
  if (!el) return;
  const b = el.querySelector(".bubble");
  b.textContent = text;
  b.hidden = false;
  clearTimeout(b._t);
  b._t = setTimeout(() => (b.hidden = true), 6000);
}

// ================= Mensajes =================
function msgText(m) {
  if (m.kind === "phrase") return phrases[m.p]?.text ?? "💬";
  const t = m.text ?? "";
  if (!isT && (isBad(t) || hasContact(t))) return "••••";
  return t;
}

function addLog(key, m) {
  const flagged = m.kind === "text" && (isBad(m.text ?? "") || hasContact(m.text ?? ""));
  const time = new Date(m.t).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  const line = document.createElement("div");
  line.className = `log-line${flagged && isT ? " flagged" : ""}`;
  line.dataset.key = key;
  line.innerHTML = `${isT ? `<span class="time">${time}</span>` : ""}<b>${esc(m.name)}:</b> ${esc(msgText(m))}` +
    (isT ? ` <button class="del" data-del="${key}" title="Borrar mensaje">✕</button>` : "");
  const log = $("log");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.append(line);
  if (atBottom) log.scrollTop = log.scrollHeight;
  if (drawerClosed && m.t > joinedAt) { unread++; showUnread(); }
}

// ================= Pestaña del historial (se oculta hacia arriba) =================
// El historial empieza cerrado al entrar; se abre con la pestaña "💬 Chat" (los mensajes nuevos se cuentan en la burbuja)
let drawerClosed = true, unread = 0, joinedAt = Infinity;
const showUnread = () => { $("unread").hidden = !unread; $("unread").textContent = unread > 9 ? "9+" : unread; };
function setDrawer(closed) {
  drawerClosed = closed;
  $("drawer").classList.toggle("closed", closed);
  $("drawer-tab").setAttribute("aria-expanded", String(!closed));
  $("drawer-tab").querySelector(".arrow").textContent = closed ? "▾" : "▴";
  if (!closed) { unread = 0; showUnread(); $("log").scrollTop = $("log").scrollHeight; }
}
setDrawer(drawerClosed);
$("drawer-tab").onclick = e => { e.stopPropagation(); setDrawer(!drawerClosed); };

async function send(part) {
  if (!inRoom || !room || cooldown) return;
  if (!isT && mySanction?.mutedUntil > now()) return status("🔇 Estás silenciado por ahora.");
  const g = room;
  const key = push(ref(rtdb, `rooms/${g}/messages`)).key;
  cooldown = true;
  setTimeout(() => (cooldown = false), 2100);
  try {
    await update(ref(rtdb), {
      [`rooms/${g}/messages/${key}`]: { uid, name: myName, t: serverTimestamp(), ...part },
      [`rooms/${g}/last/${uid}`]: serverTimestamp()
    });
    status("");
  } catch (e) {
    console.error(e);
    status("No se pudo enviar. Espera un momento e intenta de nuevo.");
  }
}

// ================= Entrar / salir del cuarto =================
const playerRef = () => ref(rtdb, `rooms/${room}/players/${uid}`);

async function enterAsPlayer() {
  if (inRoom || !room) return;
  try {
    await onDisconnect(playerRef()).remove();
    const spot = { x: 500 + (Math.random() * 300 - 150), y: 520 + Math.random() * 35 };
    await set(playerRef(), { x: Math.round(spot.x), y: Math.round(spot.y), name: myName, color: myColor, ...lookOf(myLook), ...(isT ? { teacher: true } : {}) });
    inRoom = true;
    startFocusWatch();
    overlay("");
  } catch (e) {
    console.error(e);
    overlay("🚧 Todavía no tienes acceso a La Plaza.<br><small>Pídele a tu profe que la abra.</small>");
  }
}

async function exitAsPlayer() {
  if (!inRoom || !room) return;
  inRoom = false;
  const r = playerRef();
  await remove(r).catch(() => {});
  await onDisconnect(r).cancel().catch(() => {});
}

async function exitRoom() {
  await exitAsPlayer();
  listeners.forEach(off => off());
  listeners = [];
  els.forEach((_, id) => dropAvatar(id));
  $("log").innerHTML = "";
  online = {};
}

async function joinRoom(g) {
  await exitRoom();
  room = g;
  if (!g) return overlay("Elige un grupo.");
  const base = `rooms/${g}`;
  const denied = e => { console.error(e); overlay("🚧 Todavía no tienes acceso a La Plaza.<br><small>Pídele a tu profe que la abra.</small>"); };
  const playersRef = ref(rtdb, `${base}/players`);
  listeners.push(
    onChildAdded(playersRef, s => placeAvatar(s.key, s.val()), denied),
    onChildChanged(playersRef, s => placeAvatar(s.key, s.val())),
    onChildRemoved(playersRef, s => { dropAvatar(s.key); if (s.key === uid) inRoom = false; })
  );
  if (isT) listeners.push(onValue(playersRef, s => { online = s.val() || {}; renderPeople(); }));

  const since = now();
  joinedAt = since;
  unread = 0; showUnread();
  const msgs = query(ref(rtdb, `${base}/messages`), limitToLast(isT ? 300 : 40));
  listeners.push(
    onChildAdded(msgs, s => {
      const m = s.val();
      addLog(s.key, m);
      if (m.t > since - 1000) showBubble(m.uid, msgText(m));
    }),
    onChildRemoved(msgs, s => $("log").querySelector(`[data-key="${s.key}"]`)?.remove())
  );
  listeners.push(onValue(ref(rtdb, `settings/${g}`), s => { settings = s.val() || {}; applyState(); }, denied));
}

// Decide si el alumno puede estar en la plaza y qué controles ve
function applyState() {
  clearTimeout(recheckTimer);
  const t = now();
  const kicked = !isT && mySanction?.kickedUntil > t;
  const muted = !isT && mySanction?.mutedUntil > t;
  const hhmm = ms => new Date(ms - offset).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });

  if (isT) {
    $("t-open").checked = !!settings.open;
    $("t-free").checked = !!settings.freeChat;
    enterAsPlayer();
  } else if (!settings.open) {
    exitAsPlayer();
    overlay("🔒 La Plaza está cerrada.<br><small>Tu profe la abre en horario de clase.</small>");
  } else if (kicked) {
    exitAsPlayer();
    overlay(`🚪 Tu profe te pidió salir de La Plaza un rato.<br><small>Puedes volver a las ${hhmm(mySanction.kickedUntil)}.</small>`);
  } else enterAsPlayer();

  $("text-form").hidden = !(isT || settings.freeChat);
  $("phrases-btn").disabled = !isT && (!settings.open || kicked || muted);
  $("text-input").disabled = muted;
  status(muted ? `🔇 Estás silenciado hasta las ${hhmm(mySanction.mutedUntil)}.` : "");

  // Volver a revisar cuando termine una sanción
  const ends = [mySanction?.kickedUntil, mySanction?.mutedUntil].filter(x => x > t);
  if (ends.length) recheckTimer = setTimeout(applyState, Math.min(...ends) - t + 500);
}

// ================= Puertas =================
let doorTimer = 0;
function checkDoor(p, secs) {
  clearTimeout(doorTimer);
  $("door-prompt").hidden = true;
  doorTimer = setTimeout(() => {
    const d = DOORS.find(d => Math.abs(p.x - d.x) <= NEAR && p.y <= DOOR_Y + 30);
    const b = $("door-prompt");
    if (!d || !inRoom) { b.hidden = true; return; }
    b.dataset.href = isT ? d.teacher : d.student;
    b.textContent = `🚪 Entrar ${d.name}`;
    b.style.left = `${d.x / 10}%`;
    b.hidden = false;
  }, Math.max(0, secs * 1000));
}
$("door-prompt").addEventListener("click", async e => {
  e.stopPropagation();
  const href = e.currentTarget.dataset.href;
  e.currentTarget.disabled = true;
  await exitAsPlayer().catch(() => {});
  location.href = href;
});

// Caminar: toca el piso (o un edificio: camina hasta su puerta)
$("room").addEventListener("click", e => {
  if (!inRoom || e.target.closest(".room-overlay, .chat-drawer, .door-prompt")) return;
  const r = $("room").getBoundingClientRect();
  const vx = ((e.clientX - r.left) / r.width) * 1000, vy = ((e.clientY - r.top) / r.height) * 600;
  const door = vy < WALK.y0 - 10 ? DOORS.find(d => vx >= d.x0 && vx <= d.x1) : null;
  const x = Math.round(door ? door.x : clamp(vx, WALK.x0, WALK.x1));
  const y = Math.round(door ? DOOR_Y : clamp(vy, WALK.y0, WALK.y1));
  const me = els.get(uid);
  const here = me ? currentPos(me) : { x, y };
  const fromX = here.x, fromY = here.y;
  walkUntil = Date.now() + (Math.hypot(x - fromX, y - fromY) / 260) * 1000;
  if (mySit) setSit(false);
  update(playerRef(), { x, y, dir: dirFrom(x - fromX, y - fromY) }).catch(console.error);
});

// Mirar hacia el puntero cuando no está caminando
let walkUntil = 0, lastDirSent = 0, pendingDir = null;
$("room").addEventListener("pointermove", e => {
  if (!inRoom || e.pointerType === "touch" || Date.now() < walkUntil) return;
  const me = els.get(uid);
  if (!me) return;
  const r = me.getBoundingClientRect();
  const d = dirFrom(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height * 0.55));
  if (d === me._dirSent) return;
  pendingDir = d;
  const wait = 120 - (Date.now() - lastDirSent);
  clearTimeout(me._dt);
  me._dt = setTimeout(() => {
    if (pendingDir === null || !inRoom || Date.now() < walkUntil) return;
    me._dirSent = pendingDir;
    lastDirSent = Date.now();
    update(playerRef(), { dir: pendingDir }).catch(console.error);
    pendingDir = null;
  }, Math.max(0, wait));
});

// ================= Frases =================
let currentCat = "greet";
function renderPhrasePanel() {
  const cats = Object.keys(CATS).filter(c => Object.values(phrases).some(p => p.cat === c));
  if (!cats.includes(currentCat)) currentCat = cats[0];
  $("phrase-tabs").innerHTML = cats.map(c => `<button class="chip ${c === currentCat ? "active" : ""}" data-cat="${c}">${CATS[c]}</button>`).join("");
  $("phrase-list").innerHTML = sortedPhrases().filter(([, p]) => p.cat === currentCat)
    .map(([k, p]) => `<button class="phrase" data-p="${k}">${esc(p.text)}</button>`).join("") || `<p class="muted">Sin frases.</p>`;
}
const sortedPhrases = () => Object.entries(phrases).sort((a, b) => (a[1].o ?? 999) - (b[1].o ?? 999) || a[0].localeCompare(b[0]));

$("phrases-btn").onclick = () => { $("phrase-panel").hidden = !$("phrase-panel").hidden; renderPhrasePanel(); };
$("phrase-tabs").addEventListener("click", e => { if (e.target.dataset.cat) { currentCat = e.target.dataset.cat; renderPhrasePanel(); } });
$("phrase-list").addEventListener("click", e => {
  const p = e.target.dataset.p;
  if (!p) return;
  send({ kind: "phrase", p });
  $("phrase-panel").hidden = true;
});

$("text-form").addEventListener("submit", e => {
  e.preventDefault();
  const text = $("text-input").value.trim().replace(/\s+/g, " ");
  if (!text) return;
  if (!isT && hasContact(text)) return status("🙅 No compartas redes sociales, links ni datos de contacto.");
  if (!isT && isBad(text)) return status("🙅 Ese mensaje tiene palabras no permitidas.");
  send({ kind: "text", text });
  $("text-input").value = "";
});

// ================= Color del personaje =================
function renderColors() {
  $("colors").innerHTML = PALETTE.map(c => `<button class="swatch ${c === myColor ? "on" : ""}" style="--c:${c}" data-color="${c}" aria-label="Color ${c}"></button>`).join("");
}
$("colors").addEventListener("click", async e => {
  const c = e.target.dataset.color;
  if (!c) return;
  myColor = c;
  renderColors();
  await update(ref(rtdb, `avatars/${uid}`), { color: c }).catch(console.error);
});

// ================= Mi personaje (color y accesorios de La Tienda) =================
onValue(ref(rtdb, `avatars/${uid}`), s => {
  const av = s.val() || {};
  if (av.color) myColor = av.color;
  myLook = lookOf(av);
  renderColors();
  if (inRoom) {
    const data = { color: myColor };
    for (const k of ["hat", "face", "hand", "back"]) data[k] = myLook[k] ?? null;
    update(playerRef(), data).catch(console.error);
  }
});

// ================= Datos compartidos =================
onValue(ref(rtdb, "phrases"), s => { phrases = s.val() || {}; renderPhrasePanel(); if (isT) renderTeacherPhrases(); });
onValue(ref(rtdb, "filterWords"), s => {
  const raw = s.val() || "";
  extraWords = raw.split(",").map(w => normalize(w.trim())).filter(Boolean);
  if (isT && document.activeElement !== $("t-words")) $("t-words").value = raw;
});

// ================= Profesor =================
const shortName = n => { const p = String(n || "").trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0] || "Alumno"; };

async function syncMembers() {
  const us = await getDocs(fsQuery(collection(db, "users"), where("role", "==", "student")));
  const m = {};
  us.forEach(d => {
    const s = d.data();
    m[d.id] = { name: shortName(s.displayName || s.username), groupId: s.groupId || "", active: s.active === true, role: "student" };
  });
  m[uid] = { name: `Teacher ${String(profile.displayName || "").split(" ")[0]}`.trim(), groupId: "", active: true, role: "teacher" };
  await set(ref(rtdb, "members"), m);
  members = m;
}

async function seedPhrases() {
  const s = await get(ref(rtdb, "phrases"));
  if (s.exists()) return;
  const data = {};
  DEFAULT_PHRASES.forEach(([cat, text], o) => { data[push(ref(rtdb, "phrases")).key] = { cat, text, o }; });
  await set(ref(rtdb, "phrases"), data);
}

function renderPeople() {
  const t = now();
  const ids = new Set([
    ...Object.keys(online).filter(id => id !== uid),
    ...Object.keys(sanctionsAll).filter(id => members[id]?.groupId === room)
  ]);
  const hhmm = ms => new Date(ms - offset).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  $("t-people").innerHTML = [...ids].map(id => {
    const s = sanctionsAll[id] || {}, here = !!online[id], gone = !!online[id]?.away;
    const flags = [s.mutedUntil > t ? `🔇 hasta ${hhmm(s.mutedUntil)}` : "", s.kickedUntil > t ? `🚪 fuera hasta ${hhmm(s.kickedUntil)}` : ""].filter(Boolean).join(" · ");
    const status = [gone ? "💤 fuera de la página" : "", flags].filter(Boolean).join(" · ");
    return `<div class="person ${here ? "" : "away"}">
      <div><strong>${esc(members[id]?.name ?? online[id]?.name ?? "?")}</strong> ${here ? (gone ? "🟡" : "🟢") : ""}<div class="muted tiny">${status}</div></div>
      <div class="person-actions">
        <button class="btn btn-sm" data-mute="5" data-id="${id}">🔇 5 min</button>
        <button class="btn btn-sm" data-mute="15" data-id="${id}">🔇 15</button>
        <button class="btn btn-sm btn-danger" data-kick="15" data-id="${id}">🚪 Sacar</button>
        ${flags ? `<button class="btn btn-sm" data-pardon="${id}">✓ Perdonar</button>` : ""}
      </div></div>`;
  }).join("") || `<p class="muted tiny">Nadie en la plaza ahora.</p>`;
}

function renderTeacherPhrases() {
  $("t-phrases").innerHTML = Object.keys(CATS).map(c => {
    const list = sortedPhrases().filter(([, p]) => p.cat === c);
    return `<div class="t-cat"><strong>${CATS[c]}</strong>${list.map(([k, p]) =>
      `<span class="t-phrase">${esc(p.text)} <button data-delp="${k}" title="Quitar">✕</button></span>`).join("")}</div>`;
  }).join("");
}

if (isT) {
  $("t-phrase-cat").innerHTML = Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  try {
    await Promise.all([syncMembers(), seedPhrases()]);
  } catch (e) {
    console.error(e);
    overlay("⚠️ No se pudo conectar con Realtime Database.<br><small>Revisa que la hayas creado y que sus reglas estén publicadas.</small>");
  }
  const gs = await getDocs(collection(db, "groups"));
  const groups = visibleGroups(gs.docs.map(d => ({ id: d.id, ...d.data() })), user.uid).sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  $("t-group").innerHTML = groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("") || `<option value="">Sin grupos</option>`;
  $("t-group").onchange = () => joinRoom($("t-group").value);
  onValue(ref(rtdb, "sanctions"), s => { sanctionsAll = s.val() || {}; renderPeople(); });

  $("t-open").onchange = () => update(ref(rtdb, `settings/${room}`), { open: $("t-open").checked });
  $("t-free").onchange = () => update(ref(rtdb, `settings/${room}`), { freeChat: $("t-free").checked });

  $("t-people").addEventListener("click", async e => {
    const d = e.target.dataset, id = d.id || d.pardon;
    if (d.mute) await update(ref(rtdb, `sanctions/${id}`), { mutedUntil: now() + d.mute * 60000 });
    if (d.kick) {
      await update(ref(rtdb, `sanctions/${id}`), { kickedUntil: now() + d.kick * 60000 });
      await remove(ref(rtdb, `rooms/${room}/players/${id}`));
    }
    if (d.pardon) await remove(ref(rtdb, `sanctions/${id}`));
  });
  setInterval(renderPeople, 30000);

  $("log").addEventListener("click", e => {
    const k = e.target.dataset.del;
    if (k) remove(ref(rtdb, `rooms/${room}/messages/${k}`));
  });
  $("t-clear").onclick = async () => {
    if (!confirm("¿Borrar todo el historial del chat de este grupo?")) return;
    await remove(ref(rtdb, `rooms/${room}/messages`));
    await remove(ref(rtdb, `rooms/${room}/last`));
    $("log").innerHTML = "";
  };

  $("t-phrases").addEventListener("click", e => { const k = e.target.dataset.delp; if (k) remove(ref(rtdb, `phrases/${k}`)); });
  $("t-phrase-form").addEventListener("submit", async e => {
    e.preventDefault();
    const text = $("t-phrase-text").value.trim();
    if (!text) return;
    await push(ref(rtdb, "phrases"), { cat: $("t-phrase-cat").value, text, o: 1000 + Object.keys(phrases).length });
    $("t-phrase-text").value = "";
  });
  $("t-words-save").onclick = async () => {
    await set(ref(rtdb, "filterWords"), $("t-words").value.trim());
    $("t-words-save").textContent = "✓ Guardado";
    setTimeout(() => ($("t-words-save").textContent = "Guardar"), 1500);
  };

  myName = members[uid]?.name ?? "Teacher";
  renderColors();
  joinRoom($("t-group").value);
} else {
  // Alumno
  if (!profile.groupId) overlay("Todavía no tienes grupo. Avísale a tu profe.");
  else {
    try {
      const me = (await get(ref(rtdb, `members/${uid}`))).val();
      if (!me) throw new Error("sin acceso");
      myName = me.name;
      renderColors();
      onValue(ref(rtdb, `sanctions/${uid}`), s => { mySanction = s.val(); if (room) applyState(); });
      joinRoom(profile.groupId);
    } catch (e) {
      console.error(e);
      renderColors();
      overlay("🚧 Todavía no tienes acceso a La Plaza.<br><small>Pídele a tu profe que la abra.</small>");
    }
  }
}

window.addEventListener("pagehide", () => { if (inRoom) remove(playerRef()); });
