import { auth, db, firebaseConfig, USER_DOMAIN, SITE_NAME, requireRole, logout, applySiteName, esc } from "./firebase.js?v=81d3fda6";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc,
  serverTimestamp, query, where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";

await requireRole("teacher");
applySiteName();
document.getElementById("logout").onclick = logout;

// Segunda instancia de Auth: crea cuentas sin cerrar la sesión del profesor
const creatorAuth = getAuth(initializeApp(firebaseConfig, "creator"));

const $ = id => document.getElementById(id);
let groups = [], students = [], materials = [];
const groupName = id => groups.find(g => g.id === id)?.name ?? "Sin grupo";
const sortEs = (a, b) => a.localeCompare(b, "es", { numeric: true });

// ---------- Pestañas ----------
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("active", x === b));
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.id === `tab-${b.dataset.tab}`));
});

// ---------- Carga ----------
async function loadAll() {
  const [g, s, m] = await Promise.all([
    getDocs(collection(db, "groups")),
    getDocs(query(collection(db, "users"), where("role", "==", "student"))),
    getDocs(collection(db, "materials"))
  ]);
  groups = g.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortEs(a.name, b.name));
  students = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortEs(a.displayName, b.displayName));
  materials = m.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => sortEs(a.unit, b.unit) || (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  renderGroups(); renderGroupControls(); renderStudents(); renderMaterials();
}

// ---------- Grupos ----------
function renderGroups() {
  $("group-list").innerHTML = groups.length ? groups.map(g => {
    const n = students.filter(s => s.groupId === g.id).length;
    return `<div class="item"><div class="grow"><strong>${esc(g.name)}</strong>
      <div class="meta">${n} alumno${n === 1 ? "" : "s"}</div></div>
      <button class="btn btn-danger btn-sm" data-del-group="${g.id}" ${n ? "disabled title='Primero mueve o desactiva a sus alumnos'" : ""}>Eliminar</button></div>`;
  }).join("") : `<p class="muted">Crea tu primer grupo.</p>`;
}

$("group-form").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("group-name").value.trim();
  if (!name) return;
  await addDoc(collection(db, "groups"), { name, createdAt: serverTimestamp() });
  $("group-name").value = "";
  loadAll();
});

$("group-list").addEventListener("click", async e => {
  const id = e.target.dataset.delGroup;
  if (!id || !confirm(`¿Eliminar el grupo ${groupName(id)}?`)) return;
  await deleteDoc(doc(db, "groups", id));
  loadAll();
});

function renderGroupControls() {
  const opts = groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
  const keepNew = $("new-group").value, keepFilter = $("filter-group").value;
  $("new-group").innerHTML = opts || `<option value="">Primero crea un grupo</option>`;
  $("filter-group").innerHTML = `<option value="">Todos</option>` + opts;
  if (keepNew) $("new-group").value = keepNew;
  $("filter-group").value = keepFilter;
  const checked = new Set([...document.querySelectorAll("#m-groups input:checked")].map(i => i.value));
  $("m-groups").innerHTML = groups.map(g =>
    `<label><input type="checkbox" value="${g.id}" ${checked.has(g.id) ? "checked" : ""}> ${esc(g.name)}</label>`).join("")
    || `<span class="muted">Primero crea un grupo.</span>`;
}

// ---------- Alumnos: generar cuentas ----------
const WORDS = ["tigre","nube","cohete","pizza","delfin","lobo","mango","rayo","panda","volcan",
  "cometa","jaguar","limon","faro","robot","koala","taco","planeta","pulpo","trueno"];
const rnd = n => Math.floor(Math.random() * n);
const clean = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z\s]/g, "").trim();

function makeUsername(name, taken) {
  const p = clean(name).split(/\s+/).filter(Boolean);
  const base = ((p[0] ?? "alumno") + (p[1]?.[0] ?? "")).slice(0, 12);
  let u;
  do { u = base + (10 + rnd(90)); } while (taken.has(u));
  taken.add(u);
  return u;
}
const makePassword = () => WORDS[rnd(WORDS.length)] + (100 + rnd(900));

let pending = [];

$("preview-btn").onclick = () => {
  const groupId = $("new-group").value;
  const names = $("new-names").value.split("\n").map(s => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (!groupId) { $("preview").innerHTML = `<p class="error">Primero crea un grupo.</p>`; return; }
  if (!names.length) { $("preview").innerHTML = `<p class="error">Escribe al menos un nombre.</p>`; return; }
  const taken = new Set(students.map(s => s.username));
  pending = names.map(n => ({ displayName: n, username: makeUsername(n, taken), password: makePassword(), groupId, status: "" }));
  renderPreview(false);
};

function renderPreview(done) {
  const rows = pending.map((r, i) => `<tr>
    <td>${esc(r.displayName)}</td>
    <td>${done ? `<span class="mono">${esc(r.username)}</span>` : `<input class="mono" data-u="${i}" value="${esc(r.username)}" pattern="[a-z0-9]{3,20}">`}</td>
    <td class="mono">${esc(r.password)}</td>
    <td>${r.status === "ok" ? `<span class="status-ok">✓ creada</span>` : r.status ? `<span class="status-err">${esc(r.status)}</span>` : ""}</td>
  </tr>`).join("");
  $("preview").innerHTML = `
    <table><thead><tr><th>Nombre</th><th>Usuario</th><th>Contraseña</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    ${done
      ? `<div class="notice"><strong>Guarda o imprime esta lista ahora.</strong> Las contraseñas no se guardan en ningún lado.</div>
         <div class="actions"><button id="print-btn" class="btn btn-primary">🖨️ Imprimir tarjetas</button>
         <button id="csv-btn" class="btn">Descargar CSV</button></div>`
      : `<div class="actions"><button id="create-btn" class="btn btn-primary">Crear ${pending.length} cuenta${pending.length === 1 ? "" : "s"} en ${esc(groupName(pending[0].groupId))}</button></div>`}`;
}

$("preview").addEventListener("input", e => {
  const i = e.target.dataset.u;
  if (i !== undefined) pending[i].username = e.target.value.trim().toLowerCase();
});

$("preview").addEventListener("click", async e => {
  if (e.target.id === "create-btn") createAccounts(e.target);
  if (e.target.id === "print-btn") printCards();
  if (e.target.id === "csv-btn") downloadCsv();
});

async function createAccounts(btn) {
  const bad = pending.find(r => !/^[a-z0-9]{3,20}$/.test(r.username));
  if (bad) { alert(`Usuario no válido: "${bad.username}". Solo minúsculas y números (3 a 20).`); return; }
  btn.disabled = true;
  for (let i = 0; i < pending.length; i++) {
    const r = pending[i];
    btn.textContent = `Creando ${i + 1} de ${pending.length}…`;
    try {
      const cred = await createUserWithEmailAndPassword(creatorAuth, `${r.username}@${USER_DOMAIN}`, r.password);
      await setDoc(doc(db, "users", cred.user.uid), {
        username: r.username, displayName: r.displayName, role: "student",
        groupId: r.groupId, active: true, createdAt: serverTimestamp()
      });
      r.status = "ok";
    } catch (ex) {
      console.error(ex);
      r.status = ex.code === "auth/email-already-in-use" ? "ese usuario ya existe" : "error, intenta de nuevo";
    } finally {
      await signOut(creatorAuth).catch(() => {});
    }
  }
  renderPreview(true);
  $("new-names").value = "";
  loadAll();
}

function printCards() {
  $("print-area").innerHTML = pending.filter(r => r.status === "ok").map(r => `
    <div class="cred"><b>${esc(SITE_NAME)}</b>${esc(r.displayName)} · ${esc(groupName(r.groupId))}<br>
    Usuario: <span class="mono">${esc(r.username)}</span><br>Contraseña: <span class="mono">${esc(r.password)}</span></div>`).join("");
  window.print();
}

function downloadCsv() {
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  const csv = "﻿Nombre,Usuario,Contraseña,Grupo\n" + pending.filter(r => r.status === "ok")
    .map(r => [r.displayName, r.username, r.password, groupName(r.groupId)].map(q).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `cuentas-${groupName(pending[0].groupId).replace(/[^\w-]+/g, "_")}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Alumnos: lista ----------
$("filter-group").onchange = renderStudents;

function renderStudents() {
  const f = $("filter-group").value;
  const list = students.filter(s => !f || s.groupId === f);
  const opts = id => groups.map(g => `<option value="${g.id}" ${g.id === id ? "selected" : ""}>${esc(g.name)}</option>`).join("");
  $("student-list").innerHTML = list.length ? list.map(s => `
    <div class="item ${s.active ? "" : "inactive"}">
      <div class="grow"><strong>${esc(s.displayName)}</strong>
        <div class="meta mono">${esc(s.username)}${s.active ? "" : " · desactivada"}</div></div>
      <select data-move="${s.id}" aria-label="Grupo">${opts(s.groupId)}</select>
      <button class="btn btn-sm" data-reset="${s.id}" title="Cambiar contraseña">🔑 Contraseña</button>
      <button class="btn btn-sm ${s.active ? "btn-danger" : ""}" data-toggle="${s.id}">${s.active ? "Desactivar" : "Activar"}</button>
    </div>`).join("") : `<p class="muted">No hay alumnos aquí.</p>`;
}

// ---------- Cambiar la contraseña de un alumno (vía el Apps Script común de la escuela) ----------
$("student-list").addEventListener("click", async e => {
  const id = e.target.dataset.reset;
  if (!id) return;
  const s = students.find(x => x.id === id);
  const pw = makePassword();
  if (!confirm(`¿Darle a ${s.displayName} una contraseña nueva? La anterior dejará de funcionar.`)) return;
  const btn = e.target;
  btn.disabled = true;
  btn.textContent = "Cambiando…";
  try {
    const cfg = (await getDoc(doc(db, "config", "sheets"))).data();
    if (!cfg?.url) throw new Error("Primero conecta el Apps Script de la escuela en 📝 Exámenes → Resultados → 📊 Google Sheets.");
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ key: cfg.key, action: "resetPassword", idToken: await auth.currentUser.getIdToken(), studentUid: id, newPassword: pw })
    });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error || "Error en Apps Script");
    showNewPassword(s, pw);
  } catch (err) {
    console.error(err);
    alert(`No se pudo cambiar la contraseña.\n\n${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "🔑 Contraseña";
  }
});

function showNewPassword(s, pw) {
  const box = document.createElement("div");
  box.className = "notice";
  box.innerHTML = `✅ Nueva contraseña de <strong>${esc(s.displayName)}</strong>: usuario <span class="mono">${esc(s.username)}</span> · contraseña <span class="mono"><strong>${esc(pw)}</strong></span>
    <div class="actions"><button class="btn btn-sm btn-primary">🖨️ Imprimir tarjeta</button></div>`;
  box.querySelector("button").onclick = () => {
    $("print-area").innerHTML = `<div class="cred"><b>${esc(SITE_NAME)}</b>${esc(s.displayName)} · ${esc(groupName(s.groupId))}<br>
      Usuario: <span class="mono">${esc(s.username)}</span><br>Contraseña: <span class="mono">${esc(pw)}</span></div>`;
    window.print();
  };
  $("student-list").before(box);
}

$("student-list").addEventListener("change", async e => {
  const id = e.target.dataset.move;
  if (!id) return;
  await updateDoc(doc(db, "users", id), { groupId: e.target.value });
  loadAll();
});

$("student-list").addEventListener("click", async e => {
  const id = e.target.dataset.toggle;
  if (!id) return;
  const s = students.find(x => x.id === id);
  await updateDoc(doc(db, "users", id), { active: !s.active });
  loadAll();
});

// ---------- Materiales ----------
let editingId = null;
const TYPE_ICON = { pdf: "📄", video: "🎬", audio: "🎧", link: "🔗" };

function renderMaterials() {
  $("units").innerHTML = [...new Set(materials.map(m => m.unit))].map(u => `<option value="${esc(u)}">`).join("");
  $("material-list").innerHTML = materials.length ? materials.map(m => `
    <div class="item">
      <div class="grow"><strong>${TYPE_ICON[m.type] ?? "🔗"} ${esc(m.title)}</strong>
        <div class="meta">${esc(m.unit)} · ${m.groupIds.map(groupName).map(esc).join(", ")}</div></div>
      <a class="btn btn-sm" href="${esc(m.url)}" target="_blank" rel="noopener">Ver</a>
      <button class="btn btn-sm" data-edit="${m.id}">Editar</button>
      <button class="btn btn-danger btn-sm" data-del="${m.id}">Borrar</button>
    </div>`).join("") : `<p class="muted">Aún no hay materiales.</p>`;
}

function resetMaterialForm() {
  editingId = null;
  $("material-form").reset();
  document.querySelectorAll("#m-groups input").forEach(i => (i.checked = false));
  $("material-form-title").textContent = "Nuevo material extra";
  $("m-cancel").hidden = true;
  $("m-error").textContent = "";
}
$("m-cancel").onclick = resetMaterialForm;

$("material-form").addEventListener("submit", async e => {
  e.preventDefault();
  const groupIds = [...document.querySelectorAll("#m-groups input:checked")].map(i => i.value);
  if (!groupIds.length) { $("m-error").textContent = "Elige al menos un grupo."; return; }
  const data = {
    title: $("m-title").value.trim(), unit: $("m-unit").value.trim(), type: $("m-type").value,
    url: $("m-url").value.trim(), description: $("m-desc").value.trim(), groupIds,
    updatedAt: serverTimestamp()
  };
  if (editingId) await updateDoc(doc(db, "materials", editingId), data);
  else await addDoc(collection(db, "materials"), { ...data, createdAt: serverTimestamp() });
  resetMaterialForm();
  loadAll();
});

$("material-list").addEventListener("click", async e => {
  const { edit, del } = e.target.dataset;
  if (edit) {
    const m = materials.find(x => x.id === edit);
    editingId = edit;
    $("m-title").value = m.title; $("m-unit").value = m.unit; $("m-type").value = m.type;
    $("m-url").value = m.url; $("m-desc").value = m.description ?? "";
    document.querySelectorAll("#m-groups input").forEach(i => (i.checked = m.groupIds.includes(i.value)));
    $("material-form-title").textContent = "Editar material";
    $("m-cancel").hidden = false;
    $("material-form").scrollIntoView({ behavior: "smooth" });
  }
  if (del && confirm("¿Borrar este material?")) {
    await deleteDoc(doc(db, "materials", del));
    loadAll();
  }
});

loadAll().catch(err => {
  console.error(err);
  alert("No se pudieron cargar los datos. Revisa las reglas de Firestore.");
});
