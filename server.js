const express = require("express");
const http = require("http");
const os = require("os");
const path = require("path");
const { Server } = require("socket.io");
const { QUESTIONS, pickQuestion } = require("./data/questions");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3003;

app.use(express.static(path.join(__dirname, "public")));

const rooms = new Map();

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function createRoom() {
  const code = generateRoomCode();
  const room = {
    code,
    hostToken: null,
    phase: "lobby", // "lobby" | "playing" | "revealed"
    round: 0,
    guesserIdx: -1,
    players: [], // { token, socketId, name, connected, role }  role: "guesser" | "blue" | "red"
    question: null, // { idx, q, a }
    usedIndices: new Set(),
    emptyAt: null
  };
  rooms.set(code, room);
  return room;
}

function buildSnapshot(room, viewerToken) {
  const viewer = room.players.find((p) => p.token === viewerToken) || null;
  const isRevealed = room.phase === "revealed";
  const bluePlayer = room.players.find((p) => p.role === "blue");
  const guesserPlayer = room.players.find((p) => p.role === "guesser");

  let mePayload = null;
  if (viewer) {
    const role = room.phase === "lobby" ? null : viewer.role;
    mePayload = {
      token: viewer.token,
      name: viewer.name,
      isHost: viewer.token === room.hostToken,
      role,
      // ความลับ:
      // - คนทาย (guesser): ไม่ส่งคำตอบไปให้เลย (เห็นแค่คำถาม!)
      // - ปลาสีฟ้า (blue): ส่งคำตอบจริง
      // - ปลาสีแดง (red): ส่งคำตอบจริงไว้แสดงในวงเล็บกันตอบซ้ำ
      answer:
        room.phase !== "lobby" && (role === "blue" || role === "red" || isRevealed)
          ? room.question?.a || null
          : null
    };
  }

  return {
    code: room.code,
    phase: room.phase,
    round: room.round,
    totalQuestions: QUESTIONS.length,
    connectedCount: room.players.filter((p) => p.connected).length,
    questionText: room.phase !== "lobby" ? room.question?.q || "" : "",
    guesserName: room.phase !== "lobby" && guesserPlayer ? guesserPlayer.name : null,
    reveal: isRevealed
      ? {
          answer: room.question?.a || "",
          blueName: bluePlayer ? bluePlayer.name : "-",
          guesserName: guesserPlayer ? guesserPlayer.name : "-"
        }
      : null,
    me: mePayload,
    // แสดงรายชื่อเฉพาะในหน้า Lobby (หน้าเล่นตัดรายชื่อออกตามที่ขอให้คลีนสุด ๆ!)
    players: room.phase === "lobby"
      ? room.players.map((p) => ({
          token: p.token,
          name: p.name,
          connected: p.connected,
          isHost: p.token === room.hostToken
        }))
      : []
  };
}

function broadcast(room) {
  for (const p of room.players) {
    if (p.socketId) {
      io.to(p.socketId).emit("room:state", buildSnapshot(room, p.token));
    }
  }
}

function startNextRound(room) {
  const active = room.players.filter((p) => p.connected);
  if (active.length < 3) return { ok: false, error: "ต้องมีผู้เล่นอย่างน้อย 3 คน" };

  // สลับคนทายวนไปเรื่อย ๆ ตามลำดับ
  room.guesserIdx = (room.guesserIdx + 1) % active.length;
  const guesser = active[room.guesserIdx];

  const others = active.filter((p) => p.token !== guesser.token);
  const blue = others[Math.floor(Math.random() * others.length)];

  room.players.forEach((p) => {
    p.role = null;
  });
  guesser.role = "guesser";
  blue.role = "blue";
  others.forEach((p) => {
    if (p.token !== blue.token) p.role = "red";
  });

  room.question = pickQuestion(room.usedIndices);
  room.usedIndices.add(room.question.idx);
  room.round += 1;
  room.phase = "playing";

  broadcast(room);
  return { ok: true };
}

io.on("connection", (socket) => {
  socket.on("app:info", (cb) => {
    cb?.({ totalQuestions: QUESTIONS.length });
  });

  socket.on("room:create", ({ name, token }, cb) => {
    const cleanName = String(name || "").trim().slice(0, 18);
    if (!cleanName) return cb?.({ ok: false, error: "กรุณากรอกชื่อเล่นก่อน" });

    const room = createRoom();
    const pToken = token || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    room.hostToken = pToken;
    room.players.push({
      token: pToken,
      socketId: socket.id,
      name: cleanName,
      connected: true,
      role: null
    });

    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.data.token = pToken;
    cb?.({ ok: true, code: room.code, token: pToken, state: buildSnapshot(room, pToken) });
  });

  socket.on("room:join", ({ code, name, token }, cb) => {
    const cleanCode = String(code || "").trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return cb?.({ ok: false, error: "ไม่พบรหัสห้องนี้ กรุณาตรวจสอบอีกครั้ง" });

    const existing = token ? room.players.find((p) => p.token === token) : null;
    if (existing) {
      existing.socketId = socket.id;
      existing.connected = true;
      if (name && String(name).trim()) existing.name = String(name).trim().slice(0, 18);
      room.emptyAt = null;
      socket.join(room.code);
      socket.data.roomCode = room.code;
      socket.data.token = existing.token;
      broadcast(room);
      return cb?.({ ok: true, code: room.code, token: existing.token, state: buildSnapshot(room, existing.token) });
    }

    const cleanName = String(name || "").trim().slice(0, 18);
    if (!cleanName) return cb?.({ ok: false, error: "กรุณากรอกชื่อเล่นก่อน" });

    const pToken = token || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    room.players.push({
      token: pToken,
      socketId: socket.id,
      name: cleanName,
      connected: true,
      role: null
    });
    if (!room.hostToken) room.hostToken = pToken;
    room.emptyAt = null;

    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.data.token = pToken;
    broadcast(room);
    cb?.({ ok: true, code: room.code, token: pToken, state: buildSnapshot(room, pToken) });
  });

  socket.on("game:next", (cb) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.token !== room.hostToken) return;
    cb?.(startNextRound(room));
  });

  socket.on("game:reveal", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== "playing" || socket.data.token !== room.hostToken) return;
    room.phase = "revealed";
    broadcast(room);
  });

  socket.on("game:backToLobby", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.token !== room.hostToken) return;
    room.phase = "lobby";
    broadcast(room);
  });

  socket.on("disconnect", () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const p = room.players.find((pl) => pl.token === socket.data.token);
    if (p && p.socketId === socket.id) {
      p.connected = false;
      p.socketId = null;
    }
    if (socket.data.token === room.hostToken) {
      const next = room.players.find((pl) => pl.connected);
      if (next) room.hostToken = next.token;
    }
    if (room.players.every((pl) => !pl.connected)) room.emptyAt = Date.now();
    broadcast(room);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (room.emptyAt && now - room.emptyAt > 60 * 60 * 1000 && room.players.every((p) => !p.connected)) {
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000);

function getLocalIPv4() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === "IPv4" && !net.internal) out.push(net.address);
    }
  }
  return out;
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n======================================`);
  console.log(`  SOUNDS FISHY THAI (${QUESTIONS.length} คำถาม) พร้อมแล้ว!`);
  console.log(`======================================`);
  console.log(`  Local: http://localhost:${PORT}`);
  for (const ip of getLocalIPv4()) {
    console.log(`  Wi-Fi: http://${ip}:${PORT}`);
  }
  console.log(`======================================\n`);
});
