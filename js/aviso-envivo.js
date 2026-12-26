// Aviso de clase en vivo en las páginas del alumno: si su profe inicia una videollamada
// para su grupo o para él, aparece un aviso rojo arriba y un punto en "📹 En vivo" del menú.
import { waitForUser, getProfile, roleBadge } from "./firebase.js?v=f03801f4";
import { watchMyCalls } from "./llamada.js?v=14b4b92d";

const user = await waitForUser();
const profile = user ? await getProfile(user.uid).catch(() => null) : null;

// Etiqueta del tipo de perfil junto al nombre de usuario (arriba)
if (profile && profile.role === "student") {
  const who = document.querySelector(".topbar #who");
  who?.insertAdjacentHTML("beforebegin", roleBadge(profile, user.uid));
}

if (profile?.role === "student" && profile.active === true) {
  const nav = document.querySelector("nav.districts");
  const link = nav?.querySelector('a[href="envivo.html"]');
  const banner = document.createElement("a");
  banner.className = "live-banner";
  banner.href = "envivo.html";
  banner.hidden = true;
  nav?.after(banner);

  watchMyCalls({ uid: user.uid, groupId: profile.groupId }, calls => {
    const on = calls.length > 0;
    link?.classList.toggle("live", on);
    banner.hidden = !on;
    if (on) banner.innerHTML = `<span class="live-dot"></span> ${calls.length === 1
      ? (calls[0].kind === "one" ? "Tu profe te está llamando" : "Tu profe inició una clase en vivo")
      : "Hay clases en vivo"} · Entrar`;
  });
}

// Juego en vivo de su clase: aviso morado para entrar
if (profile?.role === "student" && profile.active === true && profile.groupId && !location.pathname.endsWith("vivo.html")) {
  const { getDatabase, ref, onValue } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js");
  const { app } = await import("./firebase.js?v=f03801f4");
  const gb = document.createElement("a");
  gb.className = "game-banner";
  gb.href = "vivo.html";
  gb.hidden = true;
  (document.querySelector("nav.districts") || document.querySelector(".topbar"))?.after(gb);
  onValue(ref(getDatabase(app), `live/${profile.groupId}`), s => {
    const v = s.val();
    gb.hidden = !v;
    if (v) gb.innerHTML = `🏆 <b>¡Juego en vivo!</b> ${v.title ? "“" + v.title.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])) + "”" : ""} · ${v.state === "lobby" ? "Entra ya" : "Entrar"} →`;
  }, () => {});
}

// Buzón privado con el profe: botón 📬 arriba (con cuántos mensajes nuevos hay) y un aviso amarillo
if (profile?.role === "student" && profile.active === true) {
  const { openThread, watchStudentInbox, startPresence } = await import("./buzon.js?v=6e9551fc");
  startPresence(user.uid);
  // El profe de tu clase (para mostrar si está en línea)
  let teacherUid = "";
  import("./firebase.js?v=f03801f4").then(async ({ db, ownerOf }) => {
    const { doc, getDoc } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js");
    const g = profile.groupId && await getDoc(doc(db, "groups", profile.groupId));
    if (g?.exists()) teacherUid = ownerOf(g.data());
  }).catch(() => {});
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-ghost btn-sm inbox-btn";
  btn.innerHTML = `📬 <span class="inbox-tx">Mensajes</span><span class="dot-badge" hidden></span>`;
  btn.title = "Mensajes con tu profe";
  const who = document.querySelector(".topbar .who");
  who?.prepend(btn);
  const nav = document.querySelector("nav.districts");
  const banner = document.createElement("button");
  banner.type = "button";
  banner.className = "inbox-banner";
  banner.hidden = true;
  nav?.after(banner);
  const open = () => openThread({ sid: user.uid, who: "s", title: "Tu profe", subtitle: "Solo tú y tu profe ven esta conversación", staff: true, peer: teacherUid });
  btn.onclick = open;
  banner.onclick = open;
  watchStudentInbox(user.uid, meta => {
    const n = Number(meta.unreadS) || 0;
    const b = btn.querySelector(".dot-badge");
    b.hidden = !n;
    b.textContent = n > 9 ? "9+" : n;
    banner.hidden = !n;
    banner.innerHTML = `📬 Tu profe te escribió${n > 1 ? ` (${n} mensajes nuevos)` : ""} · Ver mensaje`;
  });
}
