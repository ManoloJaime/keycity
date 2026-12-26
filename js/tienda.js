import { app, db, requireRole, logout, applySiteName, esc, visibleGroups } from "./firebase.js?v=1a1905a9";
import { mountTeacherNav } from "./profe-nav.js?v=c882e709";
import { ITEMS, SLOTS, SPRITES, avatarHtml, swapAvatar, warmAvatar, avatarSvg as drawingSvg, lookOf, defaultColor } from "./avatar.js?v=336389a9";
import {
  doc, getDoc, getDocs, collection, query, where, writeBatch, updateDoc, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { getDatabase, ref, get, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const { user, profile } = await requireRole(["student", "teacher"]);
const isT = profile.role === "teacher";
const uid = user.uid;
const rtdb = getDatabase(app);
const $ = id => document.getElementById(id);
applySiteName();
$("logout").onclick = logout;

let coins = profile.coins ?? 0;
let owned = new Set();
let color = isT ? "#16794a" : defaultColor(uid);
let saved = {};   // look guardado
let trying = {};  // look en el probador
let slot = "hat";
let view = 0; // dirección del personaje en el probador (0 a 7)

const msg = (t, ok = false) => { $("msg").textContent = t; $("msg").className = `shop-msg ${ok ? "ok" : ""}`; };
const showCoins = () => ($("coins").textContent = isT ? "🪙 ∞" : `🪙 ${coins}`);

if (isT) {
  $("districts").hidden = true;
  $("back-panel").hidden = false;
  $("teacher-tools").hidden = false;
  mountTeacherNav({ user, profile, active: "tienda" });
}

// ---------- Carga ----------
try {
  const av = (await get(ref(rtdb, `avatars/${uid}`))).val() || {};
  if (av.color) color = av.color;
  saved = lookOf(av);
  trying = { ...saved };
} catch (e) { console.error(e); }

if (isT) {
  Object.keys(ITEMS).forEach(id => owned.add(id)); // el profe se prueba todo gratis
  await syncPrices();
  loadGiftList();
} else {
  const items = await getDocs(collection(db, "users", uid, "items"));
  items.forEach(d => owned.add(d.id));
}
showCoins();
render();

// ---------- Pintar ----------
function render() {
  $("preview").style.setProperty("--c", color);
  swapAvatar($("preview"), avatarHtml(trying, isT, view)); // sin parpadeo al girar o probarse algo
  warmAvatar(trying, isT);
  $("worn").innerHTML = Object.entries(trying).map(([s, id]) =>
    `<span class="worn-chip">${esc(ITEMS[id].name)} <button data-off="${s}" aria-label="Quitar">✕</button></span>`).join("") || `<span class="muted tiny">Sin accesorios</span>`;
  const changed = JSON.stringify(lookOf(trying)) !== JSON.stringify(lookOf(saved));
  $("save").disabled = !changed;

  $("slot-tabs").innerHTML = Object.entries(SLOTS).map(([k, v]) => `<button class="chip ${k === slot ? "active" : ""}" data-slot="${k}">${v}</button>`).join("");
  $("items").innerHTML = Object.entries(ITEMS).filter(([, it]) => it.slot === slot).map(([id, it]) => {
    const mine = owned.has(id), on = trying[it.slot] === id;
    // Con el personaje 3D, los accesorios que aún no tienen renders se muestran como "próximamente"
    const soon = SPRITES.enabled && !SPRITES.items.has(id);
    const btn = soon
      ? `<span class="soon">🔜 Próximamente${mine ? " · ya es tuyo" : ""}</span>`
      : mine
        ? `<span class="owned">✓ Tuyo</span>`
        : `<button class="btn btn-primary btn-sm" data-buy="${id}" ${coins < it.price ? "disabled" : ""}>Comprar 🪙 ${it.price}</button>`;
    return `<div class="item-card ${on ? "on" : ""} ${mine ? "mine" : ""} ${soon ? "is-soon" : ""}" ${soon ? "" : `data-try="${id}"`}>
      <div class="item-pic" style="--c:${color}">${soon ? drawingSvg({ [it.slot]: id }) : avatarHtml({ [it.slot]: id })}</div>
      <strong>${esc(it.name)}</strong>
      ${mine ? "" : `<span class="price">🪙 ${it.price}</span>`}
      ${btn}
    </div>`;
  }).join("");
}

$("turn-l").onclick = () => { view = (view + 1) % 8; render(); };
$("turn-r").onclick = () => { view = (view + 7) % 8; render(); };

$("slot-tabs").addEventListener("click", e => { if (e.target.dataset.slot) { slot = e.target.dataset.slot; render(); } });

$("items").addEventListener("click", e => {
  const buy = e.target.dataset.buy;
  if (buy) return purchase(buy);
  const card = e.target.closest("[data-try]");
  if (!card) return;
  const id = card.dataset.try, s = ITEMS[id].slot;
  if (trying[s] === id) delete trying[s]; else trying[s] = id;
  msg("");
  render();
});

$("worn").addEventListener("click", e => { const s = e.target.dataset.off; if (s) { delete trying[s]; render(); } });

// ---------- Comprar ----------
async function purchase(id) {
  const it = ITEMS[id];
  if (coins < it.price) return msg(`Te faltan ${it.price - coins} monedas. ¡Saca buenas calificaciones! 📝`);
  if (!confirm(`¿Comprar "${it.name}" por ${it.price} monedas?`)) return;
  try {
    const priceDoc = await getDoc(doc(db, "shop", id));
    if (!priceDoc.exists()) return msg("La tienda aún no está lista: tu profe debe abrir La Tienda una vez para cargar los precios.");
    if (priceDoc.data().price !== it.price) return msg("El precio cambió. Recarga la página e intenta de nuevo.");
    const b = writeBatch(db);
    b.update(doc(db, "users", uid), { coins: coins - it.price, lastPurchase: id });
    b.set(doc(db, "users", uid, "items", id), { at: serverTimestamp() });
    await b.commit();
    coins -= it.price;
    owned.add(id);
    trying[it.slot] = id;
    showCoins();
    await saveLook();
    msg(`¡Listo! Ya tienes: ${it.name} 🎉`, true);
  } catch (e) {
    console.error(e);
    msg(e.code === "permission-denied"
      ? "La compra fue rechazada por las reglas de Firebase. Avísale a tu profe (revisar reglas de la tienda)."
      : `No se pudo comprar (${e.code || e.message}). Recarga la página e intenta de nuevo.`);
  }
}

// ---------- Guardar look ----------
async function saveLook() {
  const missing = Object.values(trying).filter(id => !owned.has(id));
  if (missing.length) return msg(`Primero compra: ${missing.map(id => ITEMS[id].name).join(", ")}`);
  const look = lookOf(trying);
  const data = { color };
  for (const s of Object.keys(SLOTS)) data[s] = look[s] ?? null; // null borra el accesorio
  await update(ref(rtdb, `avatars/${uid}`), data);
  saved = { ...look };
  render();
}
$("save").onclick = async () => {
  try { await saveLook(); if (!$("msg").textContent) msg("✓ Look guardado. ¡Ve a lucirlo a La Plaza!", true); }
  catch (e) { console.error(e); msg("No se pudo guardar. Intenta de nuevo."); }
};

// ---------- Profe: precios y monedas ----------
async function syncPrices() {
  const b = writeBatch(db);
  for (const [id, it] of Object.entries(ITEMS)) b.set(doc(db, "shop", id), { name: it.name, price: it.price });
  await b.commit().catch(e => console.error("No se pudieron sincronizar precios", e));
}

let students = [];
async function loadGiftList() {
  const [us, gs] = await Promise.all([
    getDocs(query(collection(db, "users"), where("role", "==", "student"))),
    getDocs(collection(db, "groups"))
  ]);
  const gname = Object.fromEntries(visibleGroups(gs.docs.map(d => ({ id: d.id, ...d.data() })), user.uid).map(g => [g.id, g.name]));
  students = us.docs.map(d => ({ id: d.id, ...d.data(), group: gname[d.data().groupId] ?? "—" }))
    .filter(s => s.active && gname[s.groupId])
    .sort((a, b) => a.group.localeCompare(b.group, "es", { numeric: true }) || a.displayName.localeCompare(b.displayName, "es"));
  $("g-student").innerHTML = students.map(s => `<option value="${s.id}">${esc(s.group)} · ${esc(s.displayName)}</option>`).join("");
  $("g-list").innerHTML = students.map(s => `<div class="g-row"><span>${esc(s.group)} · ${esc(s.displayName)}</span><strong>🪙 ${s.coins ?? 0}</strong></div>`).join("")
    || `<p class="muted">No hay alumnos activos.</p>`;
}

$("g-give").onclick = async () => {
  const id = $("g-student").value, n = parseInt($("g-amount").value, 10);
  if (!id || !n) return;
  const s = students.find(x => x.id === id);
  if ((s.coins ?? 0) + n < 0) return alert("No puede quedar con monedas negativas.");
  await updateDoc(doc(db, "users", id), { coins: increment(n) });
  await loadGiftList();
};
