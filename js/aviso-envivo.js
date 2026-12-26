// Aviso de clase en vivo en las páginas del alumno: si su profe inicia una videollamada
// para su grupo o para él, aparece un aviso rojo arriba y un punto en "📹 En vivo" del menú.
import { waitForUser, getProfile, roleBadge } from "./firebase.js?v=1a1905a9";
import { watchMyCalls } from "./llamada.js?v=31aa41f2";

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

// Buzón privado con el profe: botón 📬 arriba (con cuántos mensajes nuevos hay) y un aviso amarillo
if (profile?.role === "student" && profile.active === true) {
  const { openThread, watchStudentInbox } = await import("./buzon.js");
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
  const open = () => openThread({ sid: user.uid, who: "s", title: "Mensajes con tu profe", subtitle: "Solo tú y tu profe ven esta conversación" });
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
