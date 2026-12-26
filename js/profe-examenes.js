import { db, requireRole, logout, applySiteName, esc, visibleGroups, isAdmin, ownerOf, teacherVisible } from "./firebase.js?v=f03801f4";
import { fmtDuration } from "./foco.js?v=018af87c";
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField,
  serverTimestamp, query, where, writeBatch, increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { mountTeacherNav } from "./profe-nav.js?v=ea67bb0d";
import { TYPE_LABEL, COINS_PER_EXAM, gradeAttempt, gradeQuestion, answerText, correctText, newId, seededShuffle } from "./grading.js?v=c8c985a1";

const { user: me, profile: meProfile } = await requireRole("teacher");
applySiteName();
mountTeacherNav({ user: me, profile: meProfile, active: "examenes" });
document.getElementById("logout").onclick = logout;

const $ = id => document.getElementById(id);
const sortEs = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
let groups = [], exams = [], teachers = [];
const ADMIN = isAdmin(me.uid);
// Dueño de un examen: quien lo creó (los de antes son del administrador principal)
const examOwner = x => ownerOf({ teacherId: x.createdBy });
const ownerName = x => x.createdByName || teachers.find(t => t.id === examOwner(x))?.displayName || "otro maestro";
// Mis clases (también para el administrador: en Resultados solo cuentan las del examen)
let myGroups = [];
const groupName = id => groups.find(g => g.id === id)?.name ?? "?";
const STATUS = { draft: "Borrador", open: "Abierto", closed: "Cerrado" };

function show(view) {
  ["list", "editor", "results"].forEach(v => ($(`view-${v}`).hidden = v !== view));
  window.scrollTo({ top: 0 });
}
document.querySelectorAll(".back").forEach(b => (b.onclick = () => { show("list"); loadList(); }));

// =============== LISTA ===============
async function loadList() {
  const [g, e, t] = await Promise.all([getDocs(collection(db, "groups")), teacherVisible("exams", me.uid),
    getDocs(query(collection(db, "users"), where("role", "==", "teacher")))]);
  const allGroups = g.docs.map(d => ({ id: d.id, ...d.data() }));
  groups = visibleGroups(allGroups, me.uid).sort((a, b) => sortEs(a.name, b.name));
  myGroups = allGroups.filter(x => ownerOf(x) === me.uid);
  teachers = t.docs.map(d => ({ id: d.id, ...d.data() }));
  // Cada maestro ve sus exámenes; el administrador, todos (con su autor)
  exams = e.map(d => ({ groupIds: [], ...d }))
    .filter(x => ADMIN || examOwner(x) === me.uid)
    .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  $("exam-list").innerHTML = exams.length ? exams.map(x => `
    <div class="item">
      <div class="grow"><strong>${x.mode === "exam" ? "📝" : "🎯"} ${esc(x.title)}</strong>
        <div class="meta">${esc(x.unit)} · ${x.questionCount} preguntas · ${x.groupIds.map(groupName).map(esc).join(", ")}${examOwner(x) !== me.uid ? ` · de ${esc(ownerName(x))}` : ""}${x.copiedFrom ? " · copia" : ""} · ${x.shared === true ? "🌐 publicado" : "🔒 privado"}</div></div>
      <span class="badge ${x.status}">${STATUS[x.status]}${x.resultsPublished ? " · publicado" : ""}</span>
      ${x.status === "draft" ? `<button class="btn btn-sm btn-primary" data-act="open" data-id="${x.id}">Publicar para alumnos</button>` : ""}
      ${x.status === "open" ? `<button class="btn btn-sm" data-act="close" data-id="${x.id}">Cerrar</button>` : ""}
      ${x.status === "closed" ? `<button class="btn btn-sm" data-act="open" data-id="${x.id}">Reabrir</button>` : ""}
      ${x.mode === "exam" && x.status !== "draft" ? `<button class="btn btn-sm" data-act="results" data-id="${x.id}">Resultados</button>` : ""}
      <button class="btn btn-sm" data-act="edit" data-id="${x.id}">Editar</button>
      <button class="btn btn-sm btn-danger" data-act="del" data-id="${x.id}">Borrar</button>
    </div>`).join("") : `<p class="muted">Aún no tienes exámenes. Crea el primero con “+ Nuevo”, o usa una copia de uno de la escuela desde <a href="materiales.html">📚 Materiales → Exámenes</a>.</p>`;
}

const setStatus = (x, status) => updateDoc(doc(db, "exams", x.id), { status, visibleTo: status === "draft" ? [] : x.groupIds });

$("exam-list").addEventListener("click", async e => {
  const { act, id } = e.target.dataset;
  if (!act) return;
  const x = exams.find(y => y.id === id);
  if (act === "open") await setStatus(x, "open");
  if (act === "close") await setStatus(x, "closed");
  if (act === "edit") return openEditor(x);
  if (act === "results") return openResults(x);
  if (act === "del") {
    if (!confirm(`¿Borrar "${x.title}" y todos sus intentos? No se puede deshacer.`)) return;
    const at = await getDocs(query(collection(db, "attempts"), where("examId", "==", id)));
    const b = writeBatch(db);
    at.docs.forEach(d => b.delete(d.ref));
    b.delete(doc(db, "exams", id));
    b.delete(doc(db, "examKeys", id));
    await b.commit();
  }
  loadList();
});

$("new-exam").onclick = () => openEditor(null);

// =============== EDITOR ===============
let editing = null; // examen existente o null
let qs = [];        // preguntas completas (con respuesta)

const blank = type => ({
  id: newId(), type, prompt: type === "match" ? "Match the columns." : "", audioUrl: "",
  options: ["", "", "", ""], correct: 0, accepted: [""], pairs: [{ l: "", r: "" }, { l: "", r: "" }, { l: "", r: "" }]
});

async function openEditor(x) {
  editing = x;
  $("ed-heading").textContent = x ? "Editar" : "Nuevo examen o práctica";
  $("e-error").textContent = "";
  $("e-title").value = x?.title ?? "";
  $("e-unit").value = x?.unit ?? "";
  $("e-mode").value = x?.mode ?? "exam";
  $("e-time").value = x?.timeLimitMin ?? 20;
  $("e-shuffle").checked = x?.shuffle ?? true;
  $("e-groups").innerHTML = groups.map(g => `<label><input type="checkbox" value="${g.id}" ${x?.groupIds.includes(g.id) ? "checked" : ""}> ${esc(g.name)}</label>`).join("")
    || `<span class="muted">Primero crea grupos en el panel.</span>`;
  $("ed-warning").hidden = true;
  qs = [];
  if (x) {
    const keys = (await getDoc(doc(db, "examKeys", x.id))).data()?.answers ?? {};
    qs = x.questions.map(q => {
      const k = keys[q.id] ?? {};
      const full = { ...blank(q.type), ...q, audioUrl: q.audioUrl ?? "" };
      if (q.type === "mc") full.correct = k.correct ?? 0;
      if (q.type === "fill") full.accepted = k.correct ?? [""];
      if (q.type === "match") full.pairs = q.lefts.map((l, i) => ({ l, r: q.rights[k.correct?.[i]] ?? "" }));
      return full;
    });
    if (x.mode === "exam") {
      const at = await getDocs(query(collection(db, "attempts"), where("examId", "==", x.id)));
      $("ed-warning").hidden = at.empty;
    }
  } else qs = [blank("mc")];
  syncMode();
  renderQs();
  show("editor");
}

const syncMode = () => ($("e-time-wrap").hidden = $("e-mode").value === "practice");
$("e-mode").onchange = syncMode;

function renderQs() {
  $("e-questions").innerHTML = qs.map((q, i) => `
    <div class="card q-edit" data-i="${i}">
      <div class="q-head">
        <strong>${i + 1}. ${TYPE_LABEL[q.type]}</strong>
        <span class="spacer"></span>
        <button class="icon-btn" data-act="up" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
        <button class="icon-btn" data-act="down" ${i === qs.length - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>
        <button class="icon-btn danger" data-act="del" aria-label="Eliminar">✕</button>
      </div>
      <label>${q.type === "fill" ? "Oración (escribe ___ donde va el espacio)" : "Pregunta o instrucción"}
        <textarea data-f="prompt" rows="2" placeholder="${q.type === "fill" ? "Yesterday I ___ to the park." : ""}">${esc(q.prompt)}</textarea></label>
      ${q.type === "mc" ? `<div class="opts-edit">
          ${q.options.map((o, k) => `<div class="opt-edit">
            <input type="radio" name="c_${q.id}" data-correct="${k}" ${q.correct === k ? "checked" : ""} title="Respuesta correcta">
            <input data-opt="${k}" value="${esc(o)}" placeholder="Opción ${k + 1}">
            <button class="icon-btn" data-act="delopt" data-k="${k}" ${q.options.length <= 2 ? "disabled" : ""}>✕</button></div>`).join("")}
          <p class="muted small">Marca el círculo de la respuesta correcta.</p>
          ${q.options.length < 6 ? `<button class="btn btn-sm" data-act="addopt">+ Opción</button>` : ""}</div>` : ""}
      ${q.type === "fill" ? `<label>Respuestas aceptadas (separa varias con |)
          <input data-f="accepted" value="${esc(q.accepted.join(" | "))}" placeholder="went | walked"></label>
          <p class="muted small">No importan mayúsculas, espacios de más ni el punto final.</p>` : ""}
      ${q.type === "match" ? `<div class="pairs-edit">
          ${q.pairs.map((p, k) => `<div class="pair-edit">
            <input data-pair="${k}" data-side="l" value="${esc(p.l)}" placeholder="Izquierda">
            <span>→</span>
            <input data-pair="${k}" data-side="r" value="${esc(p.r)}" placeholder="Pareja correcta">
            <button class="icon-btn" data-act="delpair" data-k="${k}" ${q.pairs.length <= 2 ? "disabled" : ""}>✕</button></div>`).join("")}
          ${q.pairs.length < 10 ? `<button class="btn btn-sm" data-act="addpair">+ Par</button>` : ""}
          <p class="muted small">Escribe cada pareja correcta; al alumno se le muestran revueltas.</p></div>` : ""}
      <details ${q.audioUrl ? "open" : ""}><summary>🎧 Audio (opcional, para listening)</summary>
        <input data-f="audioUrl" value="${esc(q.audioUrl)}" placeholder="Link de Drive o .mp3"></details>
    </div>`).join("") || `<p class="muted">Agrega tu primera pregunta.</p>`;
}

// Escribir en el estado sin volver a pintar
$("e-questions").addEventListener("input", e => {
  const card = e.target.closest(".q-edit");
  if (!card) return;
  const q = qs[Number(card.dataset.i)], el = e.target, d = el.dataset;
  if (d.f === "accepted") q.accepted = el.value.split("|").map(s => s.trim());
  else if (d.f) q[d.f] = el.value;
  else if (d.opt !== undefined) q.options[Number(d.opt)] = el.value;
  else if (d.correct !== undefined) q.correct = Number(d.correct);
  else if (d.pair !== undefined) q.pairs[Number(d.pair)][d.side] = el.value;
});

// Cambios de estructura (sí vuelven a pintar)
$("e-questions").addEventListener("click", e => {
  const act = e.target.dataset.act;
  const card = e.target.closest(".q-edit");
  if (!act || !card) return;
  const i = Number(card.dataset.i), q = qs[i], k = Number(e.target.dataset.k);
  if (act === "up") [qs[i - 1], qs[i]] = [qs[i], qs[i - 1]];
  if (act === "down") [qs[i + 1], qs[i]] = [qs[i], qs[i + 1]];
  if (act === "del" && confirm("¿Eliminar esta pregunta?")) qs.splice(i, 1);
  if (act === "addopt") q.options.push("");
  if (act === "delopt") { q.options.splice(k, 1); if (q.correct >= k && q.correct > 0) q.correct--; }
  if (act === "addpair") q.pairs.push({ l: "", r: "" });
  if (act === "delpair") q.pairs.splice(k, 1);
  renderQs();
});

document.querySelector(".add-bar").addEventListener("click", e => {
  const t = e.target.dataset.add;
  if (!t) return;
  qs.push(blank(t));
  renderQs();
  $("e-questions").lastElementChild.scrollIntoView({ behavior: "smooth", block: "center" });
});

function buildExam() {
  const title = $("e-title").value.trim(), unit = $("e-unit").value.trim(), mode = $("e-mode").value;
  // Las clases que no aparecen aquí (de otros maestros, en exámenes de antes) se conservan
  const shown = new Set(groups.map(g => g.id));
  const groupIds = [...(editing?.groupIds || []).filter(id => !shown.has(id)), ...[...document.querySelectorAll("#e-groups input:checked")].map(i => i.value)];
  const timeLimitMin = mode === "exam" ? Math.max(0, Math.min(180, parseInt($("e-time").value, 10) || 0)) : 0;
  if (!title || !unit) throw "Escribe título y unidad.";
  if (!groupIds.length && mode === "exam") throw "Elige al menos un grupo.";
  if (!qs.length) throw "Agrega al menos una pregunta.";
  const questions = [], answers = {};
  qs.forEach((q, i) => {
    const n = i + 1, prompt = q.prompt.trim();
    const base = { id: q.id, type: q.type, prompt };
    if (q.audioUrl.trim()) base.audioUrl = q.audioUrl.trim();
    if (q.type === "mc") {
      if (!prompt) throw `Pregunta ${n}: escribe la pregunta.`;
      if (!q.options[q.correct]?.trim()) throw `Pregunta ${n}: la respuesta correcta está vacía.`;
      const options = [];
      let correct = 0;
      q.options.forEach((o, k) => { if (o.trim()) { if (k === q.correct) correct = options.length; options.push(o.trim()); } });
      if (options.length < 2) throw `Pregunta ${n}: necesita al menos 2 opciones.`;
      questions.push({ ...base, options });
      answers[q.id] = { correct };
    }
    if (q.type === "fill") {
      if (!prompt) throw `Pregunta ${n}: escribe la oración.`;
      const accepted = q.accepted.map(s => s.trim()).filter(Boolean);
      if (!accepted.length) throw `Pregunta ${n}: escribe al menos una respuesta aceptada.`;
      questions.push(base);
      answers[q.id] = { correct: accepted };
    }
    if (q.type === "match") {
      const pairs = q.pairs.map(p => ({ l: p.l.trim(), r: p.r.trim() })).filter(p => p.l || p.r);
      if (pairs.some(p => !p.l || !p.r)) throw `Pregunta ${n}: hay un par incompleto.`;
      if (pairs.length < 2) throw `Pregunta ${n}: necesita al menos 2 pares.`;
      const order = seededShuffle(pairs.map((_, k) => k), newId()); // revuelve la columna derecha
      questions.push({ ...base, prompt: prompt || "Match the columns.", lefts: pairs.map(p => p.l), rights: order.map(k => pairs[k].r) });
      answers[q.id] = { correct: pairs.map((_, k) => order.indexOf(k)) };
    }
  });
  return { exam: { title, unit, mode, timeLimitMin, shuffle: $("e-shuffle").checked, groupIds, questions, questionCount: questions.length }, answers };
}

$("e-save").onclick = async () => {
  $("e-error").textContent = "";
  let built;
  try { built = buildExam(); } catch (msg) { $("e-error").textContent = msg; return; }
  const btn = $("e-save");
  btn.disabled = true;
  try {
    const ref = editing ? doc(db, "exams", editing.id) : doc(collection(db, "exams"));
    const data = { ...built.exam, updatedAt: serverTimestamp() };
    if (editing) {
      data.visibleTo = editing.status === "draft" ? [] : built.exam.groupIds;
      await updateDoc(ref, data);
      await updateDoc(doc(db, "examKeys", ref.id), { answers: built.answers });
    } else {
      await setDoc(ref, { ...data, status: "draft", visibleTo: [], resultsPublished: false, createdAt: serverTimestamp(),
        shared: false, createdBy: me.uid, createdByName: meProfile.displayName || "" });
      await setDoc(doc(db, "examKeys", ref.id), { answers: built.answers, overrides: {} });
    }
    show("list");
    loadList();
  } catch (e) {
    console.error(e);
    $("e-error").textContent = "No se pudo guardar. Revisa tu conexión y las reglas de Firestore.";
  } finally { btn.disabled = false; }
};

// =============== RESULTADOS ===============
let R = null; // { exam, key, attempts: {uid: data}, roster: [] , selected }

async function openResults(x) {
  show("results");
  $("r-table").innerHTML = `<tr><td>Cargando…</td></tr>`;
  $("r-detail").innerHTML = "";
  const [k, at, us] = await Promise.all([
    getDoc(doc(db, "examKeys", x.id)),
    getDocs(query(collection(db, "attempts"), where("examId", "==", x.id))),
    getDocs(query(collection(db, "users"), where("role", "==", "student")))
  ]);
  const attempts = Object.fromEntries(at.docs.map(d => [d.data().uid, d.data()]));
  // Solo tus alumnos (el administrador ve a todos); así un examen compartido no mezcla clases
  const mine = new Set((ADMIN ? groups : myGroups).map(g => g.id));
  const roster = us.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(s => mine.has(s.groupId) || (ADMIN && attempts[s.id]))
    .filter(s => attempts[s.id] || (s.active && x.groupIds.includes(s.groupId)))
    .sort((a, b) => sortEs(groupName(a.groupId), groupName(b.groupId)) || sortEs(a.displayName, b.displayName));
  R = { exam: x, key: { answers: {}, overrides: {}, ...k.data() }, attempts, roster, selected: null };
  renderResults();
}

const gradeOf = uid => gradeAttempt(R.exam.questions, R.key.answers, R.attempts[uid]?.answers, R.key.overrides?.[uid] ?? {});
const stateOf = a => !a ? "Sin presentar" : a.status === "submitted" ? "Entregado" : R.exam.status === "open" ? "En curso" : "Entregado (tiempo)";
const cell = v => v >= 1 ? `<span class="ok">✓</span>` : v > 0 ? `<span class="part">${Math.round(v * 100)}%</span>` : `<span class="bad">✗</span>`;

// Salidas de la página durante el examen (js/foco.js)
const awayOf = a => ({ count: a?.away?.count ?? 0, ms: a?.away?.ms ?? 0 });
const awayCell = a => {
  if (!a) return "—";
  const w = awayOf(a);
  return w.count ? `<span class="away-flag" title="Salió ${w.count} ${w.count === 1 ? "vez" : "veces"}, ${fmtDuration(w.ms)} fuera en total">👀 ${w.count} · ${fmtDuration(w.ms)}</span>` : "0";
};
const awayMin = a => Math.round((awayOf(a).ms / 60000) * 10) / 10;

function renderResults() {
  const { exam: x, roster, attempts } = R;
  $("r-title").textContent = x.title;
  const delivered = roster.filter(s => attempts[s.id]).length;
  $("r-meta").textContent = `${x.groupIds.filter(id => groups.some(g => g.id === id)).map(groupName).join(", ")} · ${delivered} de ${roster.length} presentaron · ${STATUS[x.status]}${x.resultsPublished ? " · resultados publicados" : ""}`;
  $("r-toggle").textContent = x.status === "open" ? "Cerrar examen" : "Reabrir examen";
  $("r-publish").textContent = x.resultsPublished ? "Actualizar resultados publicados" : "Publicar resultados";

  const qhead = x.questions.map((q, i) => `<th title="${esc(q.prompt)}">${i + 1}</th>`).join("");
  $("r-table").innerHTML = `<thead><tr><th>Alumno</th><th>Grupo</th><th>Estado</th><th title="Veces que salió de la página y tiempo fuera">Salidas</th><th>Puntos</th>${qhead}</tr></thead><tbody>` +
    roster.map(s => {
      const a = attempts[s.id];
      const g = a ? gradeOf(s.id) : null;
      const ov = R.key.overrides?.[s.id] ?? {};
      return `<tr data-uid="${s.id}" class="${R.selected === s.id ? "sel" : ""} ${a ? "" : "absent"}">
        <td><strong>${esc(s.displayName)}</strong></td><td>${esc(groupName(s.groupId))}</td><td>${stateOf(a)}</td>
        <td>${awayCell(a)}</td>
        <td>${g ? `<strong>${g.points}</strong> / ${g.total}` : "—"}</td>
        ${x.questions.map(q => `<td>${g ? cell(g.detail[q.id]) + (q.id in ov ? "<sup>*</sup>" : "") : ""}</td>`).join("")}</tr>`;
    }).join("") + `</tbody>`;
  renderDetail();
}

$("r-table").addEventListener("click", e => {
  const tr = e.target.closest("tr[data-uid]");
  if (!tr || !R.attempts[tr.dataset.uid]) return;
  R.selected = tr.dataset.uid;
  renderResults();
  $("r-detail").scrollIntoView({ behavior: "smooth", block: "start" });
});

function renderDetail() {
  const uid = R.selected;
  if (!uid) { $("r-detail").innerHTML = ""; return; }
  const s = R.roster.find(x => x.id === uid), a = R.attempts[uid], g = gradeOf(uid);
  const ov = R.key.overrides?.[uid] ?? {};
  $("r-detail").innerHTML = `<div class="card">
    <div class="title-row"><h2>${esc(s.displayName)} · ${g.points} / ${g.total}</h2>
      <button class="btn btn-sm btn-danger" data-reset="${uid}">Reiniciar intento</button></div>
    <p class="muted">${awayOf(a).count ? `👀 Salió de la página ${awayOf(a).count} ${awayOf(a).count === 1 ? "vez" : "veces"} durante el examen, ${fmtDuration(awayOf(a).ms)} fuera en total.` : "No salió de la página durante el examen."}</p>
    ${R.exam.questions.map((q, i) => {
      const auto = gradeQuestion(q, R.key.answers[q.id], a.answers?.[q.id]);
      const cur = q.id in ov ? ov[q.id] : "auto";
      return `<div class="detail-q">
        <div class="detail-q-head"><strong>${i + 1}.</strong> ${esc(q.prompt)} ${cell(g.detail[q.id])}</div>
        <div class="detail-q-body">
          <div><span class="muted">Contestó:</span> ${esc(answerText(q, a.answers?.[q.id]))}</div>
          <div><span class="muted">Correcta:</span> ${esc(correctText(q, R.key.answers[q.id]))}</div>
        </div>
        <div class="seg">
          <button data-ov="1" data-q="${q.id}" class="${cur === 1 ? "on" : ""}">✓ Correcta</button>
          <button data-ov="0" data-q="${q.id}" class="${cur === 0 ? "on" : ""}">✗ Incorrecta</button>
          <button data-ov="auto" data-q="${q.id}" class="${cur === "auto" ? "on" : ""}">Auto (${Math.round(auto * 100)}%)</button>
        </div></div>`;
    }).join("")}</div>`;
}

$("r-detail").addEventListener("click", async e => {
  const uid = R.selected, { ov, q, reset } = e.target.dataset;
  if (ov !== undefined) {
    const path = `overrides.${uid}.${q}`;
    R.key.overrides ??= {};
    R.key.overrides[uid] ??= {};
    if (ov === "auto") delete R.key.overrides[uid][q]; else R.key.overrides[uid][q] = Number(ov);
    renderResults();
    await updateDoc(doc(db, "examKeys", R.exam.id), { [path]: ov === "auto" ? deleteField() : Number(ov) });
  }
  if (reset) {
    const s = R.roster.find(x => x.id === reset);
    if (!confirm(`¿Borrar el intento de ${s.displayName}? Podrá presentar de nuevo${R.attempts[reset].coinsAwarded ? " y se le quitarán las monedas de este examen" : ""}.`)) return;
    const b = writeBatch(db);
    b.delete(doc(db, "attempts", `${R.exam.id}_${reset}`));
    if (R.attempts[reset].coinsAwarded) b.update(doc(db, "users", reset), { coins: increment(-R.attempts[reset].coinsAwarded) });
    await b.commit();
    delete R.attempts[reset];
    R.selected = null;
    renderResults();
  }
});

$("r-toggle").onclick = async () => {
  const next = R.exam.status === "open" ? "closed" : "open";
  await setStatus(R.exam, next);
  R.exam.status = next;
  renderResults();
};

$("r-publish").onclick = async () => {
  const uids = Object.keys(R.attempts);
  if (!uids.length) return alert("Nadie ha presentado todavía.");
  if (!confirm(`Se publicarán ${uids.length} calificaciones y se cerrará el examen. Los alumnos verán su puntaje, qué preguntas acertaron y la respuesta correcta de cada una. ¿Continuar?`)) return;
  const btn = $("r-publish");
  btn.disabled = true;
  try {
    // Respuesta correcta de cada pregunta, en texto, para que el alumno la vea en su revisión
    const corrections = Object.fromEntries(R.exam.questions.map(q => [q.id, correctText(q, R.key.answers[q.id])]));
    // Lotes de 200 alumnos (2 escrituras por alumno, máximo 500 por lote)
    for (let i = 0; i < uids.length; i += 200) {
      const b = writeBatch(db);
      for (const uid of uids.slice(i, i + 200)) {
        const g = gradeOf(uid), prev = R.attempts[uid].coinsAwarded ?? 0;
        const coins = Math.round(COINS_PER_EXAM * (g.points / g.total));
        b.update(doc(db, "attempts", `${R.exam.id}_${uid}`), { score: g.points, total: g.total, detail: g.detail, corrections, published: true, coinsAwarded: coins });
        if (coins !== prev) b.update(doc(db, "users", uid), { coins: increment(coins - prev) });
        Object.assign(R.attempts[uid], { score: g.points, total: g.total, detail: g.detail, published: true, coinsAwarded: coins });
      }
      await b.commit();
    }
    await updateDoc(doc(db, "exams", R.exam.id), { resultsPublished: true, status: "closed", visibleTo: R.exam.groupIds });
    Object.assign(R.exam, { resultsPublished: true, status: "closed" });
    renderResults();
    alert("✅ Resultados publicados.");
  } catch (e) {
    console.error(e);
    alert("Algo falló al publicar. Vuelve a intentarlo: no se duplican monedas.");
  } finally { btn.disabled = false; }
};

// =============== Google Sheets (vía Apps Script en el Drive del profe) ===============
async function sheetsConfig(ask) {
  let cfg = null;
  try { cfg = (await getDoc(doc(db, "config", "sheets"))).data() ?? null; } catch (e) { console.error(e); }
  if (cfg && !ask) return cfg;
  $("s-url").value = cfg?.url ?? "";
  $("s-key").value = cfg?.key ?? "";
  $("sheets-dialog").showModal();
  const ok = await new Promise(res => {
    $("sheets-form").onsubmit = e => { e.preventDefault(); res(true); };
    $("s-cancel").onclick = () => res(false);
  });
  $("sheets-dialog").close();
  if (!ok) return null;
  cfg = { url: $("s-url").value.trim(), key: $("s-key").value.trim() };
  await setDoc(doc(db, "config", "sheets"), cfg);
  return cfg;
}

function sheetPayload() {
  const { exam: x, roster, attempts } = R;
  const qs = x.questions;
  const rows = roster.map(s => {
    const a = attempts[s.id], g = a ? gradeOf(s.id) : null;
    return [s.displayName, s.username, groupName(s.groupId), stateOf(a),
      g ? g.points : "", g ? g.total : "", g ? Math.round((g.points / g.total) * 100) / 10 : "",
      ...qs.map(q => (g ? g.detail[q.id] : "")),
      a ? awayOf(a).count : "", a ? awayMin(a) : ""];
  });
  const graded = roster.filter(s => attempts[s.id]).map(s => gradeOf(s.id));
  const questions = [["#", "Tipo", "Pregunta", "Respuesta correcta", "% de aciertos"],
    ...qs.map((q, i) => [i + 1, TYPE_LABEL[q.type], q.prompt, correctText(q, R.key.answers[q.id]),
      graded.length ? graded.reduce((t, g) => t + g.detail[q.id], 0) / graded.length : ""])];
  return {
    examId: x.id,
    teacherEmail: me.email,
    teacherName: meProfile.displayName || me.email,
    title: `${x.title} · Resultados`,
    meta: [["Examen", x.title], ["Unidad", x.unit], ["Grupos", x.groupIds.map(groupName).join(", ")],
      ["Actualizado", new Date().toLocaleString("es-MX")]],
    headers: ["Nombre", "Usuario", "Grupo", "Estado", "Puntos", "Total", "Calificación (0-10)", ...qs.map((_, i) => `P${i + 1}`), "Salidas de la página", "Minutos fuera"],
    rows,
    questions
  };
}

$("r-sheet").onclick = async () => {
  const cfg = await sheetsConfig(false);
  if (!cfg) return;
  const btn = $("r-sheet"), msg = $("r-sheet-msg");
  btn.disabled = true;
  btn.textContent = "Creando hoja…";
  msg.innerHTML = "";
  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" }, // evita la verificación previa de CORS
      body: JSON.stringify({ key: cfg.key, ...sheetPayload() })
    });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error || "Error en Apps Script");
    msg.innerHTML = `<div class="notice">✅ Hoja lista y compartida contigo. En Drive la encuentras en <strong>Compartidos conmigo</strong>; desde ahí puedes agregar un acceso directo o hacer una copia donde quieras. <a href="${esc(out.url)}" target="_blank" rel="noopener"><strong>Abrir en Google Sheets ↗</strong></a></div>`;
  } catch (e) {
    console.error(e);
    msg.innerHTML = `<div class="notice">⚠️ No se pudo crear la hoja (${esc(e.message)}). <button class="btn btn-sm" id="r-sheet-fix">Revisar conexión</button></div>`;
    $("r-sheet-fix").onclick = () => sheetsConfig(true);
  } finally {
    btn.disabled = false;
    btn.textContent = "📊 Google Sheets";
  }
};

$("r-csv").onclick = () => {
  const q = s => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const rows = R.roster.map(s => {
    const a = R.attempts[s.id], g = a ? gradeOf(s.id) : null;
    return [s.displayName, s.username, groupName(s.groupId), stateOf(a), g?.points ?? "", g?.total ?? "", g ? Math.round((g.points / g.total) * 100) / 10 : "",
      a ? awayOf(a).count : "", a ? awayMin(a) : ""].map(q).join(",");
  });
  const csv = "﻿Nombre,Usuario,Grupo,Estado,Puntos,Total,Calificación (0-10),Salidas,Minutos fuera\n" + rows.join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = `${R.exam.title.replace(/[^\w-]+/g, "_")}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
};

loadList().then(() => {
  // Desde Mis clases: profe-examenes.html?resultados=<id> abre los resultados de ese examen
  const id = new URLSearchParams(location.search).get("resultados");
  const x = id && exams.find(y => y.id === id);
  if (x) openResults(x);
}).catch(e => { console.error(e); alert("No se pudieron cargar los exámenes. Revisa las reglas de Firestore."); });
