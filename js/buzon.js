// Buzón privado entre el profe y cada alumno (Realtime Database).
//   inbox/{alumno}/{id}   → { from: "t" | "s", text, at }     (t = profe, s = alumno)
//   inboxMeta/{alumno}    → { unreadT, unreadS, lastAt, lastText, lastFrom }
// Solo el alumno y el profe pueden leer o escribir su conversación (reglas de la base).
import { app, esc } from "./firebase.js?v=c19f1cc2";
import {
  getDatabase, ref, push, set, update, onValue, onChildAdded, onDisconnect, query, limitToLast, serverTimestamp, increment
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

// ---------- En línea ----------
//   status/{uid}/{conexión} = true  (una por pestaña abierta; se borra sola al cerrar)
export function startPresence(uid) {
  onValue(ref(rtdb, ".info/connected"), s => {
    if (s.val() !== true) return;
    const me = push(ref(rtdb, `status/${uid}`));
    onDisconnect(me).remove().then(() => set(me, true)).catch(e => console.warn("presencia:", e.code));
  });
}
let online = {};
const paintOnline = (root = document) => root.querySelectorAll("[data-online]").forEach(el => {
  const on = !!online[el.dataset.online];
  el.hidden = !on; el.title = on ? "En línea" : "";
});
let watching = false;
export function watchPresence() {
  if (watching) return;
  watching = true;
  onValue(ref(rtdb, "status"), s => { online = s.val() || {}; paintOnline(); }, e => console.warn("presencia:", e.code));
  // Los nombres que se dibujan después también se actualizan
  let t = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => paintOnline(), 60); }).observe(document.body, { childList: true, subtree: true });
}
// Nombre con ★ (personal: maestros y administradores) y • si está en línea
export const nameTag = (name, { staff = false, uid = "" } = {}) =>
  `${staff ? `<span class="staff-star" title="Personal de la escuela" aria-label="Personal">★</span>` : ""}${esc(name)}${uid ? `<span class="online-dot" data-online="${esc(uid)}" hidden aria-label="En línea"></span>` : ""}`;

// ---------- Archivos adjuntos (se guardan dentro del mensaje) ----------
const MAX_FILE = 700 * 1024;        // archivos que no son imagen
const MAX_IMG_SIDE = 1280;
const readData = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
async function packFile(f) {
  if (/^image\/(png|jpe?g|webp|gif|bmp)$/i.test(f.type) && f.type !== "image/gif") {
    const img = await createImageBitmap(f);
    const k = Math.min(1, MAX_IMG_SIDE / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    let q = 0.82, data = c.toDataURL("image/webp", q);
    while (data.length > 900 * 1024 && q > 0.4) data = c.toDataURL("image/webp", (q -= 0.12));
    if (data.length > 1300 * 1024) throw new Error("La imagen es demasiado grande.");
    return { name: f.name.replace(/\.[^.]+$/, "") + ".webp", type: "image/webp", size: Math.round(data.length * 0.75), data };
  }
  if (f.size > MAX_FILE) throw new Error(`El archivo pesa ${(f.size / 1024 / 1024).toFixed(1)} MB; el máximo es 700 KB (las imágenes se achican solas).`);
  return { name: f.name.slice(0, 120), type: (f.type || "application/octet-stream").slice(0, 100), size: f.size, data: await readData(f) };
}
const kb = n => n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const fileIcon = t => /pdf/.test(t) ? "📕" : /word|document/.test(t) ? "📘" : /sheet|excel|csv/.test(t) ? "📗" : /presentation|powerpoint/.test(t) ? "📙" : /audio/.test(t) ? "🎵" : /video/.test(t) ? "🎬" : /zip|compressed/.test(t) ? "🗜️" : "📄";
function fileHtml(file) {
  if (!file?.data?.startsWith("data:")) return "";
  if (/^image\//.test(file.type)) return `<a class="th-img" href="${file.data}" download="${esc(file.name)}" title="Descargar ${esc(file.name)}"><img src="${file.data}" alt="${esc(file.name)}" loading="lazy"></a>`;
  return `<a class="th-file" href="${file.data}" download="${esc(file.name)}"><span>${fileIcon(file.type)}</span><span class="grow"><b>${esc(file.name)}</b><small>${kb(file.size || 0)} · Descargar</small></span></a>`;
}
const EMOJIS = "😀 😂 😊 😍 🤩 😎 🤔 😅 😢 😮 😴 🙏 👍 👎 👏 🙌 💪 👋 ✌️ 🤝 ❤️ 💛 💙 💚 🔥 ⭐ 🎉 ✅ ❌ ❓ ❗ 💯 📚 📝 📖 ✏️ 🏆 🎯 ⏰ 📅 🎒 🏫 🍕 ⚽ 🎮 🎵".split(" ");
const preview = (text, file) => (text || (file ? `📎 ${file.name}` : "")).slice(0, 120);

// Enviar un mensaje (who: "t" profe, "s" alumno)
export async function sendMessage(sid, who, text, file = null) {
  text = String(text || "").trim().slice(0, MAX);
  if (!text && !file) return;
  await push(ref(rtdb, `inbox/${sid}`), { from: who, text, at: serverTimestamp(), ...(file ? { file } : {}) });
  await update(ref(rtdb, `inboxMeta/${sid}`), {
    [who === "t" ? "unreadS" : "unreadT"]: increment(1),
    lastAt: serverTimestamp(), lastText: preview(text, file), lastFrom: who
  });
}
export const markRead = (sid, who) => update(ref(rtdb, `inboxMeta/${sid}`), { [who === "t" ? "unreadT" : "unreadS"]: 0 }).catch(() => {});

// Ventana de conversación (común a alumnos y maestros)
//   listPath: dónde están los mensajes · mine(m): ¿lo mandé yo? · onRead(): marcar leído · send(text)
function threadDialog({ title, subtitle = "", placeholder, listPath, mine, onRead, send, staff = false, peer = "" }) {
  watchPresence();
  document.getElementById("kc-thread")?.remove();
  const dlg = document.createElement("dialog");
  dlg.id = "kc-thread";
  dlg.className = "thread";
  dlg.innerHTML = `
    <div class="th-head"><div class="grow"><strong>${nameTag(title, { staff, uid: peer })}</strong>${subtitle ? `<small>${esc(subtitle)}</small>` : ""}</div>
      <button type="button" class="th-close" aria-label="Cerrar">✕</button></div>
    <div class="th-list" aria-live="polite"><p class="muted th-empty">Todavía no hay mensajes. Escribe el primero.</p></div>
    <div class="th-attach" hidden></div>
    <div class="th-emojis" hidden>${EMOJIS.map(e => `<button type="button">${e}</button>`).join("")}</div>
    <form class="th-form">
      <button type="button" class="th-tool th-emoji-btn" aria-label="Emojis" title="Emojis">😊</button>
      <label class="th-tool" title="Adjuntar archivo" aria-label="Adjuntar archivo">📎<input type="file" hidden></label>
      <textarea rows="2" maxlength="${MAX}" placeholder="${esc(placeholder)}" aria-label="Mensaje"></textarea>
      <button class="btn btn-primary">Enviar</button>
    </form>`;
  document.body.append(dlg);
  const list = dlg.querySelector(".th-list"), ta = dlg.querySelector("textarea");
  const off = onChildAdded(query(ref(rtdb, listPath), limitToLast(150)), s => {
    const m = s.val();
    dlg.querySelector(".th-empty")?.remove();
    const el = document.createElement("div");
    el.className = `th-msg ${mine(m) ? "mine" : "theirs"}`;
    el.innerHTML = `${fileHtml(m.file)}${m.text ? `<p>${esc(m.text).replace(/\n/g, "<br>")}</p>` : ""}<time>${fmtTime(m.at)}</time>`;
    el.querySelector("img")?.addEventListener("load", () => (list.scrollTop = list.scrollHeight));
    list.append(el);
    list.scrollTop = list.scrollHeight;
    if (!mine(m)) onRead();
  }, e => { list.innerHTML = `<p class="notice">No se pudieron leer los mensajes (${esc(e.code || e.message)}).</p>`; });
  onRead();
  const close = () => { off(); dlg.close(); dlg.remove(); };
  dlg.querySelector(".th-close").onclick = close;
  dlg.addEventListener("cancel", e => { e.preventDefault(); close(); });
  dlg.addEventListener("click", e => { if (e.target === dlg) close(); });
  // Emojis: se insertan donde está el cursor
  const emo = dlg.querySelector(".th-emojis");
  dlg.querySelector(".th-emoji-btn").onclick = () => { emo.hidden = !emo.hidden; };
  emo.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const a = ta.selectionStart ?? ta.value.length, z = ta.selectionEnd ?? a;
    ta.value = ta.value.slice(0, a) + b.textContent + ta.value.slice(z);
    ta.selectionStart = ta.selectionEnd = a + b.textContent.length;
    ta.focus();
  });
  // Archivo adjunto (uno por mensaje)
  let file = null;
  const att = dlg.querySelector(".th-attach"), fin = dlg.querySelector('input[type="file"]');
  const showAtt = (html = "") => { att.hidden = !html; att.innerHTML = html; };
  fin.onchange = async () => {
    const f = fin.files[0]; fin.value = "";
    if (!f) return;
    showAtt(`<span>⏳ Preparando ${esc(f.name)}…</span>`);
    try {
      file = await packFile(f);
      showAtt(`${/^image\//.test(file.type) ? `<img src="${file.data}" alt="">` : `<span>${fileIcon(file.type)}</span>`}<span class="grow"><b>${esc(file.name)}</b><small>${kb(file.size)}</small></span><button type="button" class="th-close" aria-label="Quitar archivo">✕</button>`);
      att.querySelector("button").onclick = () => { file = null; showAtt(); };
      ta.focus();
    } catch (err) { file = null; showAtt(); alert(err.message); }
  };
  dlg.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    if (!ta.value.trim() && !file) return;
    const btn = e.target.querySelector("button.btn");
    btn.disabled = true;
    try { await send(ta.value, file); ta.value = ""; file = null; showAtt(); emo.hidden = true; ta.focus(); }
    catch (err) { console.error(err); alert("No se pudo enviar el mensaje (" + (err.code || err.message) + ")."); }
    finally { btn.disabled = false; }
  });
  ta.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); dlg.querySelector("form").requestSubmit(); } });
  dlg.showModal();
  ta.focus();
}

// Profe ↔ alumno. who: quién la abre ("t" o "s"); title: con quién hablas
export function openThread({ sid, who, title, subtitle = "", staff = false, peer = "" }) {
  threadDialog({ staff, peer: peer || (who === "t" ? sid : ""),
    title, subtitle, placeholder: who === "t" ? "Escribe un mensaje privado…" : "Escribe a tu profe…",
    listPath: `inbox/${sid}`, mine: m => m.from === who, onRead: () => markRead(sid, who), send: (text, file) => sendMessage(sid, who, text, file)
  });
}

// ---------- Entre maestros ----------
//   staff/{uidA_uidB}/{id}    → { from: uid, text, at }   (los dos uid en orden alfabético)
//   staffMeta/{yo}/{otro}     → { unread, lastAt, lastText, lastFrom }
const pairOf = (a, b) => [a, b].sort().join("_");
export async function sendStaffMessage(me, other, text, file = null) {
  text = String(text || "").trim().slice(0, MAX);
  if (!text && !file) return;
  await push(ref(rtdb, `staff/${pairOf(me, other)}`), { from: me, text, at: serverTimestamp(), ...(file ? { file } : {}) });
  const last = { lastAt: serverTimestamp(), lastText: preview(text, file), lastFrom: me };
  await update(ref(rtdb), {
    [`staffMeta/${other}/${me}/unread`]: increment(1),
    ...Object.fromEntries(Object.entries(last).flatMap(([k, v]) => [[`staffMeta/${other}/${me}/${k}`, v], [`staffMeta/${me}/${other}/${k}`, v]]))
  });
}
export const markStaffRead = (me, other) => update(ref(rtdb, `staffMeta/${me}/${other}`), { unread: 0 }).catch(() => {});
export function openStaffThread({ me, other, title, subtitle = "Maestro" }) {
  threadDialog({ staff: true, peer: other,
    title, subtitle, placeholder: "Escribe un mensaje privado…",
    listPath: `staff/${pairOf(me, other)}`, mine: m => m.from === me, onRead: () => markStaffRead(me, other), send: (text, file) => sendStaffMessage(me, other, text, file)
  });
}
export function watchStaffInbox(me, cb) {
  return onValue(ref(rtdb, `staffMeta/${me}`), s => cb(s.val() || {}), e => console.warn("buzón maestros:", e.code));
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
