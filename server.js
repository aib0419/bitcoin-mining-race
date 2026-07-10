"use strict";

const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const ADMIN_KEY = process.env.ADMIN_KEY || "bitcoin";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false }
});

app.use(express.static(path.join(__dirname, "public")));

let participants = new Map();
let leaderboard = [];
let round = createIdleRound();

function createIdleRound() {
  return {
    id: crypto.randomUUID(),
    status: "idle",
    difficultyBits: 17,
    previousHash: "0000000000000000000000000000000000000000000000000000000000000000",
    transactions: [
      "Alice → Bob : 0.10 BTC",
      "Carol → Dave : 0.03 BTC",
      "Eve → Frank : 0.25 BTC"
    ],
    timestamp: Date.now(),
    winner: null
  };
}

function publicState() {
  return {
    round,
    participantCount: participants.size,
    leaderboard: leaderboard.slice(0, 20)
  };
}

function payloadForNonce(currentRound, nonce) {
  // クライアントと同じキー順序でJSON化する
  return JSON.stringify({
    roundId: currentRound.id,
    previousHash: currentRound.previousHash,
    transactions: currentRound.transactions,
    timestamp: currentRound.timestamp,
    nonce: String(nonce)
  });
}

function sha256Hex(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function targetForDifficulty(bits) {
  return 1n << BigInt(256 - bits);
}

function isValidSolution(currentRound, nonce, claimedHash) {
  if (!/^\d+$/.test(String(nonce))) return false;
  const actualHash = sha256Hex(payloadForNonce(currentRound, nonce));
  if (actualHash !== claimedHash) return false;
  return BigInt(`0x${actualHash}`) < targetForDifficulty(currentRound.difficultyBits);
}

function broadcastState() {
  io.emit("state", publicState());
}

io.on("connection", (socket) => {
  participants.set(socket.id, {
    name: "参加者",
    joinedAt: Date.now(),
    attempts: 0
  });

  socket.emit("state", publicState());
  broadcastState();

  socket.on("join", (data = {}) => {
    const safeName = String(data.name || "参加者").trim().slice(0, 24) || "参加者";
    const participant = participants.get(socket.id);
    if (participant) participant.name = safeName;
    broadcastState();
  });

  socket.on("progress", (data = {}) => {
    const participant = participants.get(socket.id);
    if (!participant || round.status !== "running") return;

    const attempts = Number(data.attempts);
    if (Number.isFinite(attempts) && attempts >= participant.attempts) {
      participant.attempts = Math.floor(attempts);
    }
  });

  socket.on("solution", (data = {}) => {
    if (round.status !== "running" || data.roundId !== round.id) return;

    const participant = participants.get(socket.id);
    if (!participant) return;

    const nonce = String(data.nonce ?? "");
    const hash = String(data.hash ?? "").toLowerCase();
    const attempts = Math.max(0, Math.floor(Number(data.attempts) || 0));
    const elapsedMs = Math.max(0, Math.floor(Number(data.elapsedMs) || 0));

    if (!isValidSolution(round, nonce, hash)) {
      socket.emit("solutionRejected", { message: "サーバー検証に失敗しました。" });
      return;
    }

    // Node.jsのイベントループ上で、最初に受理された正解だけが勝者
    if (round.status !== "running") return;

    const winner = {
      name: participant.name,
      nonce,
      hash,
      attempts,
      elapsedMs,
      wonAt: Date.now()
    };

    round = { ...round, status: "finished", winner };
    leaderboard.unshift({
      ...winner,
      roundId: round.id,
      difficultyBits: round.difficultyBits
    });
    leaderboard = leaderboard.slice(0, 100);

    io.emit("winner", winner);
    broadcastState();
  });

  socket.on("admin:start", (data = {}, ack = () => {}) => {
    if (String(data.adminKey || "") !== ADMIN_KEY) {
      ack({ ok: false, message: "司会者キーが違います。" });
      return;
    }

    const bits = Math.max(10, Math.min(25, Number(data.difficultyBits) || 17));
    const transactionText = String(data.transactions || "").trim();
    const transactions = transactionText
      ? transactionText.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 20)
      : createIdleRound().transactions;

    for (const participant of participants.values()) {
      participant.attempts = 0;
    }

    round = {
      id: crypto.randomUUID(),
      status: "running",
      difficultyBits: bits,
      previousHash: crypto.randomBytes(32).toString("hex"),
      transactions,
      timestamp: Date.now(),
      winner: null
    };

    broadcastState();
    io.emit("roundStarted", round);
    ack({ ok: true });
  });

  socket.on("admin:reset", (data = {}, ack = () => {}) => {
    if (String(data.adminKey || "") !== ADMIN_KEY) {
      ack({ ok: false, message: "司会者キーが違います。" });
      return;
    }
    round = createIdleRound();
    broadcastState();
    ack({ ok: true });
  });

  socket.on("disconnect", () => {
    participants.delete(socket.id);
    broadcastState();
  });
});

server.listen(PORT, () => {
  console.log(`Bitcoin Mining Race: http://localhost:${PORT}`);
  console.log(`Host screen: http://localhost:${PORT}/?host=1`);
});
