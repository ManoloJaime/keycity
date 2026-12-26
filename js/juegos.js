// Plantillas de juegos de Key City. Un juego se guarda como material (category "juegos", type "kcgame")
// con game = { template, items, time? }. El maestro escribe el contenido como texto, una línea por elemento.

export const TEMPLATES = {
  orden: {
    icon: "🔀", label: "Acomodar las palabras",
    desc: "Los alumnos ordenan las palabras revueltas para formar la oración.",
    help: "Escribe una oración por línea.",
    example: "I am going to the park.\nShe doesn't like pizza.\nWe played soccer yesterday.",
    min: 2, max: 30
  },
  vf: {
    icon: "✅", label: "Verdadero o falso",
    desc: "Los alumnos deciden si cada afirmación es verdadera o falsa.",
    help: "Una afirmación por línea; al final escribe | V (verdadero) o | F (falso).",
    example: "The sun is a star. | V\nCats can fly. | F\nLondon is in England. | V",
    min: 2, max: 40
  },
  relacionar: {
    icon: "🔗", label: "Relacionar columnas",
    desc: "Los alumnos unen cada palabra de la izquierda con su pareja de la derecha.",
    help: "Un par por línea, separado con =  (máximo 10 pares).",
    example: "dog = perro\ncat = gato\nbird = pájaro\nfish = pez",
    min: 2, max: 10
  },
  completar: {
    icon: "✍️", label: "Completar el espacio",
    desc: "Los alumnos escriben o eligen la palabra que falta.",
    help: "Pon la respuesta entre corchetes. Si quieres opciones para elegir, sepáralas con / (la primera es la correcta).",
    example: "I [go] to school every day.\nShe [is/are/am] my best friend.\nThey [played/play/playing] soccer yesterday.",
    min: 2, max: 30
  },
  memorama: {
    icon: "🃏", label: "Memorama",
    desc: "Los alumnos voltean tarjetas y encuentran los pares.",
    help: "Un par por línea, separado con =  (de 3 a 12 pares).",
    example: "red = rojo\nblue = azul\ngreen = verde\nyellow = amarillo\nblack = negro\nwhite = blanco",
    min: 3, max: 12
  },
  vivo: {
    icon: "🏆", label: "Juego en vivo (tipo Kahoot)",
    desc: "Lo lanzas a una clase y compiten en tiempo real desde sus cuentas. También sirve para practicar solos.",
    help: "Una pregunta por línea: la pregunta y de 2 a 4 respuestas separadas con |. Marca la correcta con *.",
    example: "What color is the sky? | *blue | red | green | yellow\nHow do you say \"gato\"? | dog | *cat | cow\nShe ___ a teacher. | *is | are | am",
    min: 1, max: 40, live: true
  }
};
export const templateOf = id => TEMPLATES[id] || null;

// Texto → elementos. Devuelve { items, bad: [números de línea que no se entendieron] }
export function parseItems(template, text) {
  const items = [], bad = [];
  String(text || "").split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const it = parseLine(template, line);
    if (it) items.push(it); else bad.push(i + 1);
  });
  return { items, bad };
}
function parseLine(t, line) {
  if (t === "orden") return line.split(/\s+/).length >= 2 ? { text: line } : null;
  if (t === "vf") {
    const m = line.match(/^(.*\S)\s*\|\s*(v|f|verdadero|falso|true|false|t)\s*$/i);
    return m ? { text: m[1].trim(), answer: /^(v|verdadero|true|t)$/i.test(m[2]) } : null;
  }
  if (t === "relacionar" || t === "memorama") {
    const m = line.match(/^(.+?)\s*=\s*(.+)$/);
    return m ? { a: m[1].trim(), b: m[2].trim() } : null;
  }
  if (t === "completar") {
    const m = line.match(/^(.*?)\[([^\]]+)\](.*)$/);
    if (!m) return null;
    const opts = m[2].split("/").map(s => s.trim()).filter(Boolean);
    if (!opts.length) return null;
    return { before: m[1], after: m[3], answer: opts[0], options: opts.length > 1 ? opts : [] };
  }
  if (t === "vivo") {
    const parts = line.split("|").map(s => s.trim()).filter(Boolean);
    if (parts.length < 3 || parts.length > 5) return null;
    const opts = parts.slice(1);
    const correct = opts.findIndex(o => o.startsWith("*"));
    if (correct < 0 || opts.filter(o => o.startsWith("*")).length > 1) return null;
    return { q: parts[0], options: opts.map(o => o.replace(/^\*\s*/, "")), correct };
  }
  return null;
}
// Elementos → texto (para editar)
export function itemsToText(template, items = []) {
  return items.map(it => {
    if (template === "orden") return it.text;
    if (template === "vf") return `${it.text} | ${it.answer ? "V" : "F"}`;
    if (template === "relacionar" || template === "memorama") return `${it.a} = ${it.b}`;
    if (template === "completar") return `${it.before}[${(it.options?.length ? it.options : [it.answer]).join("/")}]${it.after}`;
    if (template === "vivo") return [it.q, ...it.options.map((o, i) => (i === it.correct ? "*" : "") + o)].join(" | ");
    return "";
  }).join("\n");
}
// ¿Se puede guardar? → "" o el problema
export function checkItems(template, items, bad) {
  const t = TEMPLATES[template];
  if (bad.length) return `No entendí ${bad.length === 1 ? "la línea" : "las líneas"} ${bad.slice(0, 6).join(", ")}${bad.length > 6 ? "…" : ""}. ${t.help}`;
  if (items.length < t.min) return `Escribe al menos ${t.min} ${t.min === 1 ? "elemento" : "elementos"}.`;
  if (items.length > t.max) return `Son ${items.length}; el máximo para esta plantilla es ${t.max}.`;
  return "";
}

// ---------- Utilidades para jugar ----------
export function shuffle(a) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}
// Revuelve sin dejarlo igual (si se puede)
export function scramble(a) {
  if (a.length < 2 || new Set(a).size < 2) return [...a];
  let r;
  do r = shuffle(a); while (r.every((x, i) => x === a[i]));
  return r;
}
// Comparación tolerante: sin mayúsculas, acentos ni espacios dobles
export const same = (x, y) => norm(x) === norm(y);
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

// Colores y figuras del juego en vivo (como Kahoot)
export const LIVE_COLORS = ["#e21b3c", "#1368ce", "#d89e00", "#26890c"];
export const LIVE_SHAPES = ["▲", "◆", "●", "■"];
// Puntos por respuesta correcta: 500 por acertar + hasta 500 por rapidez
export const livePoints = (ms, limitS) => Math.round(500 + 500 * Math.max(0, 1 - ms / (limitS * 1000)));
// Monedas para el podio
export const PODIUM_COINS = [30, 20, 10];
