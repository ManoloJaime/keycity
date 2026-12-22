// Aviso de clase en vivo en las páginas del alumno: si su profe inicia una videollamada
// para su grupo o para él, aparece un aviso rojo arriba y un punto en "📹 En vivo" del menú.
import { waitForUser, getProfile } from "./firebase.js?v=20261221l";
import { watchMyCalls } from "./llamada.js?v=20261221l";

const user = await waitForUser();
const profile = user ? await getProfile(user.uid).catch(() => null) : null;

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
