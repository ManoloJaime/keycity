// Salón de juegos: el edificio GAMES de La Plaza. El Impostor, el juego en vivo y los juegos asignados a la clase.
import { app, db, requireRole, applySiteName, esc, ownerOf } from "./firebase.js?v=f03801f4";
import { getDatabase, ref, onValue } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { templateOf } from "./juegos.js?v=988ad3d1";

const { user, profile } = await requireRole(["student", "teacher"]);
applySiteName();
const rtdb = getDatabase(app);
const $ = id => document.getElementById(id);
const uid = user.uid, isT = profile.role === "teacher";
let g = isT ? "" : profile.groupId, offs = [];
let imp = null, impN = 0, live = null, open = isT;

if (isT) {
  const gs = await getDocs(collection(db, "groups"));
  const mine = gs.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => ownerOf(x) === uid).sort((a, b) => String(a.name).localeCompare(b.name, "es", { numeric: true }));
  $("sl-class").innerHTML = mine.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
  $("sl-class-wrap").hidden = !mine.length;
  g = mine[0]?.id || "";
  $("sl-class").onchange = e => { g = e.target.value; watch(); };
}

function watch() {
  offs.forEach(f => f()); offs = [];
  imp = null; impN = 0; live = null;
  if (!g) { $("sl-main").innerHTML = `<p class="muted">${isT ? "Todavía no tienes clases." : "Todavía no tienes clase."}</p>`; $("sl-games").innerHTML = ""; return; }
  offs.push(onValue(ref(rtdb, `impostor/${g}`), s => { imp = s.val(); draw(); }, () => {}));
  offs.push(onValue(ref(rtdb, `impostorPlayers/${g}`), s => { impN = Object.keys(s.val() || {}).length; draw(); }, () => {}));
  offs.push(onValue(ref(rtdb, `live/${g}`), s => { live = s.val(); draw(); }, () => {}));
  if (!isT) offs.push(onValue(ref(rtdb, `settings/${g}/open`), s => { open = s.val() === true; draw(); }, () => {}));
  loadGames();
  draw();
}

function draw() {
  const q = isT ? `?grupo=${g}` : "";
  const impState = imp ? (imp.state === "lobby" ? `🟢 Sala abierta · ${impN} ${impN === 1 ? "jugador" : "jugadores"}` : `🎮 Partida en curso · ${impN} ${impN === 1 ? "jugador" : "jugadores"}`) : (open ? "Nadie está jugando ahora" : "🔒 Se abre cuando tu profe abre La Plaza");
  $("sl-main").innerHTML = `
    <a class="salon-card imp" href="impostor.html${q}">
      <span class="sc-ico">🕵️</span><b>El Impostor</b>
      <small>Todos tienen la misma palabra secreta en inglés… menos uno. Da pistas, discute y vota.</small>
      <span class="sc-state">${impState}</span><span class="btn btn-primary btn-sm">${imp ? "Entrar" : "Jugar"}</span></a>
    <${live ? "a" : "div"} class="salon-card live ${live ? "" : "off"}" ${live ? `href="vivo.html"` : ""}>
      <span class="sc-ico">🏆</span><b>Juego en vivo</b>
      <small>${isT ? "Lánzalo desde Materiales → Juegos con el botón “Jugar en vivo con una clase”." : "Cuando tu profe lance uno, entras desde aquí."}</small>
      <span class="sc-state">${live ? `🟢 ¡Hay un juego en vivo! “${esc(live.title || "")}”` : "No hay juego en vivo ahora"}</span>${live && !isT ? `<span class="btn btn-primary btn-sm">Entrar</span>` : ""}</${live ? "a" : "div"}>
    <div class="salon-card soon">
      <span class="sc-ico">🛰️</span><b>La Estación</b>
      <small>Misiones en inglés, un impostor que sabotea y reuniones de emergencia.</small>
      <span class="sc-state">🔜 Próximamente</span></div>`;
}

async function loadGames() {
  try {
    const s = isT
      ? await getDocs(query(collection(db, "materials"), where("createdBy", "==", uid)))
      : await getDocs(query(collection(db, "materials"), where("groupIds", "array-contains", g)));
    const games = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(m => m.game && (!isT || (m.groupIds || []).includes(g)))
      .sort((a, b) => String(a.title).localeCompare(b.title, "es", { numeric: true }));
    $("sl-games").innerHTML = games.map(m => { const t = templateOf(m.game.template); return `<a class="salon-game" href="${m.game.template === "vivo" && isT ? `vivo.html?id=${m.id}` : `juego.html?id=${m.id}`}">
      <span>${t?.icon || "🎲"}</span><b data-notranslate>${esc(m.title)}</b><small>${esc(t?.label || "Juego")}</small></a>`; }).join("")
      || `<p class="muted">${isT ? "Todavía no asignas juegos a esta clase. Créalos en 📚 Materiales → Juegos." : "Tu profe todavía no te asigna juegos."}</p>`;
  } catch (e) { console.warn(e); $("sl-games").innerHTML = `<p class="muted">No se pudieron cargar los juegos.</p>`; }
}
watch();
