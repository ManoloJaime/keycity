// Jugar una plantilla de Key City (práctica): acomodar palabras, verdadero o falso, relacionar,
// completar, memorama y el cuestionario del juego en vivo en modo práctica.
// El alumno guarda su puntaje en gameScores/{juego}_{alumno} (mejor, último y veces).
import { db, requireRole, applySiteName, esc } from "./firebase.js?v=f03801f4";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { templateOf, shuffle, scramble, same, LIVE_COLORS, LIVE_SHAPES } from "./juegos.js?v=988ad3d1";

const { user, profile } = await requireRole(["student", "teacher"]);
applySiteName();
const $ = id => document.getElementById(id);
const isT = profile.role === "teacher";
const id = new URLSearchParams(location.search).get("id");
const preview = new URLSearchParams(location.search).has("preview"); // desde el constructor, sin guardar
$("g-back").href = isT ? "materiales.html" : "app.html";
if (document.referrer && new URL(document.referrer).origin === location.origin) $("g-back").onclick = e => { e.preventDefault(); history.back(); };

const stage = $("g-stage");
let m = null, t = null;
try {
  if (preview) {
    m = { id: "preview", ...JSON.parse(sessionStorage.getItem("kc-game-preview") || "null") };
    if (!m.game) throw new Error("sin vista previa");
  } else {
    const s = id && await getDoc(doc(db, "materials", id));
    if (!s?.exists() || !s.data().game) throw new Error("no existe");
    m = { id: s.id, ...s.data() };
  }
  t = templateOf(m.game.template);
  if (!t) throw new Error("plantilla");
} catch (e) {
  console.error(e);
  $("g-title").textContent = "No se encontró el juego";
  stage.innerHTML = `<p class="muted">${preview ? "Vuelve al constructor y presiona ▶ Probar otra vez." : "Puede que ya no esté asignado a tu clase."}</p>`;
  throw e;
}
document.title = `Key City · ${m.title}`;
$("g-title").textContent = m.title;
$("g-kind").textContent = `${t.icon} ${t.label}${isT || preview ? " · vista previa (no se guarda puntaje)" : ""}`;
if (preview) { $("g-back").textContent = "✕ Cerrar"; $("g-back").onclick = e => { e.preventDefault(); window.close(); }; }
$("g-sub").textContent = "Juegos";

// ---------- Marcador ----------
let total = 0, good = 0;
const setProgress = (d, tot) => { $("g-progress").textContent = tot ? `${Math.min(d + 1, tot)} de ${tot}` : ""; $("g-bar").style.width = tot ? `${(d / tot) * 100}%` : "0"; };
const setScore = txt => ($("g-score").textContent = txt);
const sound = ok => { try { navigator.vibrate?.(ok ? 30 : [40, 40, 40]); } catch (e) { /* sin vibración */ } };

// ---------- Final y puntaje ----------
async function finish(pct, detail) {
  $("g-bar").style.width = "100%";
  $("g-progress").textContent = "¡Terminado!";
  const msg = pct >= 90 ? "¡Excelente! 🌟" : pct >= 70 ? "¡Muy bien! 👏" : pct >= 50 ? "¡Bien! Sigue practicando 💪" : "¡Inténtalo otra vez! 🔁";
  stage.innerHTML = `<div class="g-end">
    <div class="g-ring" style="--p:${pct}"><b>${pct}%</b></div>
    <h2>${msg}</h2><p class="muted">${esc(detail)}</p>
    <p class="muted small" id="g-saved"></p>
    <div class="g-row"><button class="btn btn-primary" id="g-again">🔁 Jugar otra vez</button><a class="btn" href="${$("g-back").href}">Volver</a></div></div>`;
  $("g-again").onclick = start;
  if (isT || preview) return;
  try {
    const ref = doc(db, "gameScores", `${m.id}_${user.uid}`);
    const prev = (await getDoc(ref)).data();
    const best = Math.max(pct, prev?.best ?? 0);
    await setDoc(ref, { gameId: m.id, uid: user.uid, groupId: profile.groupId || "", name: profile.displayName || "", best, last: pct, plays: (prev?.plays ?? 0) + 1, at: serverTimestamp() });
    $("g-saved").textContent = prev && pct > prev.best ? `🏅 ¡Nuevo récord! Antes: ${prev.best}%` : `Tu mejor puntaje: ${best}%`;
  } catch (e) { console.warn(e); $("g-saved").textContent = "No se pudo guardar tu puntaje."; }
}

// ---------- Plantillas por pregunta (orden, vf, completar, vivo) ----------
function sequence(items, renderOne) {
  let i = 0; good = 0; total = items.length;
  const next = () => {
    if (i >= items.length) return finish(Math.round((good / total) * 100), `${good} de ${total} correctas`);
    setProgress(i, total); setScore(`✓ ${good}`);
    renderOne(items[i], ok => { if (ok) good++; sound(ok); setScore(`✓ ${good}`); }, () => { i++; next(); });
  };
  next();
}
const feedback = (ok, extra = "") => `<div class="g-fb ${ok ? "ok" : "bad"}">${ok ? "✅ ¡Correcto!" : "❌ Casi"}${extra ? ` <span>${extra}</span>` : ""}</div>`;
const nextBtn = last => `<button class="btn btn-primary g-next">${last ? "Ver resultado" : "Siguiente →"}</button>`;

// Acomodar las palabras
function playOrden(items) {
  sequence(shuffle(items), (it, mark, go) => {
    const words = it.text.split(/\s+/);
    let pool = scramble(words).map((w, k) => ({ w, k })), picked = [];
    const draw = (state = "") => {
      stage.innerHTML = `<p class="g-ask">Acomoda las palabras en orden:</p>
        <div class="g-answer ${state}">${picked.map(p => `<button class="g-word in" data-k="${p.k}">${esc(p.w)}</button>`).join("") || `<span class="muted">Toca las palabras de abajo…</span>`}</div>
        <div class="g-pool">${pool.map(p => `<button class="g-word" data-k="${p.k}">${esc(p.w)}</button>`).join("")}</div>
        <div class="g-row"><button class="btn btn-ghost" id="g-reset" ${picked.length ? "" : "disabled"}>↺ Borrar</button>
          <button class="btn btn-primary" id="g-check" ${pool.length ? "disabled" : ""}>Comprobar</button></div>`;
      stage.querySelector(".g-pool").onclick = e => { const b = e.target.closest(".g-word"); if (!b) return; const k = +b.dataset.k; picked.push(pool.find(p => p.k === k)); pool = pool.filter(p => p.k !== k); draw(); };
      stage.querySelector(".g-answer").onclick = e => { const b = e.target.closest(".g-word"); if (!b) return; const k = +b.dataset.k; pool.push(picked.find(p => p.k === k)); picked = picked.filter(p => p.k !== k); draw(); };
      $("g-reset").onclick = () => { pool = [...pool, ...picked]; picked = []; draw(); };
      $("g-check").onclick = () => {
        const ok = same(picked.map(p => p.w).join(" "), words.join(" "));
        mark(ok);
        stage.innerHTML = `<p class="g-ask">Acomoda las palabras en orden:</p>
          <div class="g-answer ${ok ? "ok" : "bad"}">${picked.map(p => `<span class="g-word in">${esc(p.w)}</span>`).join("")}</div>
          ${feedback(ok, ok ? "" : `Era: <b>${esc(it.text)}</b>`)}${nextBtn()}`;
        stage.querySelector(".g-next").onclick = go;
      };
    };
    draw();
  });
}

// Verdadero o falso
function playVF(items) {
  sequence(shuffle(items), (it, mark, go) => {
    stage.innerHTML = `<p class="g-statement">${esc(it.text)}</p>
      <div class="g-vf"><button class="g-big true" data-v="1">✔ Verdadero</button><button class="g-big false" data-v="0">✘ Falso</button></div>`;
    stage.querySelector(".g-vf").onclick = e => {
      const b = e.target.closest("[data-v]"); if (!b) return;
      const ok = (b.dataset.v === "1") === it.answer;
      mark(ok);
      stage.querySelectorAll(".g-big").forEach(x => { x.disabled = true; x.classList.add((x.dataset.v === "1") === it.answer ? "right" : "dim"); });
      stage.insertAdjacentHTML("beforeend", feedback(ok, ok ? "" : `Es <b>${it.answer ? "verdadero" : "falso"}</b>`) + nextBtn());
      stage.querySelector(".g-next").onclick = go;
    };
  });
}

// Completar el espacio
function playCompletar(items) {
  sequence(shuffle(items), (it, mark, go) => {
    const sentence = blank => `<p class="g-statement">${esc(it.before)}${blank}${esc(it.after)}</p>`;
    const check = val => {
      const ok = same(val, it.answer);
      mark(ok);
      stage.innerHTML = sentence(`<span class="g-blank ${ok ? "ok" : "bad"}">${esc(ok ? it.answer : val || "…")}</span>`) +
        feedback(ok, ok ? "" : `La respuesta es <b>${esc(it.answer)}</b>`) + nextBtn();
      stage.querySelector(".g-next").onclick = go;
    };
    if (it.options?.length) {
      stage.innerHTML = sentence(`<span class="g-blank">____</span>`) +
        `<div class="g-opts">${shuffle(it.options).map(o => `<button class="g-opt" data-o="${esc(o)}">${esc(o)}</button>`).join("")}</div>`;
      stage.querySelector(".g-opts").onclick = e => { const b = e.target.closest("[data-o]"); if (b) check(b.dataset.o); };
    } else {
      stage.innerHTML = sentence(`<span class="g-blank">____</span>`) +
        `<form class="g-type"><input autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Escribe la palabra" aria-label="Respuesta" required><button class="btn btn-primary">Comprobar</button></form>`;
      const f = stage.querySelector("form");
      f.onsubmit = e => { e.preventDefault(); check(f.querySelector("input").value); };
      f.querySelector("input").focus();
    }
  });
}

// Cuestionario (juego en vivo en modo práctica)
function playQuiz(items) {
  sequence(shuffle(items), (it, mark, go) => {
    stage.innerHTML = `<p class="g-statement">${esc(it.q)}</p>
      <div class="g-quiz">${it.options.map((o, k) => `<button class="g-qopt" data-k="${k}" style="--qc:${LIVE_COLORS[k]}"><span>${LIVE_SHAPES[k]}</span>${esc(o)}</button>`).join("")}</div>`;
    stage.querySelector(".g-quiz").onclick = e => {
      const b = e.target.closest("[data-k]"); if (!b) return;
      const ok = +b.dataset.k === it.correct;
      mark(ok);
      stage.querySelectorAll(".g-qopt").forEach(x => { x.disabled = true; x.classList.add(+x.dataset.k === it.correct ? "right" : "dim"); });
      stage.insertAdjacentHTML("beforeend", feedback(ok, ok ? "" : `Era <b>${esc(it.options[it.correct])}</b>`) + nextBtn());
      stage.querySelector(".g-next").onclick = go;
    };
  });
}

// Relacionar columnas
function playRelacionar(items) {
  const pairs = shuffle(items).map((p, k) => ({ ...p, k }));
  const right = scramble(pairs.map(p => p.k));
  let sel = null, mistakes = 0, matched = new Set();
  total = pairs.length; setProgress(0, 0);
  const draw = () => {
    setScore(`🔗 ${matched.size} de ${total}${mistakes ? ` · ✘ ${mistakes}` : ""}`);
    $("g-bar").style.width = `${(matched.size / total) * 100}%`;
    stage.innerHTML = `<p class="g-ask">Toca una palabra de la izquierda y luego su pareja de la derecha.</p>
      <div class="g-match">
        <div>${pairs.map(p => `<button class="g-mitem ${matched.has(p.k) ? "done" : ""} ${sel === p.k ? "sel" : ""}" data-l="${p.k}" ${matched.has(p.k) ? "disabled" : ""}>${esc(p.a)}</button>`).join("")}</div>
        <div>${right.map(k => `<button class="g-mitem ${matched.has(k) ? "done" : ""}" data-r="${k}" ${matched.has(k) ? "disabled" : ""}>${esc(pairs.find(p => p.k === k).b)}</button>`).join("")}</div>
      </div>`;
  };
  stage.onclick = e => {
    const l = e.target.closest("[data-l]"), r = e.target.closest("[data-r]");
    if (l) { sel = +l.dataset.l; draw(); return; }
    if (r && sel !== null) {
      const k = +r.dataset.r;
      if (k === sel) { matched.add(k); sound(true); sel = null; draw(); }
      else { mistakes++; sound(false); r.classList.add("shake"); setTimeout(draw, 350); return; }
      if (matched.size === total) { stage.onclick = null; finish(Math.round((total / (total + mistakes)) * 100), `${total} pares con ${mistakes} ${mistakes === 1 ? "error" : "errores"}`); }
    }
  };
  draw();
}

// Memorama
function playMemorama(items) {
  const pairs = items.slice(0, 12);
  const cards = shuffle(pairs.flatMap((p, k) => [{ k, text: p.a, side: "a" }, { k, text: p.b, side: "b" }])).map((c, i) => ({ ...c, i }));
  let open = [], found = new Set(), moves = 0, lock = false;
  const t0 = Date.now();
  total = pairs.length; setProgress(0, 0);
  const draw = () => {
    setScore(`🃏 ${found.size} de ${total} · ${moves} ${moves === 1 ? "intento" : "intentos"}`);
    $("g-bar").style.width = `${(found.size / total) * 100}%`;
    stage.innerHTML = `<p class="g-ask">Encuentra los pares: cada palabra con su pareja.</p>
      <div class="g-mem" style="--cols:${cards.length <= 12 ? 4 : cards.length <= 16 ? 4 : 6}">${cards.map(c => {
        const up = found.has(c.k) || open.includes(c.i);
        return `<button class="g-card ${up ? "up" : ""} ${found.has(c.k) ? "found" : ""}" data-i="${c.i}" ${found.has(c.k) ? "disabled" : ""} aria-label="${up ? esc(c.text) : "Tarjeta"}">
          <span class="g-card-in"><span class="g-front">?</span><span class="g-back ${c.side}">${esc(c.text)}</span></span></button>`;
      }).join("")}</div>`;
  };
  stage.onclick = e => {
    const b = e.target.closest("[data-i]");
    if (!b || lock) return;
    const i = +b.dataset.i;
    if (open.includes(i)) return;
    open.push(i); draw();
    if (open.length < 2) return;
    moves++;
    const [x, y] = open.map(n => cards[n]);
    if (x.k === y.k) { found.add(x.k); open = []; sound(true); draw(); }
    else { lock = true; sound(false); setTimeout(() => { open = []; lock = false; draw(); }, 900); }
    if (found.size === total) {
      stage.onclick = null;
      const secs = Math.round((Date.now() - t0) / 1000);
      setTimeout(() => finish(Math.min(100, Math.round((total / moves) * 100)), `${total} pares en ${moves} intentos · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} min`), 500);
    }
  };
  draw();
}

function start() {
  stage.onclick = null;
  const items = m.game.items || [];
  ({ orden: playOrden, vf: playVF, completar: playCompletar, vivo: playQuiz, relacionar: playRelacionar, memorama: playMemorama })[m.game.template](items);
}
start();
