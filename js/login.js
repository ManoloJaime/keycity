import { auth, toEmail, getProfile, applySiteName, waitForUser } from "./firebase.js?v=20261221j";
import { signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

applySiteName();
const form = document.getElementById("login-form");
const err = document.getElementById("login-error");
const btn = form.querySelector("button");
const INACTIVE = "Tu cuenta no está activa. Habla con tu profesor.";

if (new URLSearchParams(location.search).get("e") === "inactiva") err.textContent = INACTIVE;

async function enter(user) {
  const p = await getProfile(user.uid);
  if (!p || p.active !== true) { await signOut(auth); err.textContent = INACTIVE; return; }
  location.replace(p.role === "teacher" ? "admin.html" : "app.html");
}

// Si ya había sesión abierta, entra directo
waitForUser().then(u => { if (u) enter(u).catch(() => {}); });

const MESSAGES = {
  "auth/invalid-credential": "Usuario o contraseña incorrectos.",
  "auth/invalid-email": "Ese usuario no es válido.",
  "auth/too-many-requests": "Demasiados intentos. Espera unos minutos.",
  "auth/network-request-failed": "Sin conexión. Revisa tu internet."
};

form.addEventListener("submit", async e => {
  e.preventDefault();
  err.textContent = "";
  btn.disabled = true;
  try {
    const cred = await signInWithEmailAndPassword(
      auth, toEmail(form.username.value), form.password.value);
    await enter(cred.user);
  } catch (ex) {
    err.textContent = MESSAGES[ex.code] || "No se pudo entrar. Intenta de nuevo.";
  } finally {
    btn.disabled = false;
  }
});
