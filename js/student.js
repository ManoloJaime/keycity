import { db, requireRole, logout, applySiteName, esc, embedUrl } from "./firebase.js?v=f03801f4";
import { collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";

const { profile } = await requireRole("student");
applySiteName();
document.getElementById("logout").onclick = logout;

const $ = id => document.getElementById(id);
const first = (profile.displayName || profile.username).split(" ")[0];
$("who").textContent = profile.username;
$("hello").textContent = `Hi, ${first}! 👋`;

const TYPES = {
  material: { icon: "📄", label: "Material", action: "Abrir" },
  pdf:      { icon: "📄", label: "Documento", action: "Abrir" },
  video:    { icon: "🎬", label: "Video", action: "Ver" },
  audio:    { icon: "🎧", label: "Audio", action: "Escuchar" },
  game:     { icon: "🎮", label: "Juego", action: "Jugar" },
  practice: { icon: "🎯", label: "Práctica", action: "Practicar" },
  link:     { icon: "🔗", label: "Página web", action: "Abrir" },
  kcgame:   { icon: "🎲", label: "Juego", action: "Jugar" }
};

let units = [], items = [], extras = [];
let unitFilter = "all", term = "";

// ---------- Cargar ----------
if (!profile.groupId) {
  $("book").innerHTML = `<p class="empty">Todavía no tienes grupo. Avísale a tu profe.</p>`;
} else {
  try {
    const gs = await getDoc(doc(db, "groups", profile.groupId));
    const group = gs.exists() ? gs.data() : {};
    $("group-name").textContent = group.name ? `Grupo ${group.name}` : "";

    const jobs = [getDocs(query(collection(db, "materials"), where("groupIds", "array-contains", profile.groupId)))];
    if (group.bookId) {
      jobs.push(
        getDoc(doc(db, "books", group.bookId)),
        getDocs(collection(db, "books", group.bookId, "units")),
        getDocs(query(collection(db, "books", group.bookId, "items"), where("publishedTo", "array-contains", profile.groupId)))
      );
    }
    const [ms, bs, us, is] = await Promise.all(jobs);
    extras = ms.docs.map(d => ({ id: d.id, ...d.data() }));
    if (bs?.exists()) {
      const b = bs.data();
      $("book-banner").innerHTML = `<div class="book-banner"><span class="book-mini" style="--bc:${esc(b.color || "#16794a")}"></span>
        <div><p class="muted small" style="margin:0">Tu libro</p><h2>${esc(b.title)}</h2>${b.level ? `<p class="muted small" style="margin:0" data-notranslate>${esc(b.level)}</p>` : ""}</div></div>`;
      units = us.docs.map(d => ({ id: d.id, topics: [], ...d.data() })).sort((a, b) => a.order - b.order);
      items = is.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.order - b.order);
    }
    render();
  } catch (e) {
    console.error(e);
    $("book").innerHTML = `<p class="empty">No se pudo cargar tu biblioteca.</p>`;
  }
}

// ---------- Pintar ----------
function matches(it) { return !term || `${it.title} ${it.description ?? ""}`.toLowerCase().includes(term); }

function card(it, kind) {
  const t = TYPES[it.type] ?? TYPES.link;
  return `<article class="material type-${esc(it.type)}">
    <div class="material-top"><span>${t.icon} ${t.label}</span></div>
    <div class="material-body">
      <h3>${esc(it.title)}</h3>
      <p>${esc(it.description)}</p>
      <button class="btn btn-primary btn-sm" data-open="${kind}:${it.id}">${t.action}</button>
    </div>
  </article>`;
}

function render() {
  const visibleUnits = units.filter(u => items.some(i => i.unitId === u.id));
  $("unit-filter").innerHTML = visibleUnits.length > 1
    ? [`<button class="chip ${unitFilter === "all" ? "active" : ""}" data-unit="all">Todas</button>`,
       ...visibleUnits.map(u => `<button class="chip ${unitFilter === u.id ? "active" : ""}" data-unit="${u.id}">${esc(u.title)}</button>`)].join("")
    : "";

  const html = visibleUnits.filter(u => unitFilter === "all" || unitFilter === u.id).map(u => {
    const topics = [...u.topics, { id: null, title: "Otros" }].map(t => {
      const list = items.filter(i => i.unitId === u.id && (t.id ? i.topicId === t.id : !u.topics.some(x => x.id === i.topicId)) && matches(i));
      return list.length ? `<div class="s-topic"><h3>${esc(t.title)}</h3><div class="grid">${list.map(i => card(i, "b")).join("")}</div></div>` : "";
    }).join("");
    return topics ? `<section class="s-unit"><h2>📘 ${esc(u.title)}</h2>${topics}</section>` : "";
  }).join("");

  const ex = extras.filter(matches);
  $("extras").hidden = !ex.length || unitFilter !== "all";
  $("materials").innerHTML = ex.map(m => card(m, "x")).join("");

  $("book").innerHTML = html || (ex.length ? "" : `<p class="empty">${items.length || extras.length ? "Nada coincide con tu búsqueda." : "Tu profe todavía no ha publicado contenidos. ¡Pronto! 📚"}</p>`);
}

$("unit-filter").addEventListener("click", e => { if (e.target.dataset.unit) { unitFilter = e.target.dataset.unit; render(); } });
$("search").addEventListener("input", () => { term = $("search").value.trim().toLowerCase(); render(); });

// ---------- Abrir ----------
const viewer = $("viewer"), frame = $("viewer-frame");
const GAME_EMBED = /\/embed|view\.genial\.ly|learningapps\.org|h5p\.com|liveworksheets\.com/i;

document.querySelector("main").addEventListener("click", e => {
  const b = e.target.closest("[data-open]");
  if (!b) return;
  const [kind, id] = b.dataset.open.split(":");
  const it = (kind === "b" ? items : extras).find(x => x.id === id);
  if (it.type === "practice") { location.href = `examen.html?id=${encodeURIComponent(it.examId)}`; return; }
  if (it.file) { openFile(it); return; }
  if (it.type === "kcgame") { location.href = `juego.html?id=${encodeURIComponent(it.id)}`; return; }
  const src = it.type === "game" ? (GAME_EMBED.test(it.url) ? it.url : null) : embedUrl(it.url);
  if (!src) { window.open(it.url, "_blank", "noopener"); return; }
  $("viewer-title").textContent = it.title;
  $("viewer-open").href = it.url; $("viewer-open").removeAttribute("download");
  frame.src = src;
  viewer.showModal();
});
// Archivo subido a Materiales (se guarda aparte, en materialFiles)
async function openFile(it) {
  $("viewer-title").textContent = it.title;
  try {
    const f = await getDoc(doc(db, "materialFiles", it.id));
    const data = f.data()?.data;
    if (!data) throw new Error("no encontrado");
    const url = URL.createObjectURL(await (await fetch(data)).blob());
    if (/^(image|audio|video)\/|pdf/.test(it.file.type)) {
      $("viewer-open").href = url; $("viewer-open").download = it.file.name;
      frame.src = url; viewer.showModal();
    } else Object.assign(document.createElement("a"), { href: url, download: it.file.name }).click();
  } catch (e) { console.error(e); alert("No se pudo abrir el archivo. Avísale a tu profe."); }
}
$("viewer-close").onclick = () => viewer.close();
viewer.addEventListener("close", () => { frame.src = "about:blank"; });
