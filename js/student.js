import { db, requireRole, logout, applySiteName, esc, embedUrl } from "./firebase.js";
import { collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const { profile } = await requireRole("student");
applySiteName();
document.getElementById("logout").onclick = logout;

const first = (profile.displayName || profile.username).split(" ")[0];
document.getElementById("who").textContent = profile.username;
document.getElementById("hello").textContent = `Hi, ${first}! 👋`;

const groupEl = document.getElementById("group-name");
const list = document.getElementById("materials");
const chipsEl = document.getElementById("unit-filter");
const searchEl = document.getElementById("search");

const TYPES = {
  pdf:   { icon: "📄", label: "Documento" },
  video: { icon: "🎬", label: "Video" },
  audio: { icon: "🎧", label: "Audio" },
  link:  { icon: "🔗", label: "Página web" }
};

let materials = [];
let unit = "Todas";
let term = "";

if (!profile.groupId) {
  list.innerHTML = `<p class="empty">Todavía no tienes grupo. Avísale a tu profesor.</p>`;
} else {
  getDoc(doc(db, "groups", profile.groupId))
    .then(s => { if (s.exists()) groupEl.textContent = `Grupo ${s.data().name}`; })
    .catch(() => {});
  try {
    const snap = await getDocs(query(collection(db, "materials"),
      where("groupIds", "array-contains", profile.groupId)));
    materials = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.unit.localeCompare(b.unit, "es", { numeric: true })
        || (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
    renderChips();
    render();
  } catch (e) {
    console.error(e);
    list.innerHTML = `<p class="empty">No se pudieron cargar los materiales.</p>`;
  }
}

function renderChips() {
  const units = ["Todas", ...new Set(materials.map(m => m.unit))];
  chipsEl.innerHTML = units.map(u =>
    `<button class="chip ${u === unit ? "active" : ""}" data-unit="${esc(u)}">${esc(u)}</button>`).join("");
}

function render() {
  const t = term.toLowerCase();
  const shown = materials.filter(m =>
    (unit === "Todas" || m.unit === unit) &&
    (!t || `${m.title} ${m.description ?? ""}`.toLowerCase().includes(t)));
  if (!shown.length) {
    list.innerHTML = `<p class="empty">${materials.length ? "Nada coincide con tu búsqueda." : "Aún no hay materiales para tu grupo."}</p>`;
    return;
  }
  list.innerHTML = shown.map(m => {
    const ty = TYPES[m.type] ?? TYPES.link;
    return `<article class="material type-${esc(m.type)}">
      <div class="material-top"><span>${ty.icon} ${ty.label}</span><span class="unit">${esc(m.unit)}</span></div>
      <div class="material-body">
        <h3>${esc(m.title)}</h3>
        <p>${esc(m.description)}</p>
        <button class="btn btn-primary btn-sm" data-id="${m.id}">Abrir</button>
      </div>
    </article>`;
  }).join("");
}

chipsEl.addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (!b) return;
  unit = b.dataset.unit;
  renderChips();
  render();
});
searchEl.addEventListener("input", () => { term = searchEl.value.trim(); render(); });

// Visor
const viewer = document.getElementById("viewer");
const frame = document.getElementById("viewer-frame");
list.addEventListener("click", e => {
  const b = e.target.closest("[data-id]");
  if (!b) return;
  const m = materials.find(x => x.id === b.dataset.id);
  const embed = embedUrl(m.url);
  if (!embed) { window.open(m.url, "_blank", "noopener"); return; }
  document.getElementById("viewer-title").textContent = m.title;
  document.getElementById("viewer-open").href = m.url;
  frame.src = embed;
  viewer.showModal();
});
document.getElementById("viewer-close").onclick = () => viewer.close();
viewer.addEventListener("close", () => { frame.src = "about:blank"; });
