const socket = io();

const screens = {
  home: document.getElementById("screen-home"),
  lobby: document.getElementById("screen-lobby"),
  game: document.getElementById("screen-game")
};

const totalQ = document.getElementById("total-q");
const inputName = document.getElementById("input-name");
const btnCreate = document.getElementById("btn-create");
const formJoin = document.getElementById("form-join");
const inputCode = document.getElementById("input-code");
const homeError = document.getElementById("home-error");

const lobbyCode = document.getElementById("lobby-code");
const btnCopyLink = document.getElementById("btn-copy-link");
const lobbyCount = document.getElementById("lobby-count");
const hostHint = document.getElementById("host-hint");
const lobbyPlayers = document.getElementById("lobby-players");
const btnStart = document.getElementById("btn-start");
const btnLeave = document.getElementById("btn-leave");
const lobbyError = document.getElementById("lobby-error");

const gameRound = document.getElementById("game-round");
const guesserChip = document.getElementById("guesser-chip");
const questionText = document.getElementById("question-text");
const roleBox = document.getElementById("role-box");
const roleBadge = document.getElementById("role-badge");
const answerMain = document.getElementById("answer-main");
const answerNote = document.getElementById("answer-note");
const revealBox = document.getElementById("reveal-box");
const revealAnswer = document.getElementById("reveal-answer");
const revealBlue = document.getElementById("reveal-blue");
const hostControls = document.getElementById("host-controls");
const btnReveal = document.getElementById("btn-reveal");
const btnNext = document.getElementById("btn-next");
const btnLobby = document.getElementById("btn-lobby");
const waitNote = document.getElementById("wait-note");
const gameError = document.getElementById("game-error");
const toastEl = document.getElementById("toast");

let myToken = sessionStorage.getItem("fishy_token") || null;
let currentCode = sessionStorage.getItem("fishy_room") || null;
let toastTimer = null;

const savedName = localStorage.getItem("fishy_name") || "";
if (savedName) inputName.value = savedName;

socket.emit("app:info", (info) => {
  if (info?.totalQuestions) totalQ.textContent = info.totalQuestions;
});

function showScreen(name) {
  Object.values(screens).forEach((s) => s.classList.remove("active"));
  screens[name].classList.add("active");
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2000);
}

function persist(code, token, name) {
  currentCode = code;
  myToken = token;
  sessionStorage.setItem("fishy_room", code);
  sessionStorage.setItem("fishy_token", token);
  if (name) localStorage.setItem("fishy_name", name);
  const url = new URL(window.location.href);
  url.searchParams.set("room", code);
  window.history.replaceState({}, "", url);
}

function render(s) {
  if (!s) return;
  if (s.phase === "lobby") {
    showScreen("lobby");
    lobbyCode.textContent = s.code;
    lobbyCount.textContent = `${s.connectedCount} คน`;
    const isHost = s.me?.isHost;
    hostHint.textContent = isHost
      ? "คุณเป็นเจ้าของห้อง กดเริ่มรอบแรกได้เลย (ขั้นต่ำ 3 คน)"
      : "รอเจ้าของห้องเริ่มเกม...";
    btnStart.classList.toggle("hidden", !isHost);
    btnStart.disabled = s.connectedCount < 3;

    lobbyPlayers.innerHTML = "";
    for (const p of s.players) {
      const div = document.createElement("div");
      div.className = `player-chip${p.connected ? "" : " offline"}`;
      div.textContent = p.name;
      if (p.isHost || p.token === s.me?.token) {
        const sub = document.createElement("span");
        sub.className = "sub";
        sub.textContent = p.isHost ? "เจ้าของห้อง" : "คุณ";
        div.appendChild(sub);
      }
      lobbyPlayers.appendChild(div);
    }
    return;
  }

  showScreen("game");
  const isHost = s.me?.isHost;
  const isRevealed = s.phase === "revealed";
  const myRole = s.me?.role;

  gameRound.textContent = `ห้อง ${s.code} · รอบ ${s.round}`;
  guesserChip.textContent = myRole === "guesser" ? "คุณคือคนทาย!" : `คนทาย: ${s.guesserName || "-"}`;
  questionText.textContent = s.questionText;

  // หน้าจอคนทาย (guesser): เห็นแค่ประโยคคำถาม! ไม่มีกล่องบทบาท/คำตอบ
  if (isRevealed || myRole === "guesser") {
    roleBox.classList.add("hidden");
  } else if (myRole === "blue") {
    roleBox.classList.remove("hidden", "red");
    roleBox.classList.add("blue");
    roleBadge.textContent = "🐟 ปลาสีฟ้า (คำตอบจริง)";
    answerMain.textContent = s.me.answer || "-";
    answerNote.textContent = "พูดคำตอบนี้ให้เนียนหรือปั่นให้คนทายลังเล!";
  } else if (myRole === "red") {
    roleBox.classList.remove("hidden", "blue");
    roleBox.classList.add("red");
    roleBadge.textContent = "🐠 ปลาสีแดง (แต่งคำตอบปลอม!)";
    answerMain.textContent = "ด้นสดคำตอบหลอกให้เหมือนจริงที่สุด";
    answerNote.textContent = `(ห้ามตอบซ้ำกับคำตอบจริง: "${s.me.answer || ""}")`;
  } else {
    roleBox.classList.add("hidden");
  }

  revealBox.classList.toggle("hidden", !isRevealed);
  if (isRevealed && s.reveal) {
    revealAnswer.textContent = `คำตอบจริง: ${s.reveal.answer}`;
    revealBlue.textContent = `🐟 ปลาสีฟ้าคือ: ${s.reveal.blueName}`;
  }

  hostControls.classList.toggle("hidden", !isHost);
  btnReveal.disabled = isRevealed;
  waitNote.classList.toggle("hidden", !!isHost);
}

// Events
btnCreate.addEventListener("click", () => {
  homeError.textContent = "";
  const name = inputName.value.trim();
  if (!name) return (homeError.textContent = "กรุณากรอกชื่อเล่นก่อนสร้างห้อง");
  socket.emit("room:create", { name, token: myToken }, (res) => {
    if (!res?.ok) return (homeError.textContent = res?.error || "สร้างห้องไม่สำเร็จ");
    persist(res.code, res.token, name);
    render(res.state);
  });
});

formJoin.addEventListener("submit", (e) => {
  e.preventDefault();
  homeError.textContent = "";
  const name = inputName.value.trim();
  const code = inputCode.value.trim().toUpperCase();
  if (!name) return (homeError.textContent = "กรุณากรอกชื่อเล่นก่อนเข้าห้อง");
  if (code.length < 4) return (homeError.textContent = "กรุณากรอกรหัสห้อง 4 หลัก");
  socket.emit("room:join", { code, name, token: myToken }, (res) => {
    if (!res?.ok) return (homeError.textContent = res?.error || "เข้าห้องไม่สำเร็จ");
    persist(res.code, res.token, name);
    render(res.state);
  });
});

btnCopyLink.addEventListener("click", async () => {
  if (!currentCode) return;
  const url = new URL(window.location.href);
  url.search = `?room=${currentCode}`;
  try {
    await navigator.clipboard.writeText(url.toString());
    showToast(`คัดลอกลิงก์ห้อง ${currentCode} แล้ว!`);
  } catch {
    window.prompt("คัดลอกลิงก์เชิญ:", url.toString());
  }
});

btnStart.addEventListener("click", () => {
  lobbyError.textContent = "";
  socket.emit("game:next", (res) => {
    if (res && !res.ok) lobbyError.textContent = res.error;
  });
});

btnLeave.addEventListener("click", () => {
  sessionStorage.removeItem("fishy_room");
  currentCode = null;
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  window.history.replaceState({}, "", url);
  window.location.reload();
});

btnReveal.addEventListener("click", () => {
  socket.emit("game:reveal");
});

btnNext.addEventListener("click", () => {
  gameError.textContent = "";
  socket.emit("game:next", (res) => {
    if (res && !res.ok) gameError.textContent = res.error;
  });
});

btnLobby.addEventListener("click", () => {
  socket.emit("game:backToLobby");
});

socket.on("room:state", (state) => render(state));

const preset = new URLSearchParams(window.location.search).get("room");
if (preset) inputCode.value = preset.trim().toUpperCase();
