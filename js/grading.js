// Lógica compartida de exámenes: calificación, textos de respuestas y orden aleatorio con semilla

export const COINS_PER_EXAM = 20; // monedas por un examen perfecto (se reparten proporcionalmente)

export const TYPE_LABEL = { mc: "Opción múltiple", fill: "Completar", match: "Relacionar" };

// Normaliza respuestas escritas: minúsculas, apóstrofos rectos, espacios y puntuación final
export const norm = s => String(s ?? "")
  .toLowerCase()
  .replace(/[’‘`´]/g, "'")
  .replace(/\s+/g, " ")
  .trim()
  .replace(/[.!?,;:]+$/, "")
  .trim();

// Devuelve de 0 a 1 por pregunta
export function gradeQuestion(q, key, ans) {
  if (!key) return 0;
  if (q.type === "mc") return ans === key.correct ? 1 : 0;
  if (q.type === "fill") return norm(ans) !== "" && key.correct.some(c => norm(c) === norm(ans)) ? 1 : 0;
  if (q.type === "match") {
    if (!Array.isArray(ans)) return 0;
    const ok = key.correct.filter((c, i) => ans[i] === c).length;
    return Math.round((ok / key.correct.length) * 100) / 100;
  }
  return 0;
}

// overrides: { qid: 0 | 1 } ajustes manuales del profesor
export function gradeAttempt(questions, keys = {}, answers = {}, overrides = {}) {
  const detail = {};
  let points = 0;
  for (const q of questions) {
    const v = q.id in overrides ? overrides[q.id] : gradeQuestion(q, keys[q.id], answers[q.id]);
    detail[q.id] = v;
    points += v;
  }
  return { points: Math.round(points * 100) / 100, total: questions.length, detail };
}

export function isAnswered(q, a) {
  if (q.type === "mc") return Number.isInteger(a);
  if (q.type === "fill") return norm(a) !== "";
  if (q.type === "match") return Array.isArray(a) && a.length === q.lefts.length && a.every(x => Number.isInteger(x));
  return false;
}

export function answerText(q, a) {
  if (q.type === "mc") return Number.isInteger(a) ? q.options[a] : "—";
  if (q.type === "fill") return norm(a) ? a : "—";
  if (q.type === "match")
    return q.lefts.map((l, i) => `${l} → ${Array.isArray(a) && Number.isInteger(a[i]) ? q.rights[a[i]] : "—"}`).join(" · ");
  return "—";
}

export function correctText(q, key) {
  if (!key) return "";
  if (q.type === "mc") return q.options[key.correct];
  if (q.type === "fill") return key.correct.join(" / ");
  if (q.type === "match") return q.lefts.map((l, i) => `${l} → ${q.rights[key.correct[i]]}`).join(" · ");
  return "";
}

// Mezcla con semilla: el mismo alumno ve siempre el mismo orden aunque recargue
function seedFrom(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function seededShuffle(arr, seed) {
  const rand = mulberry32(seedFrom(String(seed)));
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const newId = () => Math.random().toString(36).slice(2, 10);
