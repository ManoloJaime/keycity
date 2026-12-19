// Detecta cuando la página deja de estar en primer plano:
//  · otra pestaña, ventana minimizada, otra aplicación en el celular o pantalla bloqueada (página oculta)
//  · clic en otra ventana aunque la página siga a la vista (pierde el foco)
// No se puede saber a dónde se fue el alumno, solo que salió y cuánto tiempo.
//
// onLeave()   → salió (si la página se ocultó, al instante; si solo perdió el foco, tras minMs)
// onReturn(ms) → volvió, con el tiempo que estuvo fuera
// Las pérdidas de foco más cortas que minMs (una notificación, un aviso del sistema) se ignoran.
export function watchFocus({ onLeave, onReturn, minMs = 2000 } = {}) {
  let since = null, counted = false, timer = null, stopped = false;

  const isAway = () => document.visibilityState === "hidden" || !document.hasFocus();

  const check = () => setTimeout(() => {
    if (stopped) return;
    const away = isAway();
    if (away && since === null) {
      since = Date.now();
      counted = false;
      const leave = () => { if (!counted && since !== null) { counted = true; onLeave?.(); } };
      // Oculta: avisar ya, porque el navegador del celular puede suspender la página en cualquier momento
      if (document.visibilityState === "hidden") leave();
      else timer = setTimeout(leave, minMs);
    } else if (away && !counted && document.visibilityState === "hidden") {
      clearTimeout(timer);
      counted = true;
      onLeave?.();
    } else if (!away && since !== null) {
      clearTimeout(timer);
      const ms = Date.now() - since;
      since = null;
      if (counted) onReturn?.(ms);
    }
  }, 0);

  const events = [[document, "visibilitychange"], [window, "blur"], [window, "focus"], [window, "pagehide"], [window, "pageshow"]];
  events.forEach(([t, ev]) => t.addEventListener(ev, check));
  check();

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      events.forEach(([t, ev]) => t.removeEventListener(ev, check));
    }
  };
}

// "45 s", "3 min 10 s", "1 h 5 min"
export function fmtDuration(ms = 0) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${s % 60 ? ` ${s % 60} s` : ""}`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
