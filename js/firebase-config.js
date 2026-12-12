// 1) Pega aquí la configuración de tu app web de Firebase
//    (Consola de Firebase → Configuración del proyecto → Tus apps → SDK config)
export const firebaseConfig = {
  apiKey: "PEGA_AQUI",
  authDomain: "PEGA_AQUI.firebaseapp.com",
  projectId: "PEGA_AQUI",
  storageBucket: "PEGA_AQUI.appspot.com",
  messagingSenderId: "PEGA_AQUI",
  appId: "PEGA_AQUI"
};

// 2) Nombre de la ciudad (aparece en todo el sitio)
export const SITE_NAME = "Key City";

// 3) Dominio interno para las cuentas de alumnos.
//    No es un correo real: solo convierte "anal42" en "anal42@alumnos.keycity.app"
//    porque Firebase pide formato de correo. No lo cambies después de crear cuentas.
export const USER_DOMAIN = "alumnos.keycity.app";
