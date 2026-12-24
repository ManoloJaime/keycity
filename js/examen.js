import { db, requireRole, applySiteName, esc, embedUrl } from "./firebase.js?v=27edee02";
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { watchFocus, fmtDuration } from "./foco.js?v=018af87c";
import { seededShuffle, gradeAttempt, correctText, isAnswered } from "./grading.js?v=c8c985a1";

const { user, profile } = await requireRole("student");
applySiteName();

const $ = id => document.getElementById(id);
const head = $("exam-head"), body = $("exam-body"), timerEl = $("timer"), saveEl = $("save-state");
$("coins").textContent = `🪙 ${profile.coins ?? 0}`;
const examId = new URLSearchParams(location.search).get("id");

const message = (html, btn = true) => {
  body.innerHTML = `<div class="card center">${html}${btn ? `<p><a class="btn btn-primary" href="escuela.html">Volver a La Escuela</a></p>` : ""}</div>`;
};

// ---------- Pintar preguntas ----------
function media(q) {
  if (!q.audioUrl) return "";
  const em = embedUrl(q.audioUrl);
  return em
    ? `<iframe class="q-audio" src="${esc(em)}" title="Audio" allow="autoplay"></iframe>`
    : `<audio class="q-audio-native" controls preload="none" src="${esc(q.audioUrl)}"></audio>`;
}

function qHtml(q, i, ans, { seed, locked, fb }) {
  const dis = locked ? "disabled" : "";
  let inner = "";
  if (q.type === "mc") {
    const order = seededShuffle(q.options.map((_, k) => k), seed + q.id);
    inner = `<div class="q-options">${order.map(k => `
      <label class="opt"><input type="radio" name="q_${q.id}" data-q="${q.id}" value="${k}" ${ans === k ? "checked" : ""} ${dis}>
      <span>${esc(q.options[k])}</span></label>`).join("")}</div>`;
  } else if (q.type === "fill") {
    const input = `<input class="blank" data-q="${q.id}" value="${esc(ans ?? "")}" autocomplete="off" autocapitalize="none" spellcheck="false" ${dis}>`;
    const parts = q.prompt.split("___");
    inner = parts.length > 1
      ? `<p class="q-fill">${esc(parts[0])}${input}${esc(parts.slice(1).join("___"))}</p>`
      : `<p class="q-prompt">${esc(q.prompt)}</p><p class="q-fill">${input}</p>`;
  } else if (q.type === "match") {
    const a = Array.isArray(ans) ? ans : [];
    inner = `<div class="q-match">${q.lefts.map((l, li) => `
      <div class="match-row"><span>${esc(l)}</span>
        <select data-q="${q.id}" data-li="${li}" ${dis}><option value="">—</option>
        ${q.rights.map((r, ri) => `<option value="${ri}" ${a[li] === ri ? "selected" : ""}>${esc(r)}</option>`).join("")}
        </select></div>`).join("")}</div>`;
  }
  const f = fb?.[q.id];
  const fbHtml = f ? `<div class="q-fb ${f.v >= 1 ? "ok" : f.v > 0 ? "part" : "bad"}">
      ${f.v >= 1 ? "✓ Correct!" : f.v > 0 ? `◐ ${Math.round(f.v * 100)}% correcto` : "✗ Incorrect"}
      ${f.correct && f.v < 1 ? `<br>Respuesta: <strong>${esc(f.correct)}</strong>` : ""}</div>` : "";
  return `<article class="card q-card">
    <div class="q-num">${i + 1}</div>
    ${q.type !== "fill" ? `<p class="q-prompt">${esc(q.prompt)}</p>` : ""}
    ${media(q)}${inner}${fbHtml}</article>`;
}

function drawQuestions(qs, answers, opts) {
  return `<div class="q-list">${qs.map((q, i) => qHtml(q, i, answers[q.id], opts)).join("")}</div>`;
}

// Lee lo que contesta el alumno (un solo listener para toda la página)
function listenAnswers(answers, onChange) {
  body.addEventListener("input", e => {
    const el = e.target, qid = el.dataset.q;
    if (!qid || el.disabled) return;
    if (el.type === "radio") answers[qid] = Number(el.value);
    else if (el.tagName === "SELECT") {
      const q = exam.questions.find(x => x.id === qid);
      const arr = Array.from({ length: q.lefts.length }, (_, k) => answers[qid]?.[k] ?? null);
      arr[Number(el.dataset.li)] = el.value === "" ? null : Number(el.value);
      answers[qid] = arr;
    } else answers[qid] = el.value;
    onChange();
  });
}

// ---------- Cargar examen ----------
let exam;
try {
  const s = await getDoc(doc(db, "exams", examId));
  if (!s.exists()) throw new Error("no existe");
  exam = { id: s.id, ...s.data() };
} catch (e) {
  message("Este examen no está disponible.");
}

if (exam) {
  document.title = document.title.replace("Examen", exam.title);
  head.innerHTML = `<div class="exam-head">
    <span class="badge ${exam.mode === "exam" ? "open" : "practice"}">${exam.mode === "exam" ? "📝 Examen" : "🎯 Práctica"} · ${esc(exam.unit)}</span>
    <h1>${esc(exam.title)}</h1>
    <p class="muted">${exam.questionCount} preguntas${exam.mode === "exam" && exam.timeLimitMin ? ` · ${exam.timeLimitMin} minutos` : ""}</p></div>`;
  if (exam.mode === "practice") runPractice();
  else await runExam();
}

// ---------- Práctica: calificación instantánea ----------
function runPractice() {
  let round = 0, answers = {}, qs, seed;
  listenAnswers(answers, () => {});
  const draw = () => {
    seed = `${exam.id}${user.uid}${round}`;
    qs = exam.shuffle ? seededShuffle(exam.questions, seed) : exam.questions;
    body.innerHTML = drawQuestions(qs, answers, { seed }) +
      `<div class="actions center"><button id="check" class="btn btn-primary">Revisar respuestas</button></div>`;
    $("check").onclick = check;
    window.scrollTo({ top: 0 });
  };
  async function check() {
    $("check").disabled = true;
    let keys = {};
    try { keys = (await getDoc(doc(db, "examKeys", exam.id))).data()?.answers ?? {}; }
    catch (e) { console.error(e); $("check").disabled = false; return alert("No se pudo revisar. Intenta de nuevo."); }
    const g = gradeAttempt(qs, keys, answers);
    const fb = Object.fromEntries(qs.map(q => [q.id, { v: g.detail[q.id], correct: correctText(q, keys[q.id]) }]));
    const pct = Math.round((g.points / g.total) * 100);
    body.innerHTML = `<div class="card result-banner"><div class="big">${pct}%</div>
        <p>${g.points} de ${g.total} · ${pct >= 90 ? "Excellent! 🌟" : pct >= 70 ? "Good job! 👍" : "Keep practicing! 💪"}</p>
        <button id="retry" class="btn btn-primary">Intentar de nuevo</button></div>` +
      drawQuestions(qs, answers, { seed, locked: true, fb });
    $("retry").onclick = () => { round++; for (const k in answers) delete answers[k]; draw(); };
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  draw();
}

// ---------- Examen: un intento, tiempo controlado por el servidor ----------
async function runExam() {
  const ref = doc(db, "attempts", `${exam.id}_${user.uid}`);
  const seed = exam.id + user.uid;
  const qs = exam.shuffle ? seededShuffle(exam.questions, seed) : exam.questions;
  let att = null;
  try { const s = await getDoc(ref); att = s.exists() ? s.data() : null; } catch (e) { console.error(e); }

  // Resultados publicados: revisión
  if (att?.published) {
    const pct = Math.round((att.score / att.total) * 100);
    const fb = Object.fromEntries(qs.map(q => [q.id, { v: att.detail?.[q.id] ?? 0, correct: att.corrections?.[q.id] }]));
    body.innerHTML = `<div class="card result-banner"><div class="big">${att.score} / ${att.total}</div>
      <p>${pct}%${att.coinsAwarded ? ` · ganaste <strong>${att.coinsAwarded} 🪙</strong>` : ""}</p></div>` +
      drawQuestions(qs, att.answers ?? {}, { seed, locked: true, fb });
    return;
  }
  if (att?.status === "submitted") return message("✅ Ya entregaste este examen. Tu profesor publicará los resultados pronto.");
  if (exam.status !== "open") return message(att ? "El examen se cerró. Se guardaron tus respuestas." : "Este examen ya está cerrado.");

  // Pantalla de inicio
  if (!att) {
    body.innerHTML = `<div class="card center">
      <h2>Antes de empezar</h2>
      <ul class="rules">
        <li>Solo tienes <strong>un intento</strong>.</li>
        ${exam.timeLimitMin ? `<li>Tienes <strong>${exam.timeLimitMin} minutos</strong> desde que presionas "Comenzar". El reloj sigue corriendo aunque cierres la página.</li>` : "<li>No hay límite de tiempo.</li>"}
        <li>Tus respuestas se guardan solas mientras contestas.</li>
        <li>Al terminar el tiempo, el examen se entrega automáticamente.</li>
        <li>👀 Si sales de esta página (a otra pestaña, ventana o aplicación), se registra cuántas veces y cuánto tiempo, y tu profe lo verá.</li>
      </ul>
      <button id="start" class="btn btn-primary">Comenzar</button></div>`;
    await new Promise(res => ($("start").onclick = res));
    $("start").disabled = true;
    try {
      await setDoc(ref, {
        examId: exam.id, uid: user.uid, groupId: profile.groupId,
        startedAt: serverTimestamp(), savedAt: serverTimestamp(), answers: {}, status: "started"
      });
    } catch (e) {
      console.error(e);
      return message("No se pudo iniciar el examen. Recarga la página.");
    }
  } else {
    // Al reanudar, un guardado sincroniza la hora con el servidor (falla si ya se acabó el tiempo)
    try { await updateDoc(ref, { savedAt: serverTimestamp() }); }
    catch (e) { return message("⏱ Se acabó el tiempo. Se guardaron tus respuestas hasta el último guardado."); }
  }

  att = (await getDoc(ref)).data();
  const answers = { ...(att.answers ?? {}) };
  const offset = att.savedAt.toMillis() - Date.now(); // diferencia entre el reloj del servidor y el del dispositivo
  const deadline = exam.timeLimitMin ? att.startedAt.toMillis() + exam.timeLimitMin * 60000 : null;
  let locked = false, saveTimer = null, ticker = null;

  body.innerHTML = `<div id="away-note" class="notice" hidden></div>` + drawQuestions(qs, answers, { seed }) +
    `<div class="actions center"><button id="submit" class="btn btn-primary">Entregar examen</button></div>`;

  // Salidas de la página: se guardan aparte para no afectar el guardado de respuestas si las reglas no las aceptan
  const away = { count: att.away?.count ?? 0, ms: att.away?.ms ?? 0 };
  const saveAway = () => updateDoc(ref, { away: { count: away.count, ms: Math.round(away.ms) } })
    .catch(e => console.warn("No se pudo registrar la salida:", e.code));
  const showAway = () => {
    const n = $("away-note");
    if (!n || !away.count) return;
    n.hidden = false;
    n.textContent = `👀 Saliste del examen ${away.count} ${away.count === 1 ? "vez" : "veces"} (${fmtDuration(away.ms)} fuera). Tu profe puede verlo.`;
  };
  showAway();
  const focus = watchFocus({
    onLeave: () => { if (locked) return; away.count++; saveAway(); },
    onReturn: ms => { if (locked) return; away.ms += ms; saveAway(); showAway(); }
  });

  const lock = () => {
    locked = true;
    focus.stop();
    clearTimeout(saveTimer); clearInterval(ticker);
    body.querySelectorAll("input,select,button").forEach(el => (el.disabled = true));
  };
  const finish = html => { lock(); timerEl.hidden = true; saveEl.textContent = ""; message(html); };
  const failed = e => {
    console.error(e);
    if (e.code === "permission-denied") finish("⏱ Se acabó el tiempo o el examen se cerró. Se guardaron tus respuestas hasta el último guardado.");
    else saveEl.textContent = "⚠ Sin conexión: tus respuestas se guardarán al volver el internet";
  };

  async function save() {
    try { await updateDoc(ref, { answers, savedAt: serverTimestamp() }); saveEl.textContent = "✓ Guardado"; }
    catch (e) { failed(e); }
  }
  async function submit() {
    clearTimeout(saveTimer);
    try {
      await updateDoc(ref, { answers, status: "submitted", savedAt: serverTimestamp(), submittedAt: serverTimestamp() });
      finish("✅ ¡Examen entregado! Tu profesor publicará los resultados pronto.");
    } catch (e) { failed(e); }
  }

  listenAnswers(answers, () => {
    if (locked) return;
    saveEl.textContent = "Guardando…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 1200);
  });

  $("submit").onclick = () => {
    const missing = qs.filter(q => !isAnswered(q, answers[q.id])).length;
    if (confirm(missing ? `Te faltan ${missing} pregunta(s). ¿Entregar de todos modos?` : "¿Entregar el examen? Ya no podrás cambiar respuestas.")) submit();
  };

  if (deadline) {
    timerEl.hidden = false;
    const tick = () => {
      const left = deadline - (Date.now() + offset);
      if (left <= 0) { timerEl.textContent = "⏱ 0:00"; clearInterval(ticker); if (!locked) submit(); return; }
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      timerEl.textContent = `⏱ ${m}:${String(s).padStart(2, "0")}`;
      timerEl.classList.toggle("low", left < 60000);
    };
    tick();
    ticker = setInterval(tick, 1000);
  }

  window.addEventListener("beforeunload", e => { if (!locked && saveTimer) { save(); e.preventDefault(); } });
}
