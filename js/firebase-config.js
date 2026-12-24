// 1) Configuración del proyecto de Firebase keycity-afb7b
export const firebaseConfig = {
  apiKey: "AIzaSyCCPTxiVP8H9ncsuJLmRufVRowTjo4b1v8",
  authDomain: "keycity-afb7b.firebaseapp.com",
  projectId: "keycity-afb7b",
  storageBucket: "keycity-afb7b.firebasestorage.app",
  messagingSenderId: "828937687141",
  appId: "1:828937687141:web:a7663b981b70ec955cb68c",
  // Realtime Database (La Plaza). Si tu base está en otra región, copia aquí la URL que muestra la consola.
  databaseURL: "https://keycity-afb7b-default-rtdb.firebaseio.com"
};

// 2) Nombre de la ciudad (aparece en todo el sitio)
export const SITE_NAME = "Key City";

// 3) Dominio interno para las cuentas de alumnos.
//    No es un correo real: solo convierte "anal42" en "anal42@alumnos.keycity.app"
//    porque Firebase pide formato de correo. No lo cambies después de crear cuentas.
export const USER_DOMAIN = "alumnos.keycity.app";

// 4) Servidor de video para las llamadas (Cloudflare Realtime, a través de tu Worker).
//    Vacío = cada navegador se conecta directo con los demás (sirve para grupos chicos).
//    Con la dirección de tu Worker, cada quien manda su video una sola vez y el servidor lo reparte.
export const CALL_SERVER = ""; // para activar: "https://keycity-llamadas.tobyjaime4.workers.dev"

// 5) Administradores de la plataforma (además de ser maestros). Aparecen con la etiqueta "Administrador".
export const ADMIN_UIDS = ["bFk3vC3S0xYPSTp3sKjWq9d0Eeq1"];
