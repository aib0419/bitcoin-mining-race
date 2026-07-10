"use strict";

const socket = io();
const params = new URLSearchParams(location.search);
const isHost = params.get("host") === "1";

const $ = (id) => document.getElementById(id);

const els = {
  connection: $("connection"),
  participantCount: $("participantCount"),
  difficulty: $("difficulty"),
  roundStatus: $("roundStatus"),
  name: $("name"),
  joinButton: $("joinButton"),
  joinCard: $("joinCard"),
  previousHash: $("previousHash"),
  transactions: $("transactions"),
  nonce: $("nonce"),
  attempts: $("attempts"),
  hashrate: $("hashrate"),
  latestHash: $("latestHash"),
  mineButton: $("mineButton"),
  hint: $("hint"),
  winnerCard: $("winnerCard"),
  winnerName: $("winnerName"),
  winnerDetail: $("winnerDetail"),
  winnerHash: $("winnerHash"),
  hostCard: $("hostCard"),
  adminKey: $("adminKey"),
  difficultyBits: $("difficultyBits"),
  transactionInput: $("transactionInput"),
  startButton: $("startButton"),
  resetButton: $("resetButton"),
  shareUrl: $("shareUrl"),
  leaderboard: $("leaderboard"),
  flash: $("flash")
};

let currentRound = null;
let joined = false;
let mining = false;
let abortToken = 0;
let attempts = 0;
let startedAt = 0;
let lastProgressAt = 0;

if (isHost) {
  els.hostCard.classList.remove("hidden");
  const cleanUrl = `${location.origin}${location.pathname}`;
  els.shareUrl.textContent = cleanUrl;
}

const storedName = localStorage.getItem("minerName");
if (storedName) els.name.value = storedName;

function flash(message) {
  els.flash.textContent = message;
  els.flash.classList.remove("hidden");
  setTimeout(() => els.flash.classList.add("hidden"), 2500);
}

function statusLabel(status) {
  if (status === "running") return "採掘中";
  if (status === "finished") return "確定";
  return "待機中";
}

function setTransactions(items = []) {
  els.transactions.innerHTML = "";
  for (const item of items) {
    const div = document.createElement("div");
    div.className = "transaction";
    div.textContent = item;
    els.transactions.appendChild(div);
  }
}

function renderState(state) {
  currentRound = state.round;
  els.participantCount.textContent = String(state.participantCount);
  els.difficulty.textContent = currentRound ? `${currentRound.difficultyBits} bits` : "-";
  els.roundStatus.textContent = currentRound ? statusLabel(currentRound.status) : "待機中";
  els.previousHash.textContent = currentRound?.previousHash || "---";
  setTransactions(currentRound?.transactions || []);

  renderLeaderboard(state.leaderboard || []);

  if (!currentRound) return;

  if (currentRound.status === "running") {
    els.winnerCard.classList.add("hidden");
    if (joined) {
      els.mineButton.disabled = false;
      els.mineButton.textContent = mining ? "マイニング中…" : "マイニングを開始";
      els.hint.textContent = mining
        ? "当たりハッシュを探索しています。画面を閉じないでください。"
        : "ボタンを押すと、この端末がマイナーになります。";
    }
  } else {
    stopMining();
    els.mineButton.disabled = true;
    els.mineButton.textContent = currentRound.status === "finished"
      ? "ブロック確定"
      : "司会者のスタートを待っています";

    if (currentRound.winner) showWinner(currentRound.winner);
  }
}

function renderLeaderboard(items) {
  els.leaderboard.innerHTML = "";
  if (!items.length) {
    const li = document.createElement("li");
    li.textContent = "まだ勝者はいません";
    els.leaderboard.appendChild(li);
    return;
  }

  items.slice(0, 10).forEach((item) => {
    const li = document.createElement("li");
    const seconds = (item.elapsedMs / 1000).toFixed(2);
    li.textContent = `${item.name} — ${Number(item.attempts).toLocaleString()}回 / ${seconds}秒`;
    els.leaderboard.appendChild(li);
  });
}

function showWinner(winner) {
  els.winnerCard.classList.remove("hidden");
  els.winnerName.textContent = `${winner.name} が採掘成功`;
  els.winnerDetail.textContent =
    `Nonce ${Number(winner.nonce).toLocaleString()} ／ ${Number(winner.attempts).toLocaleString()}回 ／ ${(winner.elapsedMs / 1000).toFixed(2)}秒`;
  els.winnerHash.textContent = winner.hash;
}

function join() {
  const name = els.name.value.trim();
  if (!name) {
    flash("マイナー名を入力してください。");
    return;
  }

  joined = true;
  localStorage.setItem("minerName", name);
  socket.emit("join", { name });
  els.joinCard.classList.add("hidden");

  if (currentRound?.status === "running") {
    els.mineButton.disabled = false;
    els.mineButton.textContent = "マイニングを開始";
    els.hint.textContent = "ボタンを押すと、この端末がマイナーになります。";
  } else {
    els.hint.textContent = "参加しました。司会者のスタートを待っています。";
  }
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function payloadForNonce(round, nonce) {
  // サーバーと同じキー順序
  return JSON.stringify({
    roundId: round.id,
    previousHash: round.previousHash,
    transactions: round.transactions,
    timestamp: round.timestamp,
    nonce: String(nonce)
  });
}

function targetForDifficulty(bits) {
  return 1n << BigInt(256 - bits);
}

function stopMining() {
  mining = false;
  abortToken += 1;
}

async function startMining() {
  if (!joined) {
    flash("先に名前を入力して参加してください。");
    return;
  }
  if (!currentRound || currentRound.status !== "running" || mining) return;

  mining = true;
  const token = ++abortToken;
  const roundSnapshot = JSON.parse(JSON.stringify(currentRound));
  const target = targetForDifficulty(roundSnapshot.difficultyBits);

  // 端末ごとに探索開始点をずらす
  let nonce = BigInt(Math.floor(Math.random() * 2_000_000_000));
  attempts = 0;
  startedAt = performance.now();
  lastProgressAt = startedAt;

  els.mineButton.disabled = true;
  els.mineButton.textContent = "マイニング中…";
  els.hint.textContent = "当たりハッシュを探索しています。";

  const batchSize = 60;

  while (mining && token === abortToken && currentRound?.id === roundSnapshot.id) {
    for (let i = 0; i < batchSize; i += 1) {
      const hash = await sha256Hex(payloadForNonce(roundSnapshot, nonce));
      attempts += 1;

      if (attempts % 20 === 0) {
        els.nonce.textContent = nonce.toLocaleString();
        els.attempts.textContent = attempts.toLocaleString();
        els.latestHash.textContent = hash;
      }

      if (BigInt(`0x${hash}`) < target) {
        const elapsedMs = Math.round(performance.now() - startedAt);
        mining = false;

        socket.emit("solution", {
          roundId: roundSnapshot.id,
          nonce: nonce.toString(),
          hash,
          attempts,
          elapsedMs
        });

        els.latestHash.textContent = hash;
        els.hint.textContent = "当たりを発見。サーバーが検証しています…";
        return;
      }

      nonce += 1n;
    }

    const now = performance.now();
    const elapsedSeconds = Math.max((now - startedAt) / 1000, 0.001);
    const rate = Math.round(attempts / elapsedSeconds);
    els.hashrate.textContent = `${rate.toLocaleString()} H/s`;

    if (now - lastProgressAt > 1000) {
      socket.emit("progress", { attempts });
      lastProgressAt = now;
    }

    // UIと通信を固めないため、少し制御を返す
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

els.joinButton.addEventListener("click", join);
els.name.addEventListener("keydown", (event) => {
  if (event.key === "Enter") join();
});
els.mineButton.addEventListener("click", startMining);

els.startButton?.addEventListener("click", () => {
  socket.emit("admin:start", {
    adminKey: els.adminKey.value,
    difficultyBits: Number(els.difficultyBits.value),
    transactions: els.transactionInput.value
  }, (response) => {
    flash(response.ok ? "新しいラウンドを開始しました。" : response.message);
  });
});

els.resetButton?.addEventListener("click", () => {
  socket.emit("admin:reset", {
    adminKey: els.adminKey.value
  }, (response) => {
    flash(response.ok ? "待機状態に戻しました。" : response.message);
  });
});

socket.on("connect", () => {
  els.connection.textContent = "オンライン";
  if (storedName) {
    els.name.value = storedName;
  }
});

socket.on("disconnect", () => {
  els.connection.textContent = "切断";
  stopMining();
});

socket.on("state", renderState);

socket.on("roundStarted", (round) => {
  currentRound = round;
  stopMining();
  attempts = 0;
  els.nonce.textContent = "0";
  els.attempts.textContent = "0";
  els.hashrate.textContent = "0 H/s";
  els.latestHash.textContent = "まだ計算していません";
  els.winnerCard.classList.add("hidden");

  if (joined) {
    // 司会者がスタートしたら参加端末も自動で採掘開始
    setTimeout(startMining, 350 + Math.random() * 500);
  }
});

socket.on("winner", (winner) => {
  stopMining();
  showWinner(winner);
  flash(`${winner.name} が次のブロックを掘り当てました！`);
});

socket.on("solutionRejected", (data) => {
  flash(data.message || "正解を検証できませんでした。");
});
