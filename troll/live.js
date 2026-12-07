const firebaseConfig = {
  "apiKey": "AIzaSyA4-nImw-kj9fJRQpYIrOmHu2Qac0Gq5P4",
  "authDomain": "troll-aad41.firebaseapp.com",
  "projectId": "troll-aad41",
  "appId": "1:476447975309:web:7b08913b91b388d3717fc4",
  "databaseURL": "https://troll-aad41-default-rtdb.europe-west1.firebasedatabase.app"
};

const MAX_IMAGE_LENGTH = 450000;
const MAX_SECONDS = 120;
const SUPER_TROLL_ID_PREFIX = "st:";
const JPEG_HEADER = "data:image/jpeg;base64,";
const channel = "presentation/current";
const control = document.getElementById("live-control");

async function connect() {
  const base = "https://www.gstatic.com/firebasejs/13.4.0/";
  const [appSdk, databaseSdk, authSdk] = await Promise.all([
    import(base + "firebase-app.js"),
    import(base + "firebase-database.js"),
    control ? import(base + "firebase-auth.js") : undefined,
  ]);
  const app = appSdk.initializeApp(firebaseConfig, "presentation-live");

  // Initialize Auth before Database on the controller so writes carry its login.
  const auth = authSdk?.getAuth(app);
  const db = databaseSdk.getDatabase(app);
  const current = databaseSdk.ref(db, channel);

  if (auth) {
    bindController(auth, authSdk, db, databaseSdk, current);
  } else {
    bindPresentation(db, databaseSdk, current);
  }
}

function bindController(auth, authSdk, db, databaseSdk, current) {
  const login = document.getElementById("login");
  const form = document.getElementById("send");
  const photo = document.getElementById("photo");
  const drop = document.getElementById("drop");
  const photoLabel = document.getElementById("photo-label");
  const clearPhoto = document.getElementById("clear-photo");
  const superTrollButton = document.getElementById("super-troll");
  const submit = document.getElementById("submit");
  const status = document.getElementById("status");
  let file = null;
  let connected = false;
  let sending = false;

  function updateButton() {
    submit.disabled = sending || !connected;
  }

  authSdk.onAuthStateChanged(auth, (user) => {
    login.hidden = Boolean(user);
    form.hidden = !user;
    status.textContent = user && !connected ? "Подключение к базе…" : "";
  });
  databaseSdk.onValue(databaseSdk.ref(db, ".info/connected"), (snapshot) => {
    connected = snapshot.val() === true;
    if (auth.currentUser && !sending) {
      if (!connected) status.textContent = "Подключение к базе…";
      else if (status.textContent === "Подключение к базе…") status.textContent = "";
    }
    updateButton();
  });

  login.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = login.querySelector("button");
    button.disabled = true;
    status.textContent = "Вход…";
    try {
      await authSdk.signInWithEmailAndPassword(auth, login.elements.email.value.trim(), login.elements.password.value);
      login.reset();
    } catch (error) {
      status.textContent = error.code === "auth/network-request-failed"
        ? "Не удалось подключиться. Попробуй ещё раз."
        : "Не удалось войти. Проверь почту и пароль.";
    } finally {
      button.disabled = false;
    }
  });

  function selectPhoto(selected) {
    if (selected && selected.type && !selected.type.startsWith("image/")) {
      status.textContent = "Выбери файл изображения.";
      return;
    }
    file = selected;
    photoLabel.textContent = file ? file.name : "Выбрать или перетащить фото";
    clearPhoto.hidden = !file;
    status.textContent = "";
  }

  photo.addEventListener("change", () => {
    if (photo.files[0]) selectPhoto(photo.files[0]);
    photo.value = "";
  });
  clearPhoto.addEventListener("click", () => selectPhoto(null));
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (!sending) drop.classList.add("over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("over");
    if (!sending && event.dataTransfer.files[0]) selectPhoto(event.dataTransfer.files[0]);
  });

  superTrollButton?.addEventListener("click", () => {
    const active = superTrollButton.getAttribute("aria-pressed") === "true";
    superTrollButton.setAttribute("aria-pressed", String(!active));
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending || !connected) return;
    const text = form.elements.message.value.trim();
    const seconds = form.elements.seconds.valueAsNumber;
    if (!text && !file) {
      status.textContent = "Прикрепи фото или введи текст.";
      return;
    }

    sending = true;
    const superTroll = superTrollButton?.getAttribute("aria-pressed") === "true";
    const inputs = [photo, form.elements.message, form.elements.seconds, clearPhoto, superTrollButton].filter(Boolean);
    inputs.forEach((element) => { element.disabled = true; });
    updateButton();
    status.textContent = "Отправка…";
    try {
      const image = file ? await compressImage(file) : "";
      if (!connected) throw new Error("Связь с базой прервалась. Попробуй ещё раз.");
      await databaseSdk.set(current, {
        id: createMessageId(superTroll), text, image, seconds, sentAt: databaseSdk.serverTimestamp(),
      });
      form.reset();
      superTrollButton?.setAttribute("aria-pressed", "false");
      selectPhoto(null);
      status.textContent = "Отправлено";
    } catch (error) {
      const details = String(error.code || error.message || "");
      console.warn("Presentation send failed:", details);

      if (/permission[-_ ]denied/i.test(details)) {
        const uid = auth.currentUser?.uid;
        status.textContent = uid
          ? `Firebase отклонил запись. UID текущего аккаунта — ${uid}. Проверь его в правиле .write.`
          : "Firebase отклонил запись. Войди в пульт заново.";
      } else if (error.message.startsWith("Фото") || error.message.startsWith("Связь")) {
        status.textContent = error.message;
      } else {
        status.textContent = `Не удалось отправить. Ошибка — ${details || "неизвестная"}.`;
      }
    } finally {
      sending = false;
      inputs.forEach((element) => { element.disabled = false; });
      updateButton();
    }
  });
}

function createMessageId(superTroll) {
  const id = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => byte.toString(16).padStart(2, "0")).join("");

  // Keep the existing 36-character message ID so both modes use the same database schema.
  return superTroll ? SUPER_TROLL_ID_PREFIX + id.slice(SUPER_TROLL_ID_PREFIX.length) : id;
}

async function compressImage(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = objectUrl;
    try {
      await source.decode();
    } catch {
      throw new Error("Фото не открылось. Попробуй JPG, PNG или WebP.");
    }

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    const longestSide = Math.max(source.naturalWidth, source.naturalHeight);
    for (const limit of [1440, 1100, 820, 600]) {
      const scale = Math.min(1, limit / longestSide);
      canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.87, 0.74]) {
        const result = canvas.toDataURL("image/jpeg", quality);
        if (result.startsWith(JPEG_HEADER) && result.length <= MAX_IMAGE_LENGTH) return result;
      }
    }
    throw new Error("Фото слишком большое. Попробуй другое изображение.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function bindPresentation(db, databaseSdk, current) {
  let serverOffset = 0;
  let overlay;
  let activeId = null;
  let hideTimer;

  function hide() {
    clearTimeout(hideTimer);
    if (overlay) {
      overlay.host.hidden = true;
      overlay.panel.replaceChildren();
    }
  }

  async function show(snapshot) {
    const data = snapshot.val();
    if (!data || typeof data.id !== "string" || data.id === activeId) return;
    activeId = data.id;
    hide();
    const age = Date.now() + serverOffset - data.sentAt;
    if (!Number.isFinite(age) || age < -10000 || !Number.isInteger(data.seconds)
        || data.seconds < 1 || data.seconds > MAX_SECONDS || age >= data.seconds * 1000) return;

    const content = document.createDocumentFragment();
    if (typeof data.image === "string" && data.image.startsWith(JPEG_HEADER)
        && data.image.length <= MAX_IMAGE_LENGTH) {
      const image = new Image();
      image.alt = "";
      image.src = data.image;
      try {
        await image.decode();
        content.append(image);
      } catch {
        // The text can still be displayed if the image fails to load.
      }
    }
    if (activeId !== data.id) return;

    if (typeof data.text === "string" && data.text.trim()) {
      const caption = document.createElement("div");
      caption.className = "caption";
      caption.textContent = data.text.trim().slice(0, 240);
      if (/\S{28}/u.test(caption.textContent)) caption.classList.add("wrap-long-words");
      content.append(caption);
    }
    if (!content.hasChildNodes()) return;
    overlay ??= createOverlay();
    overlay.panel.classList.toggle("super-troll", data.id.startsWith(SUPER_TROLL_ID_PREFIX));
    overlay.panel.replaceChildren(content);
    overlay.host.hidden = false;
    overlay.fitCaption();
    hideTimer = setTimeout(hide, data.seconds * 1000);
  }

  databaseSdk.onValue(databaseSdk.ref(db, ".info/serverTimeOffset"), (snapshot) => {
    serverOffset = Number(snapshot.val()) || 0;
  });
  databaseSdk.onValue(current, show, (error) => console.warn(error.message));
}

function createOverlay() {
  const host = document.createElement("div");
  host.hidden = true;
  const shadow = host.attachShadow({ mode: "open" });
  const styles = document.createElement("style");
  styles.textContent = `
    :host { position: fixed; inset: 0; display: grid; place-items: center; z-index: 2147483647; pointer-events: none; }
    :host([hidden]) { display: none; }
    .panel { width: 92vw; height: 90vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2vh; }
    img { display: block; flex: none; max-width: min(98%, 1500px); max-height: 88vh; object-fit: contain; border-radius: 10px; box-shadow: 0 10px 48px #0009; }
    img:has(+ .caption) { max-height: 65vh; }
    .caption {
      position: relative; z-index: 0; width: 100%; flex: none; color: #da1428; text-align: center; white-space: pre-wrap;
      font: 900 1px/1.06 'Unbounded', Georgia, serif;
      letter-spacing: .015em; -webkit-text-stroke: .055em #fff0bb; paint-order: stroke fill;
      text-shadow: 0 .065em #7c0715, 0 .10em .07em #350911;
    }
    .caption::before {
      content: "";
      position: absolute;
      z-index: -1;
      inset: calc(var(--text-top) - clamp(8px, 1.8vh, 20px))
             calc(var(--text-right) - clamp(12px, 2.4vw, 36px))
             calc(var(--text-bottom) - clamp(8px, 1.8vh, 20px))
             calc(var(--text-left) - clamp(12px, 2.4vw, 36px));
      border-radius: clamp(14px, 2.5vw, 36px);
      background: rgb(20 12 16 / 38%);
      -webkit-backdrop-filter: blur(5px);
      backdrop-filter: blur(5px);
    }
    .wrap-long-words { overflow-wrap: anywhere; }
    .panel.super-troll {
      position: relative; width: 100vw; height: 100vh;
      animation: super-troll-blink 1s steps(1, end) infinite;
    }
    .panel.super-troll img {
      position: absolute; inset: 0; width: 100%; height: 100%;
      max-width: none; max-height: none; object-fit: fill; border-radius: 0; box-shadow: none;
    }
    .panel.super-troll .caption { width: 92vw; }
    @keyframes super-troll-blink {
      0%, 100% { visibility: visible; }
      50% { visibility: hidden; }
    }
    @media (prefers-reduced-motion: reduce) {
      .panel.super-troll { animation: none; }
    }
  `;
  const panel = document.createElement("div");
  panel.className = "panel";
  shadow.append(styles, panel);
  document.body.append(host);

  function fitCaption() {
    const caption = panel.querySelector(".caption");
    if (host.hidden || !caption) return;
    const image = panel.querySelector("img");
    const imageSpace = image
      ? image.getBoundingClientRect().height + parseFloat(getComputedStyle(panel).rowGap)
      : 0;
    const availableHeight = Math.floor(panel.classList.contains("super-troll")
      ? panel.clientHeight * 0.9
      : panel.clientHeight - imageSpace);
    let minimum = 1;
    let maximum = availableHeight;
    let best = minimum;

    // Measure the rendered font and line breaks at each candidate size.
    while (minimum <= maximum) {
      const size = Math.floor((minimum + maximum) / 2);
      caption.style.fontSize = `${size}px`;
      if (caption.scrollWidth <= caption.clientWidth && caption.scrollHeight <= availableHeight) {
        best = size;
        minimum = size + 1;
      } else {
        maximum = size - 1;
      }
    }
    caption.style.fontSize = `${Math.max(1, Math.floor(best * 0.7))}px`;

    const range = document.createRange();
    range.selectNodeContents(caption);
    const text = range.getBoundingClientRect();
    const box = caption.getBoundingClientRect();
    caption.style.setProperty("--text-top", `${text.top - box.top}px`);
    caption.style.setProperty("--text-right", `${box.right - text.right}px`);
    caption.style.setProperty("--text-bottom", `${box.bottom - text.bottom}px`);
    caption.style.setProperty("--text-left", `${text.left - box.left}px`);
  }

  window.addEventListener("resize", fitCaption);
  document.fonts?.addEventListener("loadingdone", fitCaption);
  return { host, panel, fitCaption };
}

if (firebaseConfig.apiKey && firebaseConfig.databaseURL) {
  connect().catch((error) => {
    if (control) document.getElementById("status").textContent = "Не удалось подключить Firebase.";
    console.warn(error.message);
  });
} else if (control) {
  document.getElementById("status").textContent = "Нужно подключить Firebase.";
}
