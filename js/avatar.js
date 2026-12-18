// Personaje de Key City y catálogo de La Tienda (compartido por La Plaza y La Tienda)

export const PALETTE = ["#e4572e", "#f3a712", "#29bf12", "#1fa2ff", "#7b2cbf", "#ff5d8f", "#00a6a6", "#8d6346", "#4361ee", "#2b2d42"];
export const defaultColor = uid => PALETTE[[...uid].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];

export const SLOTS = { hat: "🎩 Cabeza", face: "🕶️ Cara", hand: "✋ Mano", back: "🎒 Espalda" };

const EYES = `<ellipse cx="23" cy="42" rx="5.5" ry="6.5" fill="#fff"/><ellipse cx="39" cy="42" rx="5.5" ry="6.5" fill="#fff"/>
  <circle cx="25" cy="43" r="2.8" fill="#1e2030"/><circle cx="41" cy="43" r="2.8" fill="#1e2030"/>`;

// Si cambias un precio aquí, abre La Tienda con tu cuenta de profe para que se actualice en Firebase
export const ITEMS = {
  // Cabeza
  gorra_roja:  { name: "Gorra roja", slot: "hat", price: 30,
    svg: `<path d="M13 30 C15 15 45 15 47 30 Z" fill="#e4572e"/><rect x="40" y="26" width="17" height="5" rx="2.5" fill="#c2401d"/>` },
  gorra_reves: { name: "Gorra al revés", slot: "hat", price: 35,
    svg: `<path d="M13 30 C15 15 45 15 47 30 Z" fill="#1fa2ff"/><rect x="3" y="26" width="17" height="5" rx="2.5" fill="#1a6fb0"/>` },
  gorro:       { name: "Gorro de invierno", slot: "hat", price: 40,
    svg: `<path d="M13 31 C13 12 47 12 47 31 Z" fill="#7b2cbf"/><rect x="11" y="27" width="38" height="7" rx="3.5" fill="#fff"/><circle cx="30" cy="12" r="5" fill="#fff"/>` },
  chef:        { name: "Gorro de chef", slot: "hat", price: 45,
    svg: `<rect x="18" y="19" width="24" height="11" rx="1" fill="#fff" stroke="#d5d8de"/><circle cx="21" cy="14" r="8" fill="#fff" stroke="#d5d8de"/><circle cx="39" cy="14" r="8" fill="#fff" stroke="#d5d8de"/><circle cx="30" cy="10" r="9" fill="#fff" stroke="#d5d8de"/>` },
  audifonos:   { name: "Audífonos", slot: "hat", price: 50,
    svg: `<path d="M10 40 C10 13 50 13 50 40" stroke="#23263a" stroke-width="4" fill="none"/><rect x="5" y="33" width="9" height="15" rx="4" fill="#ff5d8f"/><rect x="46" y="33" width="9" height="15" rx="4" fill="#ff5d8f"/>` },
  vaquero:     { name: "Sombrero vaquero", slot: "hat", price: 60,
    svg: `<ellipse cx="30" cy="27" rx="27" ry="5" fill="#8d6346"/><path d="M17 27 C17 9 43 9 43 27 Z" fill="#a0744f"/><rect x="17" y="21" width="26" height="4" fill="#5c3d26"/>` },
  corona:      { name: "Corona", slot: "hat", price: 150,
    svg: `<path d="M15 30 L17 13 L24 21 L30 9 L36 21 L43 13 L45 30 Z" fill="#ffc83d" stroke="#d49a00" stroke-width="1.5" stroke-linejoin="round"/><circle cx="30" cy="24" r="2.5" fill="#e4572e"/>` },
  // Cara
  bigote:      { name: "Bigote", slot: "face", price: 20,
    svg: `<path d="M22 52 C25 48 29 49 31 51.5 C33 49 37 48 40 52 C37 55 33 54.5 31 53 C29 54.5 25 55 22 52 Z" fill="#5c3d26"/>` },
  lentes:      { name: "Lentes redondos", slot: "face", price: 25,
    svg: `<circle cx="23" cy="42" r="8" fill="none" stroke="#1e2030" stroke-width="2.2"/><circle cx="39" cy="42" r="8" fill="none" stroke="#1e2030" stroke-width="2.2"/><path d="M31 42h0.5" stroke="#1e2030" stroke-width="2.2"/>` },
  lentes_sol:  { name: "Lentes de sol", slot: "face", price: 40,
    svg: `<rect x="14" y="37" width="15" height="10" rx="4" fill="#1e2030"/><rect x="32" y="37" width="15" height="10" rx="4" fill="#1e2030"/><rect x="28" y="40" width="5" height="2.5" fill="#1e2030"/><path d="M17 40l4-2" stroke="#fff" stroke-width="1.5" opacity=".6"/>` },
  antifaz:     { name: "Antifaz", slot: "face", price: 55,
    svg: `<path d="M11 38 C18 32 26 34 31 38 C36 34 44 32 51 38 C50 47 40 49 31 45 C22 49 12 47 11 38 Z" fill="#7b2cbf"/>${EYES}` },
  // Mano
  libro:       { name: "Libro", slot: "hand", price: 15,
    svg: `<rect x="46" y="50" width="12" height="15" rx="1.5" fill="#1fa2ff"/><rect x="48" y="53" width="8" height="2" fill="#fff"/><rect x="48" y="57" width="6" height="2" fill="#fff"/>` },
  globo:       { name: "Globo", slot: "hand", price: 30,
    svg: `<path d="M52 62 Q57 40 55 24" stroke="#666" stroke-width="1" fill="none"/><ellipse cx="55" cy="14" rx="8" ry="10" fill="#ff5d8f"/><path d="M52 9 q2-3 4-2" stroke="#fff" stroke-width="1.5" fill="none" opacity=".7"/>` },
  guitarra:    { name: "Guitarra", slot: "hand", price: 80,
    svg: `<g transform="rotate(-30 50 58)"><rect x="48" y="28" width="4" height="26" fill="#5c3d26"/><circle cx="50" cy="57" r="8" fill="#e4572e"/><circle cx="50" cy="64" r="9" fill="#e4572e"/><circle cx="50" cy="59" r="2.5" fill="#23263a"/></g>` },
  trofeo:      { name: "Trofeo", slot: "hand", price: 120,
    svg: `<path d="M46 48 h14 v4 a7 7 0 0 1 -14 0 z" fill="#ffc83d"/><rect x="51.5" y="58" width="3" height="4" fill="#d49a00"/><rect x="48" y="62" width="10" height="3" rx="1" fill="#d49a00"/>` },
  // Espalda (se dibuja detrás del cuerpo)
  mochila:     { name: "Mochila", slot: "back", price: 35,
    svg: `<rect x="2" y="38" width="13" height="24" rx="5" fill="#29bf12"/><rect x="4" y="48" width="9" height="7" rx="2" fill="#1f9a0d"/>` },
  capa:        { name: "Capa de héroe", slot: "back", price: 70,
    svg: `<path d="M13 34 L3 73 L57 73 L47 34 Z" fill="#e4572e"/>` }
};

// Solo deja piezas que existen y en su lugar correcto
export function lookOf(o = {}) {
  const look = {};
  for (const s of Object.keys(SLOTS)) if (ITEMS[o[s]]?.slot === s) look[s] = o[s];
  return look;
}

export function avatarSvg(look = {}, teacher = false) {
  const it = s => ITEMS[look[s]]?.svg ?? "";
  const cap = teacher && !look.hat
    ? `<path d="M12 30 C14 14 46 14 48 30 Z" fill="#16794a"/><rect x="40" y="26" width="16" height="5" rx="2.5" fill="#16794a"/><circle cx="30" cy="20" r="3" fill="#ffc83d"/>` : "";
  return `<svg class="body" viewBox="0 0 60 80" aria-hidden="true">
    <ellipse cx="30" cy="77" rx="17" ry="3.5" fill="rgba(0,0,0,.22)"/>
    ${it("back")}
    <rect x="17" y="66" width="9" height="10" rx="4" fill="#23263a"/><rect x="34" y="66" width="9" height="10" rx="4" fill="#23263a"/>
    <path d="M9 44 C9 18 51 18 51 44 L51 62 C51 72 9 72 9 62 Z" fill="var(--c)"/>
    <path d="M14 40 C15 28 24 23 31 23" stroke="rgba(255,255,255,.35)" stroke-width="4" fill="none" stroke-linecap="round"/>
    ${EYES}
    <path d="M25 54 Q31 59 37 54" stroke="#1e2030" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    ${it("face")}${it("hat")}${cap}${it("hand")}
  </svg>`;
}
