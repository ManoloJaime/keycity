// Buzón privado entre el profe y cada alumno (Realtime Database).
//   inbox/{alumno}/{id}   → { from: "t" | "s", text, at }     (t = profe, s = alumno)
//   inboxMeta/{alumno}    → { unreadT, unreadS, lastAt, lastText, lastFrom }
// Solo el alumno y el profe pueden leer o escribir su conversación (reglas de la base).
import { app, esc } from "./firebase.js?v=1a1905a9";
import {
  getDatabase, ref, push, update, onValue, onChildAdded, query, limitToLast, serverTimestamp, increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

export const rtdb = getDatabase(app);
const MAX = 1000;

const fmtTime = ms => {
  if (!ms) return "";
  const d = new Date(ms), now = new Date();
  const same = d.toDateString() === now.toDateString();
  return same ? d.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("es-MX", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
};

// Enviar un mensaje (who: "t" profe, "s" alumno)
export async function sendMessage(sid, who, text) {
  text = String(text || "").trim().slice(0, MAX);
  if (!text) return;
  await push(ref(rtdb, `inbox/${sid}`), { from: who, text, at: serverTimestamp() });
  await update(ref(rtdb, `inboxMeta/${sid}`), {
    [who === "t" ? "unreadS" : "unreadT"]: increment(1),
    lastAt: serverTimestamp(), lastText: text.slice(0, 120), lastFrom: who
  });
}
export const markRead = (sid, who) => update(ref(rtdb, `inboxMeta/${sid}`), { [who === "t" ? "unreadT" : "unreadS"]: 0 }).catch(() => {});

// Ventana de conversación. who: quién la abre ("t" o "s"); title: con quién hablas
export function openThread({ sid, who, title, subtitle = "" }) {
  document.getElementById("kc-thread")?.remove();
  const dlg = document.createElement("dialog");
  dlg.id = "kc-thread";
  dlg.className = "thread";
  dlg.innerHTML = `
    <div class="th-head"><div class="grow"><strong>${esc(title)}</strong>${subtitle ? `<small>${esc(subtitle)}</small>` : ""}</div>
      <button type="button" class="th-close" aria-label="Cerrar">✕</button></div>
    <div class="th-list" aria-live="polite"><p class="muted th-empty">Todavía no hay mensajes. Escribe el primero.</p></div>
    <form class="th-form">
      <textarea rows="2" maxlength="${MAX}" placeholder="${who === "t" ? "Escribe un mensaje privado…" : "Escribe a tu profe…"}" aria-label="Mensaje" required></textarea>
      <button class="btn btn-primary">Enviar</button>
    </form>`;
  document.body.append(dlg);
  const list = dlg.querySelector(".th-list"), ta = dlg.querySelector("textarea");
  const off = onChildAdded(query(ref(rtdb, `inbox/${sid}`), limitToLast(150)), s => {
    const m = s.val();
    dlg.querySelector(".th-empty")?.remove();
    const el = document.createElement("div");
    el.className = `th-msg ${m.from === who ? "mine" : "theirs"}`;
    el.innerHTML = `<p>${esc(m.text).replace(/\n/g, "<br>")}</p><time>${fmtTime(m.at)}</time>`;
    list.append(el);
    list.scrollTop = list.scrollHeight;
    if (m.from !== who) markRead(sid, who);
  }, e => { list.innerHTML = `<p class="notice">No se pudieron leer los mensajes (${esc(e.code || e.message)}).</p>`; });
  markRead(sid, who);
  const close = () => { off(); dlg.close(); dlg.remove(); };
  dlg.querySelector(".th-close").onclick = close;
  dlg.addEventListener("cancel", e => { e.preventDefault(); close(); });
  dlg.addEventListener("click", e => { if (e.target === dlg) close(); });
  dlg.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true;
    try { await sendMessage(sid, who, ta.value); ta.value = ""; ta.focus(); }
    catch (err) { console.error(err); alert("No se pudo enviar el mensaje (" + (err.code || err.message) + ")."); }
    finally { btn.disabled = false; }
  });
  ta.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); dlg.querySelector("form").requestSubmit(); } });
  dlg.showModal();
  ta.focus();
}

// Profe: avisa cuántos mensajes sin leer hay (de todos los alumnos)
export function watchTeacherInbox(cb) {
  return onValue(ref(rtdb, "inboxMeta"), s => cb(s.val() || {}), e => console.warn("buzón:", e.code));
}
// Alumno: su propia conversación
export function watchStudentInbox(sid, cb) {
  return onValue(ref(rtdb, `inboxMeta/${sid}`), s => cb(s.val() || {}), e => console.warn("buzón:", e.code));
}
export { fmtTime };
