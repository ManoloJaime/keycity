import { db, requireRole, logout, applySiteName, esc } from "./firebase.js?v=f03801f4";
import { collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";

const { user, profile } = await requireRole("student");
applySiteName();
document.getElementById("logout").onclick = logout;
document.getElementById("who").textContent = profile.username;
document.getElementById("coins").textContent = `🪙 ${profile.coins ?? 0}`;

const examsEl = document.getElementById("exams");
const practicesEl = document.getElementById("practices");

if (!profile.groupId) {
  examsEl.innerHTML = `<p class="empty">Todavía no tienes grupo. Avísale a tu profesor.</p>`;
} else {
  try {
    const [ex, at] = await Promise.all([
      getDocs(query(collection(db, "exams"), where("visibleTo", "array-contains", profile.groupId))),
      getDocs(query(collection(db, "attempts"), where("uid", "==", user.uid)))
    ]);
    const attempts = Object.fromEntries(at.docs.map(d => [d.data().examId, d.data()]));
    const all = ex.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1)
        || (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
    render(examsEl, all.filter(e => e.mode === "exam"), attempts, "No hay exámenes por ahora. 😎");
    render(practicesEl, all.filter(e => e.mode === "practice"), attempts, "No hay prácticas por ahora.");
  } catch (e) {
    console.error(e);
    examsEl.innerHTML = `<p class="empty">No se pudieron cargar los exámenes.</p>`;
  }
}

function render(el, list, attempts, emptyMsg) {
  if (!list.length) { el.innerHTML = `<p class="empty">${emptyMsg}</p>`; return; }
  el.innerHTML = list.map(e => {
    const a = attempts[e.id];
    const meta = `${e.questionCount} pregunta${e.questionCount === 1 ? "" : "s"}${e.mode === "exam" && e.timeLimitMin ? ` · ${e.timeLimitMin} min` : ""}`;
    let state, action = "";
    if (e.mode === "practice") {
      state = `<span class="badge open">Abierta</span>`;
      action = `<a class="btn btn-primary btn-sm" href="examen.html?id=${e.id}">Practicar</a>`;
    } else if (a?.published) {
      const pct = Math.round((a.score / a.total) * 100);
      state = `<span class="badge done">${a.score} / ${a.total} · ${pct}%</span>`;
      action = `<a class="btn btn-sm" href="examen.html?id=${e.id}">Ver revisión</a>${a.coinsAwarded ? `<span class="coins-won">+${a.coinsAwarded} 🪙</span>` : ""}`;
    } else if (a?.status === "submitted") {
      state = `<span class="badge wait">Entregado · esperando resultados</span>`;
    } else if (e.status === "open" && a?.status === "started") {
      state = `<span class="badge open">En curso</span>`;
      action = `<a class="btn btn-primary btn-sm" href="examen.html?id=${e.id}">Continuar</a>`;
    } else if (e.status === "open") {
      state = `<span class="badge open">Disponible</span>`;
      action = `<a class="btn btn-primary btn-sm" href="examen.html?id=${e.id}">Presentar</a>`;
    } else {
      state = `<span class="badge closed">${a ? "Esperando resultados" : "Cerrado · no presentado"}</span>`;
    }
    return `<article class="exam-card ${e.mode}">
      <div class="exam-card-top"><span>${e.mode === "exam" ? "📝 Examen" : "🎯 Práctica"}</span><span class="unit">${esc(e.unit)}</span></div>
      <div class="exam-card-body">
        <h3>${esc(e.title)}</h3>
        <p class="muted">${meta}</p>
        ${state}
        <div class="actions">${action}</div>
      </div>
    </article>`;
  }).join("");
}
