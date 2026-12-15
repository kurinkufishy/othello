import html from "./index.html";

// ---------- オセロのルール ----------
const DIRS = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];

function flipsOf(board, i, p) {
  if (board[i]) return [];
  const r = i >> 3, c = i & 7, o = 3 - p, out = [];
  for (const [dr, dc] of DIRS) {
    let rr = r + dr, cc = c + dc;
    const line = [];
    while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && board[rr * 8 + cc] === o) {
      line.push(rr * 8 + cc);
      rr += dr; cc += dc;
    }
    if (line.length && rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && board[rr * 8 + cc] === p) {
      out.push(...line);
    }
  }
  return out;
}

function legalMoves(board, p) {
  const res = [];
  for (let i = 0; i < 64; i++) if (!board[i] && flipsOf(board, i, p).length) res.push(i);
  return res;
}

function newBoard() {
  const b = new Array(64).fill(0);
  b[27] = 2; b[36] = 2; // 白
  b[28] = 1; b[35] = 1; // 黒
  return b;
}

// ---------- 部屋（Durable Object） ----------
export class Room {
  constructor(state, env) {
    this.sockets = new Map(); // ws -> clientId
    this.seats = { 1: null, 2: null }; // 1=黒 2=白 -> clientId
    this.resetGame();
  }

  resetGame() {
    this.board = newBoard();
    this.turn = 1;
    this.over = false;
    this.last = -1;
    this.passed = 0;
  }

  isConnected(id) {
    for (const v of this.sockets.values()) if (v === id) return true;
    return false;
  }

  roleOf(id) {
    return this.seats[1] === id ? 1 : this.seats[2] === id ? 2 : 0;
  }

  assignSeat(id) {
    if (this.roleOf(id)) return;
    for (const p of [1, 2]) {
      if (this.seats[p] === null || !this.isConnected(this.seats[p])) {
        this.seats[p] = id;
        return;
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40)
      || crypto.randomUUID();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    this.assignSeat(id);
    this.sockets.set(server, id);

    server.addEventListener("message", (ev) => this.onMessage(server, ev));
    const bye = () => {
      this.sockets.delete(server);
      this.broadcast();
    };
    server.addEventListener("close", bye);
    server.addEventListener("error", bye);

    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  onMessage(ws, ev) {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    const id = this.sockets.get(ws);
    const role = this.roleOf(id);

    if (msg.type === "move") {
      if (!role || role !== this.turn || this.over) return this.err(ws, "いまは打てないよ");
      if (!this.seats[1] || !this.seats[2]) return this.err(ws, "相手がまだいないよ");
      const i = msg.i;
      if (!Number.isInteger(i) || i < 0 || i > 63) return;
      const f = flipsOf(this.board, i, role);
      if (!f.length) return this.err(ws, "そこには置けないよ");

      this.board[i] = role;
      for (const j of f) this.board[j] = role;
      this.last = i;
      this.passed = 0;

      const next = 3 - role;
      if (legalMoves(this.board, next).length) {
        this.turn = next;
      } else if (legalMoves(this.board, role).length) {
        this.passed = next; // 相手はパス
        this.turn = role;
      } else {
        this.over = true;
      }
      this.broadcast();
    } else if (msg.type === "reset") {
      if (!role) return;
      const other = this.seats[3 - role];
      const otherGone = !other || !this.isConnected(other);
      if (!this.over && !otherGone) return this.err(ws, "対局中はリセットできないよ");
      this.resetGame();
      this.broadcast();
    }
    // "ping" は無視
  }

  err(ws, text) {
    try { ws.send(JSON.stringify({ type: "error", text })); } catch {}
  }

  broadcast() {
    const b = this.board.filter((x) => x === 1).length;
    const w = this.board.filter((x) => x === 2).length;
    const winner = this.over ? (b > w ? 1 : w > b ? 2 : 0) : -1;
    const legal = this.over ? [] : legalMoves(this.board, this.turn);
    let spectators = 0;
    for (const id of this.sockets.values()) if (!this.roleOf(id)) spectators++;

    for (const [ws, id] of this.sockets) {
      const payload = {
        type: "state",
        board: this.board,
        turn: this.turn,
        you: this.roleOf(id),
        seated: { 1: !!this.seats[1], 2: !!this.seats[2] },
        online: {
          1: !!this.seats[1] && this.isConnected(this.seats[1]),
          2: !!this.seats[2] && this.isConnected(this.seats[2]),
        },
        spectators,
        last: this.last,
        over: this.over,
        winner,
        passed: this.passed,
        legal,
        score: { 1: b, 2: w },
      };
      try { ws.send(JSON.stringify(payload)); } catch {}
    }
  }
}

// ---------- エントリポイント ----------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("WebSocket only", { status: 426 });
      }
      const room = (url.searchParams.get("room") || "")
        .toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
      if (!room) return new Response("room required", { status: 400 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
      return stub.fetch(request);
    }
    return new Response(html, {
      headers: { "content-type": "text/html;charset=utf-8", "cache-control": "no-cache" },
    });
  },
};
