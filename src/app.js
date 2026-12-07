const boardEl = document.getElementById("board");
const moveListEl = document.getElementById("moveList");
const clockWhiteEl = document.getElementById("clockWhite");
const clockBlackEl = document.getElementById("clockBlack");

const symbols = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" }
};

let board;
let turn = "w";
let selected = null;
let legalMoves = [];
let history = [];
let captured = { w: [], b: [] };
let lastMove = null;
let flipped = false;
let gameOver = false;
let whiteTime = 600;
let blackTime = 598;
let timer;
let aiTimer;
let usedAugments = { shield: false, dash: false, nova: false };
let pendingPower = null;
let shielded = new Set();
let dashPending = false;
let dashExtra = false;

function initialBoard() {
  return [
    [{c:"b",t:"r"}, {c:"b",t:"n"}, {c:"b",t:"b"}, {c:"b",t:"q"}, {c:"b",t:"k"}, {c:"b",t:"b"}, {c:"b",t:"n"}, {c:"b",t:"r"}],
    Array.from({length: 8}, () => ({c:"b",t:"p"})),
    ...Array.from({length: 4}, () => Array(8).fill(null)),
    Array.from({length: 8}, () => ({c:"w",t:"p"})),
    [{c:"w",t:"r"}, {c:"w",t:"n"}, {c:"w",t:"b"}, {c:"w",t:"q"}, {c:"w",t:"k"}, {c:"w",t:"b"}, {c:"w",t:"n"}, {c:"w",t:"r"}]
  ];
}

function resetGame() {
  board = initialBoard();
  turn = "w";
  selected = null;
  legalMoves = [];
  history = [];
  captured = { w: [], b: [] };
  lastMove = null;
  gameOver = false;
  whiteTime = 600;
  blackTime = 598;
  usedAugments = { shield: false, dash: false, nova: false };
  pendingPower = null;
  shielded = new Set();
  dashPending = false;
  dashExtra = false;
  clearInterval(timer);
  clearTimeout(aiTimer);
  timer = setInterval(tick, 1000);
  document.getElementById("aiStatus").textContent = "Rating 1600";
  render();
  updateClocks();
  moveListEl.innerHTML = `<div class="empty-moves"><span>♞</span><p>Waiting for the opening move</p></div>`;
  document.getElementById("capturedWhite").textContent = "";
  document.getElementById("capturedBlack").textContent = "";
  syncAugmentCards();
}

function inBounds(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
function enemy(piece, color) { return piece && piece.c !== color; }

function pseudoMoves(r, c) {
  const piece = board[r][c];
  if (!piece) return [];
  const moves = [];
  const add = (nr, nc) => {
    if (!inBounds(nr, nc)) return false;
    if (!board[nr][nc]) { moves.push([nr,nc]); return true; }
    if (enemy(board[nr][nc], piece.c)) moves.push([nr,nc]);
    return false;
  };

  if (piece.t === "p") {
    const dir = piece.c === "w" ? -1 : 1;
    if (inBounds(r + dir, c) && !board[r + dir][c]) {
      moves.push([r + dir, c]);
      const start = piece.c === "w" ? 6 : 1;
      if (r === start && !board[r + 2 * dir][c]) moves.push([r + 2 * dir, c]);
    }
    for (const dc of [-1, 1]) {
      if (inBounds(r + dir, c + dc) && enemy(board[r + dir][c + dc], piece.c)) {
        moves.push([r + dir, c + dc]);
      }
    }
  } else if (piece.t === "n") {
    for (const [dr,dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) add(r+dr,c+dc);
  } else if (piece.t === "b" || piece.t === "r" || piece.t === "q") {
    const dirs = piece.t === "b" ? [[-1,-1],[-1,1],[1,-1],[1,1]]
      : piece.t === "r" ? [[-1,0],[1,0],[0,-1],[0,1]]
      : [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]];
    for (const [dr,dc] of dirs) {
      let nr=r+dr, nc=c+dc;
      while (inBounds(nr,nc) && add(nr,nc)) { nr+=dr; nc+=dc; }
    }
  } else if (piece.t === "k") {
    for (let dr=-1; dr<=1; dr++) for (let dc=-1; dc<=1; dc++) if (dr || dc) add(r+dr,c+dc);
  }
  return moves;
}

function findKing(color) {
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    if (board[r][c]?.c === color && board[r][c]?.t === "k") return [r,c];
  }
  return null;
}

function isInCheck(color) {
  const king = findKing(color);
  if (!king) return true;
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    if (board[r][c]?.c !== color && board[r][c]?.c) {
      if (pseudoMoves(r,c).some(([mr,mc]) => mr === king[0] && mc === king[1])) return true;
    }
  }
  return false;
}

function legalMovesFrom(r,c) {
  const piece = board[r][c];
  if (!piece) return [];
  return pseudoMoves(r,c).filter(([mr,mc]) => {
    const from = board[r][c], target = board[mr][mc];
    board[r][c] = null;
    board[mr][mc] = from;
    const safe = !isInCheck(piece.c);
    board[r][c] = from;
    board[mr][mc] = target;
    return safe;
  });
}

function allLegalMoves(color) {
  const moves = [];
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    if (board[r][c]?.c !== color) continue;
    for (const [mr,mc] of legalMovesFrom(r,c)) {
      moves.push({from:[r,c],to:[mr,mc]});
    }
  }
  return moves;
}

function applySearchMove(move) {
  const [r,c] = move.from, [mr,mc] = move.to;
  const piece = board[r][c], capturedPiece = board[mr][mc];
  board[r][c] = null;
  board[mr][mc] = piece.t === "p" && (mr === 0 || mr === 7) ? {...piece,t:"q"} : piece;
  return {from:[r,c],to:[mr,mc],piece,capturedPiece};
}

function undoSearchMove(move) {
  board[move.from[0]][move.from[1]] = move.piece;
  board[move.to[0]][move.to[1]] = move.capturedPiece;
}

function evaluatePosition() {
  const values = {p:100,n:320,b:330,r:500,q:900,k:0};
  let score = 0;
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    const piece = board[r][c];
    if (!piece) continue;
    const advance = piece.t === "p" ? (piece.c === "w" ? 6-r : r-1) * 7 : 0;
    const center = 7 - (Math.abs(3.5-r) + Math.abs(3.5-c));
    const positional = advance + (piece.t === "n" || piece.t === "b" ? center * 4 : 0);
    score += (piece.c === "w" ? 1 : -1) * (values[piece.t] + positional);
  }
  return score;
}

function search(depth, alpha, beta, color) {
  if (depth === 0) return evaluatePosition();
  const moves = allLegalMoves(color);
  if (!moves.length) {
    if (!isInCheck(color)) return 0;
    return color === "w" ? -100000 - depth : 100000 + depth;
  }

  const maximizing = color === "w";
  let best = maximizing ? -Infinity : Infinity;
  for (const move of moves) {
    const applied = applySearchMove(move);
    const score = search(depth-1,alpha,beta,color === "w" ? "b" : "w");
    undoSearchMove(applied);
    best = maximizing ? Math.max(best,score) : Math.min(best,score);
    if (maximizing) alpha = Math.max(alpha,best);
    else beta = Math.min(beta,best);
    if (beta <= alpha) break;
  }
  return best;
}

function chooseAiMove() {
  const moves = allLegalMoves("b");
  if (!moves.length) return null;
  let bestScore = Infinity;
  let bestMoves = [];
  for (const move of moves) {
    const applied = applySearchMove(move);
    const score = search(2,-Infinity,Infinity,"w");
    undoSearchMove(applied);
    if (score < bestScore) {
      bestScore = score;
      bestMoves = [move];
    } else if (score === bestScore) {
      bestMoves.push(move);
    }
  }
  return bestMoves[Math.floor(Math.random()*bestMoves.length)];
}

function scheduleAiMove() {
  document.getElementById("aiStatus").textContent = "Thinking…";
  aiTimer = setTimeout(() => {
    if (gameOver || turn !== "b") return;
    const move = chooseAiMove();
    if (move) makeMove(move.from,move.to);
  }, 350);
}

function moveName(from, to, piece) {
  const files = "abcdefgh";
  const capture = board[to[0]][to[1]] ? "x" : "";
  const prefix = piece.t === "p" ? (capture ? files[from[1]] : "") : piece.t.toUpperCase();
  const file = files[to[1]];
  const rank = 8 - to[0];
  return `${prefix}${capture}${file}${rank}`;
}

function makeMove(from, to) {
  const [r,c] = from, [mr,mc] = to;
  const piece = board[r][c];
  const target = board[mr][mc];
  const san = moveName(from,to,piece);

  if (target && piece.c !== target.c && shielded.has(`${mr},${mc}`)) {
    shielded.delete(`${mr},${mc}`);
    showToast("Shield blocked the capture");
    render();
    return false;
  }

  if (target) captured[piece.c].push(target);
  board[mr][mc] = piece;
  board[r][c] = null;
  if (piece.t === "p" && (mr === 0 || mr === 7)) board[mr][mc] = {...piece,t:"q"};
  shielded.delete(`${r},${c}`);

  history.push({from:[r,c], to:[mr,mc], san, piece:{...piece}, captured:target ? {...target}:null});
  lastMove = {from:[r,c],to:[mr,mc]};
  selected = null;
  legalMoves = [];
  if (dashPending) {
    dashPending = false;
    dashExtra = true;
  } else if (dashExtra) {
    dashExtra = false;
    turn = "b";
  } else {
    turn = turn === "w" ? "b" : "w";
  }

  const nextMoves = allLegalMoves(turn);
  if (!nextMoves.length) {
    gameOver = true;
    clearInterval(timer);
    if (isInCheck(turn)) {
      showToast(turn === "w" ? "Checkmate — Black wins" : "Checkmate — White wins");
    } else {
      showToast("Draw — stalemate");
    }
  }
  render();
  renderMoves();
  updateCaptured();
  updateActiveClock();
  if (turn === "w") document.getElementById("aiStatus").textContent = "Rating 1600";
  if (!gameOver && turn === "b") scheduleAiMove();
}

function undoMove() {
  if (!history.length) return;
  clearTimeout(aiTimer);
  const movesToUndo = history.at(-1).piece.c === "b" ? 2 : 1;
  for (let i=0;i<movesToUndo && history.length;i++) {
    const move = history.pop();
    board[move.from[0]][move.from[1]] = move.piece;
    board[move.to[0]][move.to[1]] = move.captured;
    if (move.captured) captured[move.piece.c].pop();
  }
  turn = "w";
  pendingPower = null;
  dashPending = false;
  dashExtra = false;
  lastMove = history.length ? {from:history.at(-1).from,to:history.at(-1).to} : null;
  gameOver = false;
  clearInterval(timer);
  timer = setInterval(tick,1000);
  document.getElementById("aiStatus").textContent = "Rating 1600";
  render();
  renderMoves();
  updateCaptured();
  updateActiveClock();
}

function coordinateLabel(r,c) {
  if (flipped) return {rank: r === 7 ? "1" : String(8-r), file: "abcdefgh"[7-c]};
  return {rank: r === 7 ? "1" : String(8-r), file: "abcdefgh"[c]};
}

function render() {
  boardEl.innerHTML = "";
  const inCheck = isInCheck(turn);
  const king = inCheck ? findKing(turn) : null;
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    const displayR = flipped ? 7-r : r;
    const displayC = flipped ? 7-c : c;
    const square = document.createElement("button");
    const isLight = (displayR + displayC) % 2 === 0;
    square.className = `square ${isLight ? "light":"dark"}`;
    square.dataset.row = displayR;
    square.dataset.col = displayC;

    if (lastMove && ((lastMove.from[0]===displayR && lastMove.from[1]===displayC)||(lastMove.to[0]===displayR && lastMove.to[1]===displayC))) {
      square.classList.add(isLight ? "last-light":"last-dark");
    }
    if (selected && selected[0]===displayR && selected[1]===displayC) square.classList.add("selected");
    if (shielded.has(`${displayR},${displayC}`)) square.classList.add("shielded");
    if (legalMoves.some(([lr,lc])=>lr===displayR&&lc===displayC)) {
      square.classList.add("legal");
      if (board[displayR][displayC]) square.classList.add("has-piece");
    }
    if (king && king[0]===displayR && king[1]===displayC) square.classList.add("check");

    const piece = board[displayR][displayC];
    if (piece) {
      const span = document.createElement("span");
      span.className = `piece ${piece.c==="w"?"white":"black"}`;
      span.textContent = symbols[piece.c][piece.t];
      square.appendChild(span);
    }

    const labelR = flipped ? r : r;
    const labelC = flipped ? c : c;
    if (labelC === (flipped ? 7 : 0)) {
      const rank = document.createElement("span");
      rank.className = "coordinate rank";
      rank.textContent = 8-labelR;
      square.appendChild(rank);
    }
    if (labelR === (flipped ? 0 : 7)) {
      const file = document.createElement("span");
      file.className = "coordinate file";
      file.textContent = "abcdefgh"[labelC];
      square.appendChild(file);
    }

    square.addEventListener("click", () => onSquare(displayR,displayC));
    boardEl.appendChild(square);
  }
}

function onSquare(r,c) {
  if (gameOver) return;
  const piece = board[r][c];

  if (pendingPower) {
    if (pendingPower === "shield" && piece?.c === "w") {
      shielded.add(`${r},${c}`);
      usedAugments.shield = true;
      pendingPower = null;
      showToast("Shield placed");
      syncAugmentCards();
      render();
      return;
    }
    if (pendingPower === "nova" && piece?.c === "b") {
      const adjacentToWhite = [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]
        .some(([dr,dc]) => board[r+dr]?.[c+dc]?.c === "w");
      if (adjacentToWhite) {
        board[r][c] = null;
        usedAugments.nova = true;
        pendingPower = null;
        showToast("Nova removed an enemy piece");
        syncAugmentCards();
        render();
        return;
      }
      showToast("Nova requires an enemy beside your piece");
      return;
    }
  }

  if (selected) {
    if (legalMoves.some(([lr,lc])=>lr===r&&lc===c)) {
      makeMove(selected,[r,c]);
      return;
    }
    if (piece?.c === turn) {
      selected = [r,c];
      legalMoves = legalMovesFrom(r,c);
      render();
      return;
    }
    selected = null;
    legalMoves = [];
  } else if (piece?.c === turn) {
    selected = [r,c];
    legalMoves = legalMovesFrom(r,c);
  }
  render();
}

function renderMoves() {
  if (!history.length) {
    moveListEl.innerHTML = `<div class="empty-moves"><span>♞</span><p>Waiting for the opening move</p></div>`;
    return;
  }
  let html = "";
  for (let i=0;i<history.length;i+=2) {
    const white = history[i]?.san || "";
    const black = history[i+1]?.san || "";
    html += `<div class="move-row"><span class="move-num">${i/2+1}</span><span class="move-san">${white}</span><span class="move-san">${black}</span></div>`;
  }
  moveListEl.innerHTML = html;
  moveListEl.scrollTop = moveListEl.scrollHeight;
}

function updateCaptured() {
  document.getElementById("capturedBlack").textContent = captured.b.map(p=>symbols[p.c][p.t]).join("");
  document.getElementById("capturedWhite").textContent = captured.w.map(p=>symbols[p.c][p.t]).join("");
}

function formatTime(seconds) {
  return `${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;
}

function updateClocks() {
  clockWhiteEl.textContent = formatTime(whiteTime);
  clockBlackEl.textContent = formatTime(blackTime);
  updateActiveClock();
}

function updateActiveClock() {
  clockWhiteEl.classList.toggle("active",turn==="w");
  clockBlackEl.classList.toggle("active",turn==="b");
}

function tick() {
  if (gameOver) return;
  if (turn==="w") whiteTime--; else blackTime--;
  if (whiteTime <= 0 || blackTime <= 0) {
    gameOver = true;
    clearInterval(timer);
    showToast(whiteTime <= 0 ? "Black wins on time" : "White wins on time");
  }
  updateClocks();
}

let toastTimer;
function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>toast.classList.remove("show"),2400);
}

function syncAugmentCards() {
  document.querySelectorAll(".augment-card").forEach(card=>{
    const power = card.dataset.power;
    card.classList.toggle("used", usedAugments[power]);
    card.classList.toggle("active", pendingPower === power || (power === "dash" && dashPending));
    card.disabled = usedAugments[power];
  });
}

document.querySelectorAll(".augment-card").forEach(card=>{
  card.addEventListener("click",()=>{
    const power = card.dataset.power;
    if (usedAugments[power] || turn !== "w" || gameOver) return;
    if (power === "dash") {
      usedAugments.dash = true;
      dashPending = true;
      pendingPower = null;
      showToast("Dash ready — make two moves");
    } else {
      pendingPower = pendingPower === power ? null : power;
      showToast(power === "shield" ? "Select one of your pieces" : "Select an adjacent enemy piece");
    }
    syncAugmentCards();
  });
});

document.getElementById("rotateButton").addEventListener("click",()=>{flipped=!flipped;render();});
document.getElementById("undoButton").addEventListener("click",undoMove);
document.getElementById("drawButton").addEventListener("click",()=>showToast("Draw offer sent"));
document.getElementById("resignButton").addEventListener("click",()=>{
  if (gameOver) { resetGame(); return; }
  gameOver=true;
  clearInterval(timer);
  clearTimeout(aiTimer);
  showToast("You resigned");
});

document.querySelectorAll(".nav-item").forEach(button=>{
  button.addEventListener("click",()=>{
    document.querySelectorAll(".nav-item").forEach(item=>item.classList.remove("active"));
    button.classList.add("active");
  });
});

resetGame();
