// Idioma de la interfaz para los alumnos (lo elige el profe en los ajustes de cada clase: group.lang = "es" | "en").
// Traduce los textos de la plataforma (botones, avisos, títulos…) en cuanto aparecen en la página.
// No traduce el contenido del profe ni de los alumnos: materiales, preguntas, juegos, nombres y mensajes.
import { waitForUser, getProfile, db } from "./firebase.js?v=f03801f4";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";

// Partes de la página con contenido que no se traduce
const SKIP = [
  ".material-body h3", ".material-body p", ".s-unit > h2", ".s-topic > h3", ".book-banner h2",
  ".exam-card-body h3", ".exam-card-top .unit", ".exam-head h1", ".q-prompt", ".q-fill", ".q-options", ".q-match", ".q-fb strong",
  ".g-statement", ".g-answer", ".g-pool", ".g-opts", ".g-quiz", ".g-match", ".g-mem", "#g-title", ".g-fb b",
  ".v-question", ".v-answers", ".v-opts", ".v-barlbl", ".v-players", ".v-row span", ".v-me span", ".v-step b", ".v-mini-podium", ".v-result b",
  ".th-list", ".th-head strong", ".bubble", ".tag", ".chat-log", "#chat-log", ".msgs", "#msgs", "#who", ".who-name",
  ".tile .name", ".tile-name", "[data-notranslate]", "script", "style", "textarea", "code"
].join(",");

const EN = {
  // ---- General ----
  "Cargando…": "Loading…", "Salir": "Log out", "← Salir": "← Leave", "← Volver": "← Back", "Volver": "Back", "Guardar": "Save", "Cancelar": "Cancel",
  "Listo": "Done", "Enviar": "Send", "Agregar": "Add", "➕ Agregar": "➕ Add", "Entrar": "Join", "Abrir": "Open", "Ver": "View", "Cerrar": "Close", "✕ Cerrar": "✕ Close",
  "Descargar": "Download", "Permitir": "Allow", "Ninguna": "None", "Compartir": "Share", "Intentar de nuevo": "Try again", "Terminar": "Finish",
  "Alumno": "Student", "Alumnos": "Students", "Maestro": "Teacher", "Administrador": "Administrator", "Personal": "Staff", "Personal de la escuela": "School staff",
  "🎒 Alumno": "🎒 Student", "🎓 Maestro": "🎓 Teacher", "🛡️ Administrador": "🛡️ Administrator", "Profe": "Teacher", "Tu profe": "Your teacher", "(tú)": "(you)",
  "En línea": "Online", "Tipo de perfil": "Profile type", "Zonas de la ciudad": "City areas", "Sin grupo": "No group", "Sin grupos": "No groups", "Grupo": "Group",
  "🔜 Próximamente": "🔜 Coming soon", "Mensajes": "Messages", "Materiales": "Materials", "Exámenes": "Exams", "Prácticas": "Practice", "Juegos": "Games",
  // ---- Distritos ----
  "Biblioteca": "Library", "La Escuela": "The School", "La Plaza": "The Plaza", "La Tienda": "The Shop", "En vivo": "Live", "Clases en vivo": "Live classes",
  "Key City · Biblioteca": "Key City · Library", "Key City · La Escuela": "Key City · The School", "Key City · La Plaza": "Key City · The Plaza",
  "Key City · La Tienda": "Key City · The Shop", "Key City · En vivo": "Key City · Live", "Key City · Examen": "Key City · Exam", "Key City · Juego": "Key City · Game",
  "Key City · Juego en vivo": "Key City · Live game", "← La Escuela": "← The School", "¡Bienvenidos!": "Welcome!",
  // ---- Biblioteca ----
  "Tu libro": "Your book", "⭐ Extras de tu profe": "⭐ Extras from your teacher", "Todas": "All", "Otros": "Other", "Documento": "Document", "Material": "Material",
  "Video": "Video", "Audio": "Audio", "Juego": "Game", "Práctica": "Practice", "Página web": "Web page", "Escuchar": "Listen", "Jugar": "Play", "Practicar": "Practice",
  "Abrir aparte ↗": "Open in new tab ↗", "Todavía no tienes grupo. Avísale a tu profe.": "You don't have a group yet. Tell your teacher.",
  "Todavía no tienes grupo. Avísale a tu profesor.": "You don't have a group yet. Tell your teacher.", "No se pudo cargar tu biblioteca.": "Your library couldn't be loaded.",
  "Tu profe todavía no ha publicado contenidos. ¡Pronto! 📚": "Your teacher hasn't published anything yet. Coming soon! 📚",
  "Nada coincide con tu búsqueda.": "Nothing matches your search.", "No se pudo abrir el archivo. Avísale a tu profe.": "The file couldn't be opened. Tell your teacher.",
  "Buscar…": "Search…", "Buscar material…": "Search materials…",
  // ---- Escuela y exámenes ----
  "No cuentan para tu calificación: practica las veces que quieras.": "They don't count toward your grade: practice as many times as you want.",
  "No hay exámenes por ahora. 😎": "No exams right now. 😎", "No hay prácticas por ahora.": "No practice right now.", "No se pudieron cargar los exámenes.": "Exams couldn't be loaded.",
  "Abierta": "Open", "Disponible": "Available", "En curso": "In progress", "Continuar": "Continue", "Presentar": "Start", "Ver revisión": "See review",
  "Entregado · esperando resultados": "Submitted · waiting for results", "Esperando resultados": "Waiting for results", "Cerrado · no presentado": "Closed · not taken",
  "📝 Examen": "📝 Exam", "🎯 Práctica": "🎯 Practice", "Examen": "Exam", "Volver a La Escuela": "Back to The School",
  "Este examen no está disponible.": "This exam isn't available.", "Antes de empezar": "Before you start", "Comenzar": "Start", "Solo tienes": "You only have",
  "un intento": "one attempt", "No hay límite de tiempo.": "There's no time limit.", "Tus respuestas se guardan solas mientras contestas.": "Your answers are saved automatically as you go.",
  "Al terminar el tiempo, el examen se entrega automáticamente.": "When time runs out, the exam is submitted automatically.",
  "👀 Si sales de esta página (a otra pestaña, ventana o aplicación), se registra cuántas veces y cuánto tiempo, y tu profe lo verá.":
    "👀 If you leave this page (to another tab, window or app), how many times and for how long is recorded, and your teacher will see it.",
  "Revisar respuestas": "Check answers", "Entregar examen": "Submit exam", "Guardando…": "Saving…", "✓ Guardado": "✓ Saved", "Respuesta:": "Answer:",
  "⚠ Sin conexión: tus respuestas se guardarán al volver el internet": "⚠ Offline: your answers will be saved when the internet is back",
  "✅ Ya entregaste este examen. Tu profesor publicará los resultados pronto.": "✅ You already submitted this exam. Your teacher will publish the results soon.",
  "✅ ¡Examen entregado! Tu profesor publicará los resultados pronto.": "✅ Exam submitted! Your teacher will publish the results soon.",
  "El examen se cerró. Se guardaron tus respuestas.": "The exam was closed. Your answers were saved.", "Este examen ya está cerrado.": "This exam is already closed.",
  "⏱ Se acabó el tiempo. Se guardaron tus respuestas hasta el último guardado.": "⏱ Time's up. Your answers were saved up to the last save.",
  "⏱ Se acabó el tiempo o el examen se cerró. Se guardaron tus respuestas hasta el último guardado.": "⏱ Time's up or the exam was closed. Your answers were saved up to the last save.",
  "¿Entregar el examen? Ya no podrás cambiar respuestas.": "Submit the exam? You won't be able to change your answers.",
  "No se pudo revisar. Intenta de nuevo.": "Couldn't check. Try again.", "No se pudo iniciar el examen. Recarga la página.": "The exam couldn't start. Reload the page.",
  "No se pudo guardar. Intenta de nuevo.": "Couldn't save. Try again.", "Opción múltiple": "Multiple choice", "Completar": "Fill in", "Relacionar": "Match",
  // ---- Juegos ----
  "Acomoda las palabras en orden:": "Put the words in order:", "Toca las palabras de abajo…": "Tap the words below…", "↺ Borrar": "↺ Clear", "Comprobar": "Check",
  "Siguiente →": "Next →", "Ver resultado": "See result", "✅ ¡Correcto!": "✅ Correct!", "❌ Casi": "❌ Almost", "✔ Verdadero": "✔ True", "✘ Falso": "✘ False",
  "Escribe la palabra": "Type the word", "Toca una palabra de la izquierda y luego su pareja de la derecha.": "Tap a word on the left and then its match on the right.",
  "Encuentra los pares: cada palabra con su pareja.": "Find the pairs: each word with its match.", "Tarjeta": "Card",
  "¡Terminado!": "Finished!", "🔁 Jugar otra vez": "🔁 Play again", "¡Excelente! 🌟": "Excellent! 🌟", "¡Muy bien! 👏": "Very good! 👏",
  "¡Bien! Sigue practicando 💪": "Good! Keep practicing 💪", "¡Inténtalo otra vez! 🔁": "Try again! 🔁", "No se pudo guardar tu puntaje.": "Your score couldn't be saved.",
  "No se encontró el juego": "Game not found", "Puede que ya no esté asignado a tu clase.": "It may no longer be assigned to your class.",
  "🔀 Acomodar las palabras": "🔀 Word order", "✅ Verdadero o falso": "✅ True or false", "🔗 Relacionar columnas": "🔗 Match columns",
  "✍️ Completar el espacio": "✍️ Fill in the blank", "🃏 Memorama": "🃏 Memory game", "🏆 Juego en vivo": "🏆 Live game", "Juego en vivo": "Live game", "Juegos ": "Games",
  // ---- Juego en vivo ----
  "No hay juego en vivo ahora. Cuando tu profe empiece uno, aparecerá aquí.": "There's no live game right now. When your teacher starts one, it will appear here.",
  "Todavía no tienes clase.": "You don't have a class yet.", "Espera a que tu profe empiece.": "Wait for your teacher to start.",
  "¡Respuesta enviada! ⏳": "Answer sent! ⏳", "Espera a que todos respondan…": "Wait for everyone to answer…", "✅ ¡Correcto!": "✅ Correct!",
  "❌ Incorrecto": "❌ Wrong", "⏰ Se acabó el tiempo": "⏰ Time's up", "🏁 ¡Fin del juego!": "🏁 Game over!", "¡Ganaste monedas para La Tienda!": "You won coins for The Shop!",
  "Volver a Key City": "Back to Key City", "La respuesta era": "The answer was", "¡Juego en vivo!": "Live game!", "Entra ya →": "Join now →", "Entrar →": "Join →",
  // ---- Tienda ----
  "Toca una prenda para probártela. Tu look se verá en La Plaza.": "Tap an item to try it on. Your look will show in The Plaza.", "Probador": "Fitting room",
  "Tu personaje": "Your character", "Guardar mi look": "Save my look", "✓ Look guardado. ¡Ve a lucirlo a La Plaza!": "✓ Look saved. Go show it off in The Plaza!",
  "✓ Tuyo": "✓ Yours", "Sin accesorios": "No accessories", "🎩 Cabeza": "🎩 Head", "🕶️ Cara": "🕶️ Face", "✋ Mano": "✋ Hand", "🎒 Espalda": "🎒 Back",
  "Gorra roja": "Red cap", "Gorra al revés": "Backwards cap", "Gorro de invierno": "Winter hat", "Gorro de chef": "Chef hat", "Sombrero vaquero": "Cowboy hat",
  "Corona": "Crown", "Lentes de sol": "Sunglasses", "Lentes redondos": "Round glasses", "Antifaz": "Mask", "Bigote": "Mustache", "Audífonos": "Headphones",
  "Guitarra": "Guitar", "Libro": "Book", "Trofeo": "Trophy", "Globo": "Balloon", "Mochila": "Backpack", "Capa de héroe": "Hero cape",
  "La tienda aún no está lista: tu profe debe abrir La Tienda una vez para cargar los precios.": "The shop isn't ready yet: your teacher has to open The Shop once to load the prices.",
  "El precio cambió. Recarga la página e intenta de nuevo.": "The price changed. Reload the page and try again.",
  "La compra fue rechazada por las reglas de Firebase. Avísale a tu profe (revisar reglas de la tienda).": "The purchase was rejected. Tell your teacher (check the shop rules).",
  // ---- Plaza ----
  "La Plaza: toca el piso para caminar": "The Plaza: tap the ground to walk", "Chat": "Chat", "💬 Chat": "💬 Chat", "💬 Frases": "💬 Phrases", "🪑 Sentarse": "🪑 Sit down",
  "🧍 Pararse": "🧍 Stand up", "Los mensajes se guardan y tu profe puede verlos. Sé amable 🙂": "Messages are saved and your teacher can see them. Be kind 🙂",
  "Nadie en la plaza ahora.": "Nobody in the plaza right now.", "Sin frases.": "No phrases.", "🔒 La Plaza está cerrada.": "🔒 The Plaza is closed.",
  "Tu profe la abre en horario de clase.": "Your teacher opens it during class time.", "Pídele a tu profe que la abra.": "Ask your teacher to open it.",
  "🚧 Todavía no tienes acceso a La Plaza.": "🚧 You don't have access to The Plaza yet.", "🚪 Tu profe te pidió salir de La Plaza un rato.": "🚪 Your teacher asked you to leave The Plaza for a while.",
  "🔇 Estás silenciado por ahora.": "🔇 You're muted for now.", "🙅 Ese mensaje tiene palabras no permitidas.": "🙅 That message has words that aren't allowed.",
  "🙅 No compartas redes sociales, links ni datos de contacto.": "🙅 Don't share social media, links or contact info.",
  "No se pudo enviar. Espera un momento e intenta de nuevo.": "Couldn't send. Wait a moment and try again.", "No se pudo sentar (revisa las reglas de la base de datos).": "Couldn't sit down.",
  "⚠️ No se pudo conectar con Realtime Database.": "⚠️ Couldn't connect.", "Revisa que la hayas creado y que sus reglas estén publicadas.": "Try again later.",
  // ---- Llamada (En vivo) ----
  "Videollamada": "Video call", "Videollamadas": "Video calls", "Esperando al profe…": "Waiting for the teacher…", "Tus videollamadas activas": "Your active video calls",
  "Cámara": "Camera", "Micrófono": "Microphone", "📷 Cámara": "📷 Camera", "🎤 Micrófono": "🎤 Microphone", "🔊 Bocina o audífonos": "🔊 Speaker or headphones",
  "🔊 Probar sonido": "🔊 Test sound", "⚙️ Ajustes de audio y video": "⚙️ Audio and video settings", "⚙️ Probar cámara, micrófono y bocina": "⚙️ Test camera, microphone and speaker",
  "Ajustes de cámara, micrófono y bocina": "Camera, microphone and speaker settings", "🎧 Reducir ruido de fondo": "🎧 Reduce background noise",
  "Quita ruidos como ventilador, teclado o tráfico.": "Removes noises like fans, typing or traffic.", "🌫️ Desenfocar mi fondo": "🌫️ Blur my background",
  "La primera vez descarga unos 6 MB. En celulares viejos puede ir lento.": "The first time it downloads about 6 MB. It may be slow on old phones.",
  "📊 Estado de la conexión": "📊 Connection status", "Midiendo…": "Measuring…", "¿No funciona?": "Not working?", "Pantalla completa": "Full screen",
  "Salir de pantalla completa": "Exit full screen", "Compartir tu pantalla": "Share your screen", "Dejar de compartir": "Stop sharing", "Dejar de compartir tu pantalla": "Stop sharing your screen",
  "🖥️ Compartiendo tu pantalla": "🖥️ Sharing your screen", "🖥️ Compartiendo tu pantalla con sonido": "🖥️ Sharing your screen with sound", "Conectando…": "Connecting…",
  "Reconectando…": "Reconnecting…", "La videollamada terminó.": "The video call ended.", "Esta llamada no es para ti.": "This call isn't for you.",
  "Todavía no hay nadie más en la llamada.": "There's no one else in the call yet.", "🔊 Toca aquí para activar el sonido": "🔊 Tap here to turn on sound",
  "Tu micrófono está apagado en la llamada. Actívalo con 🎤.": "Your microphone is off in the call. Turn it on with 🎤.",
  "🔇 Tu profe silenció a todos. Puedes volver a activar tu micrófono cuando te toque hablar.": "🔇 Your teacher muted everyone. You can turn your microphone back on when it's your turn to speak.",
  "No hay cámara disponible.": "No camera available.", "No hay micrófono disponible.": "No microphone available.", "No hay cámara.": "No camera.", "No hay micrófono.": "No microphone.",
  "Sin cámara": "No camera", "Sin micrófono": "No microphone", "Bocina predeterminada": "Default speaker", "✓ Se escucha tu micrófono": "✓ Your microphone is working",
  "Habla para probar… Si hablas y la barra no se mueve, elige otro micrófono.": "Speak to test… If you talk and the bar doesn't move, choose another microphone.",
  "¿Escuchaste un tono? Si no, elige otra bocina o sube el volumen del equipo.": "Did you hear a tone? If not, choose another speaker or turn up the volume.",
  "Si la barra del micrófono no se mueve al hablar, elige otro micrófono de la lista.": "If the microphone bar doesn't move when you talk, choose another microphone from the list.",
  "Si no oyes el sonido de prueba, elige otra bocina o sube el volumen del equipo.": "If you can't hear the test sound, choose another speaker or turn up the volume.",
  "Si pruebas con dos aparatos en el mismo cuarto, usa audífonos en uno: si no, el eco de uno puede silenciar al otro.": "If you test with two devices in the same room, use headphones on one: otherwise the echo can mute the other.",
  "🔒 Al entrar, el navegador te pedirá permiso para usar la cámara y el micrófono. La videollamada no se graba y solo la ven quienes están en ella.":
    "🔒 When you join, the browser will ask permission to use the camera and microphone. The call isn't recorded and only the people in it can see it.",
  "No se pudo usar tu cámara: solo se comparte tu micrófono.": "Your camera couldn't be used: only your microphone is shared.",
  "No se pudo usar tu cámara ni tu micrófono: estás en la llamada solo para ver y escuchar. Revisa los permisos del navegador.": "Your camera and microphone couldn't be used: you're in the call to watch and listen only. Check the browser permissions.",
  "No hay micrófono: revisa el permiso en el candado 🔒 junto a la dirección.": "No microphone: check the permission in the lock 🔒 next to the address.",
  "Toca el candado 🔒 junto a la dirección de la página y revisa que": "Tap the lock 🔒 next to the page address and check that", "estén en": "are set to", "y": "and",
  "Este navegador no permite videollamadas. Usa Chrome, Edge, Firefox o Safari actualizados.": "This browser doesn't support video calls. Use an up-to-date Chrome, Edge, Firefox or Safari.",
  "No se pudo usar ese dispositivo. Prueba con otro.": "That device couldn't be used. Try another one.", "No se pudo activar en este equipo o navegador.": "It couldn't be turned on on this device or browser.",
  "✓ Activado": "✓ On", "✓ Activado (usando el desenfoque de tu equipo)": "✓ On (using your device's blur)", "✨ Efectos": "✨ Effects", "⭐ Estrellas": "⭐ Stars",
  "🎈 Globos": "🎈 Balloons", "🧸 Osito que saluda": "🧸 Waving teddy bear", "✨ Decoraciones en mi video": "✨ Decorations on my video", "🖼️ Mis imágenes": "🖼️ My images",
  "Texto animado": "Animated text", "Figura": "Shape", "Animación": "Animation", "Rebote": "Bounce", "Girar": "Spin", "Deslizar": "Slide", "Brillo": "Glow",
  "Girar a la izquierda": "Rotate left", "Girar a la derecha": "Rotate right", "Terminar llamada": "End call", "Clase": "Class", "Texto": "Text", "Imagen": "Image",
  "Puedes subir fotos o GIF animados. Arrastra el texto, la figura o tus imágenes sobre tu video para moverlos. Para cambiar el tamaño usa la esquina ◢ o la rueda del ratón. La × los quita.":
    "You can upload photos or animated GIFs. Drag the text, shape or your images over your video to move them. To resize, use the ◢ corner or the mouse wheel. The × removes them.",
  "Ese GIF pesa más de 5 MB. Busca uno más ligero.": "That GIF is bigger than 5 MB. Find a lighter one.", "No se pudo abrir esa imagen.": "That image couldn't be opened.",
  "¿Borrar esta imagen?": "Delete this image?", "Ya no hay espacio en este navegador. Borra alguna imagen.": "There's no more space in this browser. Delete an image.",
  "Este navegador no puede mover los GIF: se verá quieto. Prueba con Chrome o Edge.": "This browser can't animate GIFs: it will look still. Try Chrome or Edge.",
  // ---- Puertas, Salón de juegos y El Impostor ----
  "🚪 Entrar a la Biblioteca": "🚪 Enter the Library", "🚪 Entrar al Salón de juegos": "🚪 Enter the Game Room", "🚪 Entrar a La Escuela": "🚪 Enter the School", "🚪 Entrar a La Tienda": "🚪 Enter the Shop",
  "Salón de juegos": "Game Room", "← Salón de juegos": "← Game Room", "← La Plaza": "← The Plaza", "Salón de juegos · El Impostor": "Game Room · The Impostor",
  "Key City · Salón de juegos": "Key City · Game Room", "Key City · El Impostor": "Key City · The Impostor", "Juega con tu clase y practica inglés.": "Play with your class and practice English.",
  "El Impostor": "The Impostor", "Todos tienen la misma palabra secreta en inglés… menos uno. Da pistas, discute y vota.": "Everyone has the same secret word in English… except one. Give clues, discuss and vote.",
  "Nadie está jugando ahora": "Nobody is playing right now", "🔒 Se abre cuando tu profe abre La Plaza": "🔒 It opens when your teacher opens The Plaza", "Jugar": "Play",
  "Cuando tu profe lance uno, entras desde aquí.": "When your teacher launches one, you join from here.", "No hay juego en vivo ahora": "There's no live game right now",
  "La Estación": "The Station", "Misiones en inglés, un impostor que sabotea y reuniones de emergencia.": "Missions in English, an impostor who sabotages and emergency meetings.",
  "🎲 Juegos de tu clase": "🎲 Your class's games", "Tu profe todavía no te asigna juegos.": "Your teacher hasn't assigned you games yet.", "No se pudieron cargar los juegos.": "The games couldn't be loaded.",
  "👥 Jugadores": "👥 Players", "💬 Chat": "💬 Chat", "(in English!)": "(in English!)", "Nadie todavía.": "Nobody yet.", "Write in English…": "Write in English…",
  "¿Con qué clase quieres jugar?": "Which class do you want to play with?", "Todos reciben la misma": "Everyone gets the same", "palabra secreta en inglés": "secret word in English",
  "… menos uno:": "… except one:", "el impostor": "the impostor", "Por turnos, cada quien da una": "Taking turns, each person gives a", "pista en inglés": "clue in English",
  "sobre la palabra (sin decirla).": "about the word (without saying it).", "Discutan en el chat y": "Discuss in the chat and", "voten": "vote",
  "por quien crean que es el impostor.": "for who you think the impostor is.", "Si lo atrapan, ¡todavía puede ganar si": "If they catch them, they can still win if they",
  "adivina la palabra": "guess the word", "🎮 Crear partida": "🎮 Create game", "🔒 Se puede jugar cuando tu profe abre La Plaza.": "🔒 You can play when your teacher opens The Plaza.",
  "Se necesitan al menos 3 jugadores de tu clase.": "You need at least 3 players from your class.", "Se necesitan al menos 3 jugadores.": "You need at least 3 players.",
  "🎛️ Tú diriges la partida": "🎛️ You're running the game", "Terminar partida": "End game", "¿Terminar la partida para todos?": "End the game for everyone?", "(profe)": "(teacher)",
  "Sala de espera": "Waiting room", "Tema de las palabras": "Word topic", "Pistas por jugador": "Clues per player", "▶ Empezar ronda": "▶ Start round",
  "Básico": "Basic", "Intermedio": "Intermediate", "Avanzado": "Advanced", "⏳ Entrarás en la siguiente ronda.": "⏳ You'll join in the next round.",
  "¡Eres el IMPOSTOR!": "You're the IMPOSTOR!", "Tema:": "Topic:", ". No sabes la palabra: escucha las pistas y disimula.": ". You don't know the word: listen to the clues and blend in.",
  "No sabes la palabra: escucha las pistas y disimula.": "You don't know the word: listen to the clues and blend in.", "🔑 Tu palabra secreta:": "🔑 Your secret word:",
  "Da pistas en inglés sin decirla. ¡Encuentra al impostor!": "Give clues in English without saying it. Find the impostor!", "👀 Solo tú lo ves: la palabra es": "👀 Only you see this: the word is",
  "y el impostor es": "and the impostor is", "✏️ ¡Tu turno! Escribe una pista en inglés": "✏️ Your turn! Write a clue in English", "Enviar pista": "Send clue",
  "One word or a short phrase…": "One word or a short phrase…", "Tu pista": "Your clue", "Turno de": "Turn:", "🗳️ ¡A votar! Discutan en el chat": "🗳️ Time to vote! Discuss in the chat",
  "¿Quién es el impostor?": "Who is the impostor?", "🤷 No sé (saltar)": "🤷 I don't know (skip)", "✅ Ya votaste. Esperando a los demás…": "✅ You voted. Waiting for the others…",
  "Los jugadores están votando…": "The players are voting…", "Votos:": "Votes:", "Última oportunidad: ¿cuál era la palabra secreta?": "Last chance: what was the secret word?",
  "El impostor intenta adivinar la palabra…": "The impostor is trying to guess the word…", "¡Ganó la tripulación!": "The crew wins!", "¡Ganó el impostor!": "The impostor wins!",
  "🏆 ¡Ganaste esta ronda!": "🏆 You won this round!", "😅 Esta vez no…": "😅 Not this time…", "El impostor era": "The impostor was", "y la palabra era": "and the word was",
  "Lo atraparon, pero adivinó la palabra. 😮": "They caught them, but they guessed the word. 😮", "Nadie fue expulsado (empate o se saltaron).": "Nobody was voted out (tie or skipped).",
  "▶ Otra ronda": "▶ Another round", "Espera la siguiente ronda…": "Wait for the next round…", "Partida de": "Game by", "Espera a que": "Wait for", "empiece…": "to start…",
  "🙅 Esa pista tiene palabras no permitidas.": "🙅 That clue has words that aren't allowed.", "No puedes usar la palabra secreta en tu pista. 😉": "You can't use the secret word in your clue. 😉",
  "Lo atraparon y no adivinó": "They caught them and they didn't guess", "dijo": "they said", "Votaron por": "They voted for", ", pero era inocente.": ", but they were innocent.",
  // ---- Buzón ----
  "Mensajes con tu profe": "Messages with your teacher", "Solo tú y tu profe ven esta conversación": "Only you and your teacher can see this conversation",
  "Todavía no hay mensajes. Escribe el primero.": "No messages yet. Write the first one.", "Escribe a tu profe…": "Write to your teacher…", "Mensaje": "Message",
  "Emojis": "Emojis", "Adjuntar archivo": "Attach file", "Quitar archivo": "Remove file", "Personal de la escuela ": "School staff", "Ver mensaje": "See message",
  "La imagen es demasiado grande.": "The image is too big.",
  "No hay clases en vivo ahora. Cuando tu profe inicie una, aparecerá aquí.": "There are no live classes right now. When your teacher starts one, it will appear here.", "📬 Mensajes": "📬 Messages"
};

// Textos con números o nombres
const PATTERNS = [
  [/^Ronda (\d+) · pista (\d+) de (\d+)$/, "Round $1 · clue $2 of $3"], [/^Turno de (.+)…$/, "$1's turn…"], [/^Faltan (\d+) para empezar\.$/, "$1 more needed to start."],
  [/^(\d+) jugador(es)? · tema:$/, (m, n) => `${n} ${n === "1" ? "player" : "players"} · topic:`], [/^🟢 Sala abierta · (\d+) jugador(es)?$/, (m, n) => `🟢 Room open · ${n} ${n === "1" ? "player" : "players"}`],
  [/^🎮 Partida en curso · (\d+) jugador(es)?$/, (m, n) => `🎮 Game in progress · ${n} ${n === "1" ? "player" : "players"}`], [/^🎯 ¡Atraparon a$/, "🎯 They caught"],
  [/^🟢 ¡Hay un juego en vivo! “(.+)”$/, "🟢 There's a live game! “$1”"],
  [/^Grupo (.+)$/, "Group $1"],
  [/^📝 Examen · (.+)$/, "📝 Exam · $1"], [/^🎯 Práctica · (.+)$/, "🎯 Practice · $1"],
  [/^(\d+) de (\d+)$/, "$1 of $2"],
  [/^de (\d+)$/, "of $1"],
  [/^(\d+) de (\d+) correctas$/, "$1 of $2 correct"],
  [/^(\d+) pares con (\d+) errores?$/, (m, a, b) => `${a} pairs with ${b} ${b === "1" ? "mistake" : "mistakes"}`],
  [/^(\d+) pares en (\d+) intentos · (.+) min$/, "$1 pairs in $2 tries · $3 min"],
  [/^🃏 (\d+) de (\d+) · (\d+) intentos?$/, (m, a, b, c) => `🃏 ${a} of ${b} · ${c} ${c === "1" ? "try" : "tries"}`],
  [/^🔗 (\d+) de (\d+)(.*)$/, "🔗 $1 of $2$3"],
  [/^Tu mejor puntaje: (\d+)%$/, "Your best score: $1%"],
  [/^🏅 ¡Nuevo récord! Antes: (\d+)%$/, "🏅 New record! Before: $1%"],
  [/^(\d+) preguntas?(.*)$/, (m, n, r) => `${n} ${n === "1" ? "question" : "questions"}${r.replace("minutos", "minutes")}`],
  [/^Pregunta (\d+) de (\d+)$/, "Question $1 of $2"],
  [/^Vas en el lugar$/, "You're in place"],
  [/^¡Ya estás dentro, (.+)!$/, "You're in, $1!"],
  [/^(\d+) jugador(es)? en la sala$/, (m, n) => `${n} ${n === "1" ? "player" : "players"} in the room`],
  [/^(\d+) pts$/, "$1 pts"],
  [/^(.) ¡Lugar (\d)!$/, "$1 Place $2!"],
  [/^Quedaste en el lugar$/, "You finished in place"],
  [/^con$/, "with"], [/^puntos\.$/, "points."],
  [/^Era:?$/, "It was:"], [/^Es$/, "It's"], [/^La respuesta es$/, "The answer is"],
  [/^verdadero$/, "true"], [/^falso$/, "false"],
  [/^◐ (\d+)% correcto$/, "◐ $1% correct"],
  [/^(\d+) de (\d+) · (.+)$/, "$1 of $2 · $3"],
  [/^Tienes$/, "You have"], [/^(\d+) minutos$/, "$1 minutes"],
  [/^desde que presionas "Comenzar"\. El reloj sigue corriendo aunque cierres la página\.$/, "from the moment you press \"Start\". The clock keeps running even if you close the page."],
  [/^· ganaste$/, "· you won"],
  [/^👀 Saliste del examen (\d+) (vez|veces) \((.+) fuera\)\. Tu profe puede verlo\.$/, (m, n, v, t) => `👀 You left the exam ${n} ${n === "1" ? "time" : "times"} (${t} away). Your teacher can see it.`],
  [/^Te faltan (\d+) pregunta\(s\)\. ¿Entregar de todos modos\?$/, "You have $1 unanswered question(s). Submit anyway?"],
  [/^Te faltan (\d+) monedas\. ¡Saca buenas calificaciones! 📝$/, "You need $1 more coins. Get good grades! 📝"],
  [/^Te faltan (\d+)$/, "You need $1 more"],
  [/^¿Comprar "(.+)" por (\d+) monedas\?$/, "Buy \"$1\" for $2 coins?"],
  [/^¡Listo! Ya tienes: (.+) 🎉$/, "Done! You now have: $1 🎉"],
  [/^Primero compra: (.+)$/, "First buy: $1"],
  [/^Comprar 🪙(.*)$/, "Buy 🪙$1"],
  [/^No se pudo comprar \((.+)\)\. Recarga la página e intenta de nuevo\.$/, "Couldn't buy ($1). Reload the page and try again."],
  [/^No se pudo enviar el mensaje \((.+)\)\.$/, "The message couldn't be sent ($1)."],
  [/^No se pudieron leer los mensajes \((.+)\)\.$/, "Messages couldn't be loaded ($1)."],
  [/^⏳ Preparando (.+)…$/, "⏳ Preparing $1…"],
  [/^(.+) · Descargar$/, "$1 · Download"],
  [/^📎 (.+)$/, "📎 $1"],
  [/^📬 Tu profe te escribió(?: \((\d+) mensajes nuevos\))? · Ver mensaje$/, (m, n) => `📬 Your teacher wrote to you${n ? ` (${n} new messages)` : ""} · See message`],
  [/^Tu profe inició una clase en vivo · Entrar$/, "Your teacher started a live class · Join"],
  [/^Tu profe te está llamando · Entrar$/, "Your teacher is calling you · Join"],
  [/^Hay clases en vivo · Entrar$/, "There are live classes · Join"],
  [/^(.+) · Entra ya →$/, "$1 · Join now →"], [/^(.+) · Entrar →$/, "$1 · Join →"],
  [/^🔇 Estás silenciado hasta las (.+)\.?$/, "🔇 You're muted until $1."],
  [/^(\d+) s$/, "$1 s"],
  [/^Puedes volver a las (.+)$/, "You can come back at $1"]
];

let DICT = EN, PATS = PATTERNS, SKIPSEL = SKIP;
const norm = s => s.replace(/\s+/g, " ").trim();
function tr(raw) {
  const s = norm(raw);
  if (!s) return null;
  let out = DICT[s];
  if (out === undefined) for (const [re, rep] of PATS) { if (re.test(s)) { out = s.replace(re, rep); break; } }
  if (out === undefined || out === s) return null;
  // conserva los espacios de los lados (para no pegar palabras)
  const lead = raw.match(/^\s*/)[0] ? " " : "", trail = raw.match(/\s*$/)[0] ? " " : "";
  return lead + out + trail;
}
const ATTRS = ["placeholder", "title", "aria-label"];
function skip(el) { return !!el?.closest?.(SKIPSEL); }
function walk(root) {
  if (root.nodeType === 3) { if (!skip(root.parentElement)) { const t = tr(root.nodeValue); if (t) root.nodeValue = t; } return; }
  if (root.nodeType !== 1 || skip(root)) return;
  for (const a of ATTRS) if (root.hasAttribute(a)) { const t = tr(root.getAttribute(a)); if (t) root.setAttribute(a, t.trim()); }
  if (root.tagName === "INPUT" && /^(button|submit)$/i.test(root.type) && root.value) { const t = tr(root.value); if (t) root.value = t.trim(); }
  for (const c of root.childNodes) walk(c);
}

let started = false;
export async function applyLanguage(lang, role = "student") {
  document.documentElement.lang = lang === "en" ? "en" : "es";
  if (lang !== "en" || started) return;
  started = true;
  if (role === "teacher") {
    // Páginas del maestro: diccionario más grande (se carga solo si hace falta)
    const p = await import("./i18n-profe.js?v=38bac0d4");
    DICT = { ...EN, ...p.EN_PROFE }; PATS = [...p.PATTERNS_PROFE, ...PATTERNS]; SKIPSEL = SKIP + "," + p.SKIP_PROFE;
  }
  const t = tr(document.title); if (t) document.title = t.trim();
  walk(document.body);
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === "characterData") walk(m.target);
      else if (m.type === "attributes") walk(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  // Avisos del navegador
  const wrap = fn => (msg, ...r) => fn.call(window, msg == null ? msg : String(msg).split("\n").map(l => tr(l)?.trim() ?? l).join("\n"), ...r);
  window.alert = wrap(window.alert); window.confirm = wrap(window.confirm); window.prompt = wrap(window.prompt);
}

// Alumno: el idioma de su clase. Maestro: el que eligió en Mi perfil.
// Se recuerda en este navegador ({ uid, role, lang }) para aplicarlo al instante la próxima vez.
const KEY = "kc-lang";
let cached = null;
try { cached = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { cached = null; }
if (cached?.lang === "en") applyLanguage("en", cached.role);
(async () => {
  const user = await waitForUser();
  if (!user) return;
  const profile = await getProfile(user.uid).catch(() => null);
  let lang = "es", role = profile?.role === "teacher" ? "teacher" : "student";
  if (role === "teacher") lang = profile?.lang === "en" ? "en" : "es";
  else if (profile?.groupId) {
    const g = await getDoc(doc(db, "groups", profile.groupId)).catch(() => null);
    lang = g?.data()?.lang === "en" ? "en" : "es";
  }
  try { localStorage.setItem(KEY, JSON.stringify({ uid: user.uid, role, lang })); } catch (e) { /* nada */ }
  const same = cached?.lang === lang && (lang !== "en" || cached?.role === role);
  if (lang === "en" && !started) applyLanguage("en", role);
  else if (started && !same) location.reload(); // cambió el idioma o es otra persona en este navegador
})();
