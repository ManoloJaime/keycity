// Personaje de Key City y catálogo de La Tienda (compartido por La Plaza y La Tienda)

export const PALETTE = ["#e4572e", "#f3a712", "#29bf12", "#1fa2ff", "#7b2cbf", "#ff5d8f", "#00a6a6", "#8d6346", "#4361ee", "#2b2d42"];
export const defaultColor = uid => PALETTE[[...uid].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];

export const SLOTS = { hat: "🎩 Cabeza", face: "🕶️ Cara", hand: "✋ Mano", back: "🎒 Espalda" };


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
    under: true, // va debajo de los ojos
    svg: `<path d="M11 38 C18 32 26 34 31 38 C36 34 44 32 51 38 C50 47 40 49 31 45 C22 49 12 47 11 38 Z" fill="#7b2cbf"/>` },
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
    svg: `<rect x="2" y="38" width="13" height="24" rx="5" fill="#29bf12"/><rect x="4" y="48" width="9" height="7" rx="2" fill="#1f9a0d"/>`,
    backSvg: `<rect x="17" y="36" width="26" height="28" rx="7" fill="#29bf12"/><rect x="21" y="48" width="18" height="10" rx="3" fill="#1f9a0d"/><path d="M20 36 C20 30 40 30 40 36" stroke="#1f9a0d" stroke-width="3" fill="none"/>` },
  capa:        { name: "Capa de héroe", slot: "back", price: 70,
    svg: `<path d="M13 34 L3 73 L57 73 L47 34 Z" fill="#e4572e"/>`,
    backSvg: `<path d="M14 32 C22 36 38 36 46 32 L55 72 C40 76 20 76 5 72 Z" fill="#e4572e"/><path d="M14 32 C22 36 38 36 46 32" stroke="#c2401d" stroke-width="3" fill="none"/>` }
};

// Solo deja piezas que existen y en su lugar correcto
export function lookOf(o = {}) {
  const look = {};
  for (const s of Object.keys(SLOTS)) if (ITEMS[o[s]]?.slot === s) look[s] = o[s];
  return look;
}

// ================= Dibujo con 8 direcciones =================
// dir: 0 frente · 1 ¾ frente izq. · 2 izquierda · 3 ¾ espalda izq. · 4 espalda
//      5 ¾ espalda der. · 6 derecha · 7 ¾ frente der.   (5, 6 y 7 son espejo de 3, 2 y 1)
const BEAN = "M9 44 C9 18 51 18 51 44 L51 62 C51 72 9 72 9 62 Z";

// Cómo se desplaza y se comprime la cara al girar (se recorta con la silueta del cuerpo)
const FACE = [
  { t: "", px: 0 },                                              // frente
  { t: "translate(-9 0) translate(30 0) scale(.8 1) translate(-30 0)", px: -2 },   // ¾ frente
  { t: "translate(-20 0) translate(30 0) scale(.55 1) translate(-30 0)", px: -2.5 }, // perfil
  { t: "translate(-25 0) translate(30 0) scale(.55 1) translate(-30 0)", px: -2.5 }  // ¾ espalda (apenas se asoma)
];

const eyes = px => `<ellipse cx="23" cy="42" rx="5.5" ry="6.5" fill="#fff"/><ellipse cx="39" cy="42" rx="5.5" ry="6.5" fill="#fff"/>
  <circle cx="${23 + px}" cy="43" r="2.8" fill="#1e2030"/><circle cx="${39 + px}" cy="43" r="2.8" fill="#1e2030"/>`;
const MOUTH = `<path d="M25 54 Q31 59 37 54" stroke="#1e2030" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
const TEACHER_CAP = `<path d="M12 30 C14 14 46 14 48 30 Z" fill="#16794a"/><rect x="40" y="26" width="16" height="5" rx="2.5" fill="#16794a"/><circle cx="30" cy="20" r="3" fill="#ffc83d"/>`;

// Convierte un ángulo de pantalla (dx, dy) a una de las 8 direcciones
export function dirFrom(dx, dy) {
  if (!dx && !dy) return 0;
  const k = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8; // 0 este, 2 sur, 4 oeste, 6 norte
  return (k + 6) % 8;
}

export function avatarSvg(look = {}, teacher = false, dir = 0) {
  dir = ((Math.round(Number(dir)) || 0) % 8 + 8) % 8;
  const base = dir <= 4 ? dir : 8 - dir;     // vista dibujada
  const mirror = dir > 4;                     // 5, 6 y 7 se dibujan en espejo
  const backish = base >= 3;                  // vistas de espalda
  const item = s => ITEMS[look[s]];
  const hand = item("hand")?.svg ?? "";
  const backItem = item("back");
  const faceItem = item("face");
  let hat = item("hat")?.svg ?? (teacher ? TEACHER_CAP : "");
  if (hat && base >= 1 && base <= 3) hat = `<g transform="translate(60 0) scale(-1 1)">${hat}</g>`; // la visera apunta hacia donde mira

  const face = base <= 3 ? `<g clip-path="url(#kc-bean)"><g transform="${FACE[base].t}">
      ${faceItem?.under ? faceItem.svg : ""}${eyes(FACE[base].px)}${MOUTH}${faceItem && !faceItem.under ? faceItem.svg : ""}
    </g></g>` : "";

  return `<svg class="body" viewBox="0 0 60 80" aria-hidden="true">
    <defs><clipPath id="kc-bean"><path d="${BEAN}"/></clipPath></defs>
    <g${mirror ? ' transform="translate(60 0) scale(-1 1)"' : ""}>
    <ellipse cx="30" cy="77" rx="17" ry="3.5" fill="rgba(0,0,0,.22)"/>
    ${backish ? hand : ""}
    ${!backish && backItem ? backItem.svg : ""}
    <rect x="17" y="66" width="9" height="10" rx="4" fill="#23263a"/><rect x="34" y="66" width="9" height="10" rx="4" fill="#23263a"/>
    <path d="${BEAN}" fill="var(--c)"/>
    <path d="${backish ? "M46 40 C45 28 36 23 29 23" : "M14 40 C15 28 24 23 31 23"}" stroke="rgba(255,255,255,.35)" stroke-width="4" fill="none" stroke-linecap="round"/>
    ${backish && backItem ? (backItem.backSvg ?? backItem.svg) : ""}
    ${face}
    ${hat}
    ${!backish ? hand : ""}
    </g>
  </svg>`;
}

// ================= Personaje 3D (renders de Blender) =================
// El personaje 3D es el modelo base. ?sprites=0 vuelve al dibujo anterior en este navegador; ?sprites=1 regresa al 3D.
function spritesOn() {
  try {
    const q = new URLSearchParams(location.search).get("sprites");
    if (q === "0") localStorage.setItem("kc-sprites", "0");
    else if (q !== null) localStorage.removeItem("kc-sprites");
    return localStorage.getItem("kc-sprites") !== "0";
  } catch (e) {
    return typeof location === "undefined" || new URLSearchParams(location.search).get("sprites") !== "0";
  }
}
export const SPRITES = {
  enabled: spritesOn(),
  base: "img/avatar/",
  v: "4",                                  // súbelo si reemplazas imágenes
  frame: { w: 640, h: 640, feet: 611 },    // tamaño del render y altura (px) donde quedan los pies
  zoom: 13 / 12,                           // los renders finales usan Ortho Scale 13: se agrandan para verse igual que antes
  items: new Set(["gorra_roja"]),          // accesorios que ya tienen sus 8 renders (parado)
  sit: new Set(["gorra_roja"]),            // accesorios con render sentado: <capa>_<dir>_sentado.webp
  walk: { frames: 10, items: new Set(["gorra_roja"]) } // tiras <capa>_<dir>_caminar.webp (10 cuadros en fila)
};

const spriteUrl = (name, dir, pose = "") => `${SPRITES.base}${name}_${dir}${pose ? "_" + pose : ""}.webp?v=${SPRITES.v}`;
const walkUrl = (name, dir) => `${SPRITES.base}${name}_${dir}_caminar.webp?v=${SPRITES.v}`;

// ---------- Cambios sin parpadeo ----------
// El navegador necesita descargar y decodificar cada imagen antes de dibujarla. Si se reemplaza el
// personaje antes de eso, queda un hueco de uno o varios cuadros (el parpadeo). Por eso:
//  · preloadSprites() descarga y decodifica una lista de imágenes (una sola vez por imagen), y
//  · swapAvatar() deja la pose anterior en pantalla hasta que la nueva está lista.
const decoded = new Map(); // url → { img, ready }
export function preloadSprites(urls) {
  return Promise.all(urls.map(url => {
    let e = decoded.get(url);
    if (!e) {
      const img = new Image();
      img.src = url;
      e = { img, ready: img.decode().catch(() => {}) }; // guardar img mantiene la imagen decodificada
      decoded.set(url, e);
    }
    return e.ready;
  }));
}
const urlsIn = html => [...html.matchAll(/img\/avatar\/[^'"\s)]+/g)].map(m => m[0]);

// Pone html en el contenedor cuando sus imágenes ya están listas. Si llega otro cambio mientras tanto, gana el último.
export function swapAvatar(box, html) {
  const token = (box._swap = (box._swap || 0) + 1);
  const put = () => { if (box._swap === token) box.innerHTML = html; };
  if (!SPRITES.enabled) return put();
  preloadSprites(urlsIn(html)).then(put); // también la primera vez: el personaje aparece ya completo
}

// Precarga en segundo plano las 8 direcciones de un personaje (parado, sentado y caminando)
const warmed = new Set();
export function warmAvatar(look = {}, teacher = false) {
  if (!SPRITES.enabled) return;
  const key = JSON.stringify(look) + (teacher ? "T" : "");
  if (warmed.has(key)) return;
  warmed.add(key);
  const urls = [];
  for (let d = 0; d < 8; d++) urls.push(...urlsIn(avatarHtml(look, teacher, d, true)), ...urlsIn(avatarHtml(look, teacher, d, false, true)));
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 300));
  idle(() => preloadSprites([...new Set(urls)]));
}

// Capas: color del alumno (máscara del cuerpo) × sombreado del cuerpo, detalles y accesorios.
// Cada render ya viene recortado por lo que tiene delante, así que el orden es fijo.
// walk = true agrega las tiras de caminar; se ven solo mientras el avatar tiene la clase .walking (La Plaza).
// sit = true usa los renders de la pose sentado.
export function avatarHtml(look = {}, teacher = false, dir = 0, walk = false, sit = false) {
  if (!SPRITES.enabled) return avatarSvg(look, teacher, dir);
  dir = ((Math.round(Number(dir)) || 0) % 8 + 8) % 8;
  const ids = ["back", "hat", "face", "hand"].map(s => look[s]);
  if (teacher && !look.hat) ids.push("gorra_profe"); // gorra distintiva del profe (si ya tiene renders)
  const accIds = ids.filter(id => id && SPRITES.items.has(id));
  const pose = sit ? "sentado" : "";
  // Un accesorio sin render sentado usa el de parado
  const acc = accIds.map(id => `<img class="sp-layer" src="${spriteUrl(id, dir, sit && SPRITES.sit.has(id) ? pose : "")}" alt="">`).join("");
  const mask = `url('${spriteUrl("cuerpo", dir, pose)}')`;
  const f = SPRITES.frame, z = SPRITES.zoom;
  let anim = "";
  if (walk) {
    const strip = name => `background-image:url('${walkUrl(name, dir)}')`;
    const wmask = `url('${walkUrl("cuerpo", dir)}')`;
    // Un accesorio sin tira de caminar se queda con su imagen fija para no desaparecer
    const wacc = accIds.map(id => SPRITES.walk.items.has(id)
      ? `<div class="sp-strip" style="${strip(id)}"></div>`
      : `<img class="sp-layer" src="${spriteUrl(id, dir)}" alt="">`).join("");
    anim = `<div class="sp-anim">
      <div class="sp-color sp-strip" style="-webkit-mask-image:${wmask};mask-image:${wmask}"></div>
      <div class="sp-strip sp-shade" style="${strip("cuerpo")}"></div>
      <div class="sp-strip" style="${strip("detalles")}"></div>
      ${wacc}
    </div>`;
  }
  const pct = n => (n * 100).toFixed(2) + "%";
  return `<div class="sprite" style="aspect-ratio:${f.w}/${f.h};width:${pct(z)};margin-left:-${pct((z - 1) / 2)};margin-bottom:-${pct(((f.h - f.feet) / f.w) * z)}">
    <div class="sp-still">
      <div class="sp-color" style="-webkit-mask-image:${mask};mask-image:${mask}"></div>
      <img class="sp-layer sp-shade" src="${spriteUrl("cuerpo", dir, pose)}" alt="">
      <img class="sp-layer" src="${spriteUrl("detalles", dir, pose)}" alt="">
      ${acc}
    </div>${anim}
  </div>`;
}
