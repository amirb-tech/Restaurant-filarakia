import type { LiveState } from "@/lib/types";

/** Draws the office. Where people sit, wait and meet follows the recorded state of each agent; only the breaks of idle agents are made up. */
export interface OfficeAgent { id: string; name: string; job: string; url: string | null; brain: boolean; dept: string | null; color: string; state: LiveState; task: string | null }
/** A task one agent really handed to another. */
export interface Handover { id: string; from: string; to: string; title: string }
export interface OfficeData { agents: OfficeAgent[]; handovers: Handover[]; paused: boolean; hour: number }

type Pt = { x: number; y: number };
type Spot = Pt & { face: number; sit?: boolean };
type Zone = { title: string; color: string; ids: string[]; brain?: boolean; x: number; y: number; w: number; h: number; cols: number; cell: number };
type Thing = { y: number; draw: () => void };
type Doing = "seat" | "wait" | "break" | "chat" | "visit";
interface Person extends Pt { a: OfficeAgent; seat: Spot; path: Pt[]; doing: Doing; until: number; face: number; step: number; with?: string; note?: string; spot?: Spot; seed: number }

const CELL = 12, INK = "#eef0f2", FONT = '"Instrument Sans Variable", system-ui, sans-serif';
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const mix = (c: string, pct: number, into: string) => `color-mix(in oklab, ${c} ${pct}%, ${into})`;

export class Office {
  private ctx: CanvasRenderingContext2D; private base = document.createElement("canvas");
  private W = 0; private H = 0; private s = 1; private dpr = 1; private wall = 0;
  private zones: Zone[] = []; private desks = new Map<string, Pt & { w: number }>(); private lounge = { x: 0, y: 0, w: 0, h: 0 };
  private spots: Spot[] = []; private meets: [Spot, Spot][] = []; private door: Pt = { x: 0, y: 0 }; private fixed: Thing[] = [];
  private grid = new Uint8Array(0); private gw = 0; private gh = 0;
  private people = new Map<string, Person>(); private faces = new Map<string, HTMLImageElement>(); private met = new Set<string>();
  private raf = 0; private last = 0; private t = 0; private shape = "";
  private mouse: Pt | null = null; focus: string | null = null; moving = true;

  constructor(private canvas: HTMLCanvasElement, private data: OfficeData, private onHover: (id: string | null, x: number, y: number) => void) { this.ctx = canvas.getContext("2d")!; }

  resize(width: number) { if (width > 0 && Math.round(width) !== this.W) { this.W = Math.round(width); this.layout(); this.kick(); } }
  update(d: OfficeData) {
    this.data = d;
    const shape = d.agents.map((a) => `${a.id}:${a.dept}`).join();
    if (shape !== this.shape && this.W) this.layout();
    else { this.sync(); if (this.W) this.paintBase(); }
    this.kick();
  }
  setMoving(on: boolean) { this.moving = on; if (!on) for (const p of this.people.values()) this.snap(p); this.last = 0; this.kick(); }
  point(p: Pt | null) { this.mouse = p; if (!this.raf) this.kick(); }
  hit(): string | null { return this.mouse ? this.at(this.mouse) : null; }
  play() { this.last = 0; this.kick(); }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }
  private kick() { if (!this.raf) this.raf = requestAnimationFrame(this.frame); }

  // ---- Floor plan ----
  private layout() {
    const { agents } = this.data; this.shape = agents.map((a) => `${a.id}:${a.dept}`).join();
    const W = this.W, s = (this.s = W < 640 ? 0.8 : W < 1000 ? 0.9 : 1), M = 14 * s, gap = 16 * s, cellMin = 78 * s, pad = 12 * s, row = 102 * s, head = 74 * s;
    this.wall = 84 * s;
    const groups = new Map<string, OfficeAgent[]>();
    for (const a of agents) { const k = a.brain ? "\0" : a.dept ?? "No department"; groups.set(k, [...(groups.get(k) ?? []), a]); }
    const fit = Math.max(1, Math.floor((W - 2 * M - 2 * pad) / cellMin));
    const zones: Zone[] = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => {
      const cols = Math.min(fit, v.length <= 2 ? v.length : v.length <= 12 ? Math.ceil(v.length / 2) : Math.ceil(v.length / 3)), brain = k === "\0";
      return { title: brain ? v[0].name : k, color: brain ? "#22d3ee" : v[0].color, ids: v.map((a) => a.id), brain, cols, cell: brain ? 112 * s : cellMin, x: 0, y: 0, w: 0, h: head + Math.ceil(v.length / cols) * row - 46 * s };
    });
    const pack = (limit: number) => { const out: Zone[][] = []; let used = Infinity; for (const z of zones) { const w = z.cols * z.cell + 2 * pad; if (used + gap + w > limit) { out.push([]); used = -gap; } out.at(-1)!.push(z); used += gap + w; } return out; };
    // As few rows as possible, then as even as possible, so no department sits alone on a wide floor
    let shelves = pack(W - 2 * M); for (let l = W - 2 * M - 20; l > 0; l -= 20) { const next = pack(l); if (next.length > shelves.length || next.some((sh) => sh.length === 1 && sh[0].cols * sh[0].cell + 2 * pad > l)) break; shelves = next; }
    let y = this.wall + 30 * s;
    for (const sh of shelves) {
      const room = W - 2 * M - gap * (sh.length - 1) - sh.reduce((n, z) => n + z.cols * z.cell + 2 * pad, 0), cols = sh.reduce((n, z) => n + z.cols, 0), h = Math.max(...sh.map((z) => z.h));
      let x = M;
      for (const z of sh) { z.cell += Math.max(0, room) / cols; z.x = x; z.y = y; z.w = z.cols * z.cell + 2 * pad; z.h = h; x += z.w + gap; }
      y += h + 24 * s;
    }
    this.zones = zones; this.lounge = { x: M, y, w: W - 2 * M, h: 112 * s }; this.H = Math.round(y + 112 * s + M);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.base]) { c.width = W * this.dpr; c.height = this.H * this.dpr; }
    this.canvas.style.height = `${this.H}px`;

    this.gw = Math.ceil(W / CELL); this.gh = Math.ceil(this.H / CELL); this.grid = new Uint8Array(this.gw * this.gh);
    this.block(0, 0, W, this.wall + 4); this.block(0, this.H - 6, W, 6);
    this.desks.clear();
    for (const z of zones) z.ids.forEach((id, i) => {
      const r = Math.floor(i / z.cols), inRow = Math.min(z.cols, z.ids.length - r * z.cols), rows = Math.ceil(z.ids.length / z.cols);
      const x = z.x + z.w / 2 + ((i % z.cols) - (inRow - 1) / 2) * z.cell, dy = z.y + head + r * row + (z.h - head - rows * row + 46 * s) / 2 - 2 * s, w = (z.brain ? 88 : 66) * s;
      this.desks.set(id, { x, y: dy, w }); this.block(x - w / 2, dy + 4, w, 26 * s);
    });
    this.furnish(); this.sync(true); this.paintBase();
  }
  private furnish() {
    const { s, W } = this, L = this.lounge, my = L.y + L.h * 0.56; this.fixed = []; this.spots = []; this.meets = [];
    const add = (y: number, draw: () => void) => this.fixed.push({ y, draw });
    this.door = { x: W - 46 * s, y: this.wall + 20 * s };
    // Coffee bar
    const cx = L.x + 58 * s; add(my + 12 * s, () => this.bar(cx, my + 12 * s)); this.block(cx - 46 * s, my - 14 * s, 92 * s, 26 * s);
    this.spots.push({ x: cx - 22 * s, y: my + 34 * s, face: 1 }, { x: cx + 22 * s, y: my + 34 * s, face: -1 });
    // Sofas and standing tables, as many as fit
    let x = cx + 128 * s; const end = L.x + L.w - 78 * s;
    for (let i = 0; x + 40 * s < end; i++) {
      const at = x;
      if (i % 2 === 0) {
        add(my + 14 * s, () => this.sofa(at, my + 14 * s)); this.block(at - 48 * s, my - 14 * s, 96 * s, 26 * s);
        this.spots.push({ x: at - 20 * s, y: my + 15 * s, face: 1, sit: true }, { x: at + 20 * s, y: my + 15 * s, face: -1, sit: true }); x += 122 * s;
      } else {
        add(my + 16 * s, () => this.table(at, my + 16 * s)); this.block(at - 16 * s, my - 2 * s, 32 * s, 18 * s);
        this.meets.push([{ x: at - 32 * s, y: my + 18 * s, face: 1 }, { x: at + 32 * s, y: my + 18 * s, face: -1 }]); x += 142 * s;
      }
    }
    const px = L.x + L.w - 40 * s; add(my + 20 * s, () => this.plant(px, my + 20 * s, 1.25)); this.block(px - 12 * s, my + 4 * s, 24 * s, 16 * s);
    for (let wx = 90 * s; wx < W - 150 * s; wx += 176 * s) this.spots.push({ x: wx, y: this.wall + 18 * s, face: 1 });
    if (!this.meets.length) this.meets.push([{ x: W / 2 - 18 * s, y: this.wall + 20 * s, face: 1 }, { x: W / 2 + 18 * s, y: this.wall + 20 * s, face: -1 }]);
  }
  private block(x: number, y: number, w: number, h: number) { for (let j = Math.floor(y / CELL); j <= Math.floor((y + h - 1) / CELL); j++) for (let i = Math.floor(x / CELL); i <= Math.floor((x + w - 1) / CELL); i++) if (i >= 0 && j >= 0 && i < this.gw && j < this.gh) this.grid[j * this.gw + i] = 1; }

  // ---- People ----
  private sync(moved = false) {
    const seen = new Set<string>();
    this.data.agents.forEach((a, i) => {
      seen.add(a.id); const d = this.desks.get(a.id); if (!d) return;
      const seat: Spot = { x: d.x, y: d.y - 4, face: 1, sit: true };
      let p = this.people.get(a.id);
      if (!p) { p = { a, seat, x: seat.x, y: seat.y, path: [], doing: "seat", until: this.t + rand(0.5, 4) + i * 0.35, face: 1, step: 0, seed: Math.random() * 10 }; this.people.set(a.id, p); this.face(a.url); }
      const was = p.a.state; p.a = a; p.seat = seat; this.face(a.url);
      if (moved) this.snap(p);
      if (was !== a.state || moved) { if (this.fixedPlace(p) || was !== a.state) this.leave(p); this.settle(p); }
    });
    for (const id of this.people.keys()) if (!seen.has(id)) { const p = this.people.get(id)!; this.leave(p); this.people.delete(id); }
    if (this.data.paused) for (const p of this.people.values()) if (p.doing !== "seat") { this.leave(p); this.go(p, "seat", p.seat); }
  }
  /** Working, paused and waiting agents have one place to be. Only idle ones move about. */
  private fixedPlace(p: Person) { return this.data.paused || p.a.state !== "idle"; }
  private settle(p: Person) {
    if (p.a.state === "waiting_approval" && !this.data.paused) { const taken = [...this.people.values()].filter((q) => q !== p && q.doing === "wait").map((q) => q.spot?.x), room = Math.max(1, Math.floor((this.W - 80 * this.s) / (64 * this.s))); let n = 0, x = 0; do x = this.door.x - (34 + (n % room) * 64) * this.s; while (taken.includes(x) && ++n < room); this.go(p, "wait", { x, y: this.door.y + 2, face: 1 }); }
    else if (this.fixedPlace(p) && p.doing !== "seat") this.go(p, "seat", p.seat);
  }
  private snap(p: Person) {
    this.leave(p); p.path = []; p.doing = "seat"; p.x = p.seat.x; p.y = p.seat.y; p.face = 1; p.until = this.t + rand(2, 9);
    if (p.a.state === "waiting_approval" && !this.data.paused) { this.settle(p); const e = p.path.at(-1); if (e) { p.x = e.x; p.y = e.y; } p.path = []; }
  }
  private leave(p: Person) {
    if (p.with) { const q = this.people.get(p.with); p.with = undefined; if (q?.with === p.a.id) { q.with = undefined; q.note = undefined; q.until = this.t; } }
    p.spot = undefined; p.note = undefined;
  }
  private go(p: Person, doing: Doing, to: Spot) { p.doing = doing; p.spot = to; p.path = this.route(p, to); p.until = Infinity; }
  private free = (p: Person) => p.a.state === "idle" && p.doing === "seat" && !p.path.length && !p.with;
  private decide(p: Person) {
    this.leave(p);
    if (this.fixedPlace(p)) { p.until = Infinity; return this.settle(p); }
    const all = [...this.people.values()];
    if (p.doing !== "seat" && Math.random() < 0.6) return this.go(p, "seat", p.seat);
    if (all.filter((q) => q.a.state === "idle" && q.doing !== "seat").length > Math.max(3, all.length * 0.55)) { if (p.doing !== "seat") this.go(p, "seat", p.seat); else p.until = this.t + rand(4, 10); return; }
    if (Math.random() < 0.45) {
      const q = all.filter((o) => o !== p && this.free(o)).sort(() => Math.random() - 0.5)[0], m = this.meets.filter((x) => !all.some((o) => x.includes(o.spot!)))[0];
      if (q && m) { p.with = q.a.id; q.with = p.a.id; this.go(p, "chat", m[0]); this.go(q, "chat", m[1]); return; }
    }
    const open = this.spots.filter((x) => !all.some((o) => o.spot === x)), to = open[Math.floor(Math.random() * open.length)];
    if (to) this.go(p, "break", to); else p.until = this.t + 5;
  }
  private meetings() {
    for (const h of this.data.handovers) {
      if (this.met.has(h.id)) continue;
      const a = this.people.get(h.from), b = this.people.get(h.to);
      if (a?.doing === "visit") continue; // one at a time
      this.met.add(h.id); if (!a || !b || this.data.paused || a.a.state === "paused" || a.a.state === "waiting_approval") continue;
      this.leave(a); this.go(a, "visit", { x: b.seat.x - 38 * this.s, y: b.seat.y, face: 1 }); a.note = h.title;
      if (this.free(b)) b.until = this.t + 16;
    }
  }
  private step(p: Person, dt: number) {
    if (p.path.length) {
      const n = p.path[0], dx = n.x - p.x, dy = n.y - p.y, d = Math.hypot(dx, dy), v = 62 * this.s * dt;
      if (Math.abs(dx) > 2) p.face = Math.sign(dx);
      if (d <= v) { p.x = n.x; p.y = n.y; p.path.shift(); if (!p.path.length) { p.face = p.spot?.face ?? 1; p.step = 0; p.until = p.doing === "visit" ? this.t + 8 : this.fixedPlace(p) ? Infinity : this.t + (p.doing === "seat" ? rand(8, 26) : rand(9, 18)); if (p.doing === "chat") { const q = this.people.get(p.with ?? ""); if (q) q.until = p.until; } } }
      else { p.x += (dx / d) * v; p.y += (dy / d) * v; p.step += dt * 9; }
    } else if (this.t > p.until || (p.until === Infinity && !this.fixedPlace(p))) this.decide(p);
  }
  private route(from: Pt, to: Pt): Pt[] {
    const { gw, gh, grid } = this, id = (q: Pt) => Math.min(gh - 1, Math.max(0, Math.floor(q.y / CELL))) * gw + Math.min(gw - 1, Math.max(0, Math.floor(q.x / CELL))), a = id(from), b = id(to);
    const prev = new Int32Array(gw * gh).fill(-1), queue = [a]; prev[a] = a;
    for (let k = 0; k < queue.length && prev[b] < 0; k++) {
      const c = queue[k], x = c % gw, y = (c / gw) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = x + dx, ny = y + dy, n = ny * gw + nx;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh || prev[n] >= 0 || (grid[n] && n !== b) || (dx && dy && (grid[y * gw + nx] || grid[ny * gw + x]))) continue;
        prev[n] = c; queue.push(n);
      }
    }
    if (prev[b] < 0) return [{ x: to.x, y: to.y }];
    const cells: Pt[] = []; for (let c = b; c !== a; c = prev[c]) cells.unshift({ x: (c % gw) * CELL + CELL / 2, y: ((c / gw) | 0) * CELL + CELL / 2 });
    cells[cells.length - 1] = { x: to.x, y: to.y };
    const clear = (p: Pt, q: Pt) => { const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 5); for (let i = 1; i < n; i++) { const c = id({ x: p.x + ((q.x - p.x) * i) / n, y: p.y + ((q.y - p.y) * i) / n }); if (grid[c] && c !== b && c !== a) return false; } return true; };
    const out: Pt[] = []; let at: Pt = from;
    for (let i = 0; i < cells.length; ) { let j = i; while (j + 1 < cells.length && clear(at, cells[j + 1])) j++; at = cells[j]; out.push(at); i = j + 1; }
    return out;
  }
  private at(m: Pt) { const h = 46 * this.s; return [...this.people.values()].filter((p) => Math.abs(p.x - m.x) < 24 * this.s && m.y < p.y + 32 * this.s && m.y > p.y - h - 14 * this.s).sort((a, b) => Math.abs(a.x - m.x) - Math.abs(b.x - m.x))[0]?.a.id ?? null; }
  private face(url: string | null) {
    if (!url || this.faces.has(url)) return;
    const im = new Image(); im.src = url.replace(/^\/avatars\/(\d+\.webp)$/, "/avatars/cut/$1"); im.onload = () => this.kick(); this.faces.set(url, im);
  }

  // ---- Drawing ----
  private frame = (now: number) => {
    this.raf = 0; const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0; this.last = now;
    if (this.moving) { this.t += dt; this.meetings(); for (const p of this.people.values()) this.step(p, dt); }
    this.draw(); if (this.moving) this.kick();
  };
  private draw() {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(this.base, 0, 0); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const hover = this.focus ?? this.hit(), list: Thing[] = [...this.fixed];
    for (const [id, d] of this.desks) list.push({ y: d.y + 30 * this.s, draw: () => this.desk(id, d) });
    for (const p of this.people.values()) list.push({ y: p.y + (p.spot?.sit && !p.path.length && p.doing === "break" ? 1 : 0), draw: () => this.person(p, p.a.id === hover) });
    list.sort((a, b) => a.y - b.y).forEach((x) => x.draw());
    if (this.data.paused) { c.fillStyle = "rgba(8,9,11,.5)"; c.fillRect(0, 0, this.W, this.H); }
    for (const p of [...this.people.values()].sort((a, b) => a.y - b.y)) this.bubble(p);
    const p = hover ? this.people.get(hover) : undefined; this.canvas.style.cursor = this.hit() ? "pointer" : "";
    this.onHover(p ? p.a.id : null, p?.x ?? 0, (p?.y ?? 0) - 56 * this.s);
  }
  private box(x: number, y: number, w: number, h: number, r: number, fill: string, c = this.ctx) { c.fillStyle = fill; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }
  private label(text: string, x: number, y: number, size: number, color: string, max: number, c = this.ctx, weight = 500) {
    c.font = `${weight} ${size}px ${FONT}`; c.fillStyle = color; c.textAlign = "center"; c.textBaseline = "middle";
    let t = text; if (c.measureText(t).width > max) { while (t.length > 1 && c.measureText(t + "…").width > max) t = t.slice(0, -1); t = t.trimEnd() + "…"; }
    c.fillText(t, x, y); return c.measureText(t).width;
  }
  private paintBase() {
    const c = this.base.getContext("2d")!, { W, H, s, wall } = this; c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = "#24211f"; c.fillRect(0, 0, W, H);
    for (let y = wall, r = 0; y < H; y += 18 * s, r++) { c.fillStyle = r % 2 ? "#272421" : "#22201e"; c.fillRect(0, y, W, 18 * s); c.fillStyle = "#1b1917"; for (let x = (r * 67) % 150; x < W; x += 150 * s) c.fillRect(x, y, 1, 18 * s); }
    // Wall with windows onto the time of day where the organization is
    c.fillStyle = "#31353d"; c.fillRect(0, 0, W, wall); c.fillStyle = "#3d424c"; c.fillRect(0, wall - 7 * s, W, 7 * s);
    const h = this.data.hour, sky = h < 6 || h >= 21 ? ["#0b1230", "#1c2a57"] : h < 8 ? ["#4a4f86", "#f0a07a"] : h < 17 ? ["#6db3ea", "#c8e6f7"] : ["#39407a", "#ee8a5c"], night = h < 7 || h >= 18;
    for (let wx = 90 * s, k = 0; wx < W - 150 * s; wx += 176 * s, k++) {
      const x = wx - 56 * s, y = 13 * s, w = 112 * s, wh = 50 * s, g = c.createLinearGradient(0, y, 0, y + wh); g.addColorStop(0, sky[0]); g.addColorStop(1, sky[1]);
      this.box(x - 3, y - 3, w + 6, wh + 6, 4, "#1d2025", c); c.save(); c.beginPath(); c.rect(x, y, w, wh); c.clip(); c.fillStyle = g; c.fillRect(x, y, w, wh);
      for (let i = 0; i < 7; i++) { const bw = 17 * s, bh = (12 + ((k * 7 + i * 13) % 22)) * s, bx = x + i * bw; c.fillStyle = night ? "#10162c" : "#7d97ad"; c.fillRect(bx, y + wh - bh, bw - 1, bh); if (night) { c.fillStyle = "#f5cf7a"; for (let q = 0; q < 3; q++) if ((k + i + q) % 2) c.fillRect(bx + (3 + q * 4) * s, y + wh - bh + (4 + ((i + q) % 3) * 4) * s, 2 * s, 2 * s); } }
      c.restore(); c.fillStyle = "#1d2025"; c.fillRect(wx - 1, y, 2, wh);
      const l = c.createLinearGradient(0, wall, 0, wall + 90 * s); l.addColorStop(0, night ? "rgba(120,150,255,.07)" : "rgba(255,236,200,.12)"); l.addColorStop(1, "transparent"); c.fillStyle = l; c.beginPath(); c.moveTo(x, wall); c.lineTo(x + w, wall); c.lineTo(x + w + 24 * s, wall + 90 * s); c.lineTo(x + 24 * s, wall + 90 * s); c.fill();
    }
    const dx = W - 74 * s; this.box(dx - 4 * s, 10 * s, 60 * s, wall - 10 * s, 3, "#1d2025", c); this.box(dx, 14 * s, 52 * s, wall - 14 * s, 2, "#6d4a30", c); this.box(dx + 6 * s, 36 * s, 40 * s, wall - 46 * s, 2, "#5d3e27", c); this.box(dx + 9 * s, 19 * s, 34 * s, 13 * s, 2, "#d8b36a", c); this.label("CEO", dx + 26 * s, 26 * s, 9 * s, "#2b1c0c", 32 * s, c, 700); c.fillStyle = "#d8b36a"; c.beginPath(); c.arc(dx + 44 * s, 56 * s, 2 * s, 0, 7); c.fill();
    for (const z of this.zones) { this.box(z.x, z.y, z.w, z.h, 8 * s, mix(z.color, 24, "#23211f"), c); c.strokeStyle = mix(z.color, 46, "#23211f"); c.lineWidth = 1.5; c.beginPath(); c.roundRect(z.x + 4, z.y + 4, z.w - 8, z.h - 8, 6 * s); c.stroke(); this.label(z.title, z.x + z.w / 2, z.y + z.h - 11 * s, 11 * s, mix(z.color, 55, "white"), z.w - 20, c, 600); }
    const L = this.lounge; this.box(L.x, L.y, L.w, L.h, 8 * s, "#35302b", c); c.strokeStyle = "#4a433b"; c.beginPath(); c.roundRect(L.x + 4, L.y + 4, L.w - 8, L.h - 8, 6 * s); c.stroke();
  }
  private shadow(x: number, y: number, w: number) { const c = this.ctx; c.fillStyle = "rgba(0,0,0,.32)"; c.beginPath(); c.ellipse(x, y, w, 4.5 * this.s, 0, 0, 7); c.fill(); }
  private desk(id: string, d: Pt & { w: number }) {
    const { s } = this, x = d.x - d.w / 2, y = d.y, p = this.people.get(id), on = p?.a.state === "working" && p.doing === "seat" && !p.path.length && !this.data.paused, c = this.ctx;
    this.shadow(d.x, y + 31 * s, d.w / 2 + 3); this.box(x, y + 10 * s, d.w, 21 * s, 3 * s, "#7a5637"); this.box(x, y, d.w, 13 * s, 3 * s, "#a87a4f"); this.box(x + 4 * s, y + 15 * s, d.w - 8 * s, 12 * s, 2 * s, "#694829");
    this.label(p?.a.name ?? "", d.x, y + 21.5 * s, 9.5 * s, "#f4e6d4", d.w - 12 * s, this.ctx, 600);
    if (on) { const g = c.createRadialGradient(d.x, y - 6 * s, 2, d.x, y - 6 * s, 44 * s); g.addColorStop(0, "rgba(34,211,238,.2)"); g.addColorStop(1, "rgba(34,211,238,0)"); c.fillStyle = g; c.fillRect(d.x - 46 * s, y - 50 * s, 92 * s, 60 * s); this.box(d.x - 14 * s, y - 5 * s, 28 * s, 15 * s, 2 * s, "#7feaf9"); this.box(d.x - 13 * s, y - 3.5 * s, 26 * s, 13.5 * s, 2 * s, "#1b2a33"); c.fillStyle = "#22d3ee"; c.beginPath(); c.arc(d.x, y + 3 * s, 2.2 * s, 0, 7); c.fill(); }
    else this.box(d.x - 13 * s, y + 4 * s, 26 * s, 4 * s, 1.5 * s, "#5a606b");
    const mx = x + d.w - 10 * s; this.box(mx, y - 2 * s, 6 * s, 7 * s, 1.5 * s, "#e8e2d8");
  }
  private person(p: Person, hover: boolean) {
    const { s, t } = this, c = this.ctx, a = p.a, walking = p.path.length > 0, seated = !walking && (p.doing === "seat" || !!p.spot?.sit), on = a.state === "working" && seated && this.moving, size = 46 * s;
    const swing = walking ? Math.sin(p.step) : 0, bob = walking ? Math.abs(Math.sin(p.step)) * -2.2 * s : on ? Math.sin(t * 7 + p.seed) * 0.9 * s : Math.sin(t * 1.6 + p.seed) * 0.7 * s, tilt = walking ? swing * 0.035 : p.doing === "chat" && !walking ? Math.sin(t * 2.4 + p.seed) * 0.04 : 0;
    const bottom = p.y + (seated ? 7 * s : -12 * s);
    if (!seated) {
      this.shadow(p.x, p.y + 1, 13 * s);
      for (const k of [-1, 1]) { const lift = walking ? Math.max(0, k * swing) * 4 * s : 0, off = k * 6 * s + k * swing * 2 * s; this.box(p.x + off - 4 * s, bottom - 5 * s, 8 * s, 14 * s - lift, 2 * s, k < 0 ? "#2c3550" : "#354063"); this.box(p.x + off - 4.5 * s, bottom + 8 * s - lift, 10 * s, 5 * s, 2 * s, "#0f1114"); }
      this.box(p.x - 14 * s, bottom - 9 * s, 28 * s, 11 * s, 4 * s, mix(a.color, 80, "#111"));
    }
    if (hover) { c.fillStyle = "rgba(34,211,238,.22)"; c.beginPath(); c.arc(p.x, bottom - size * 0.48, size * 0.62, 0, 7); c.fill(); }
    c.save(); c.translate(p.x, bottom + bob); c.rotate(tilt); if (a.state === "paused" || this.data.paused) c.globalAlpha = 0.45;
    const im = a.url ? this.faces.get(a.url) : undefined, ready = im?.complete && im.naturalWidth > 0;
    if (ready && a.url!.startsWith("/avatars/")) { c.scale(p.face, 1); c.beginPath(); c.roundRect(-size / 2, -size - 4, size, size + 4, [0, 0, 9 * s, 9 * s]); c.clip(); c.drawImage(im, -size / 2, -size, size, size); }
    else {
      this.box(-13 * s, -16 * s, 26 * s, 16 * s, 7 * s, mix(a.color, 80, "#111")); c.beginPath(); c.arc(0, -26 * s, 15 * s, 0, 7); c.fillStyle = mix(a.color, 40, "#16191d"); c.fill();
      if (ready) { c.clip(); const k = Math.max((30 * s) / im.naturalWidth, (30 * s) / im.naturalHeight); c.drawImage(im, (-im.naturalWidth * k) / 2, -26 * s - (im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k); }
      else this.label(a.name.slice(0, 1).toUpperCase(), 0, -25.5 * s, 14 * s, INK, 26 * s, c, 700);
    }
    c.restore();
    if (p.doing === "break" && !walking && !p.spot?.sit && p.y > this.lounge.y) this.box(p.x + p.face * 15 * s, bottom - 12 * s, 7 * s, 8 * s, 2 * s, "#f3ede2");
  }
  private bubble(p: Person) {
    if (this.data.paused || p.path.length) return;
    const { s, t } = this, c = this.ctx, top = p.y - (p.doing === "seat" || p.spot?.sit ? 43 : 62) * s;
    const say = (text: string, bg: string, ink: string, max: number) => { c.font = `600 ${10 * s}px ${FONT}`; const w = Math.min(max, c.measureText(text).width) + 14 * s, x = Math.min(this.W - w / 2 - 4, Math.max(w / 2 + 4, p.x)); this.box(x - w / 2, top - 18 * s, w, 17 * s, 5 * s, bg); c.beginPath(); c.moveTo(p.x - 4 * s, top - 2 * s); c.lineTo(p.x + 4 * s, top - 2 * s); c.lineTo(p.x, top + 3 * s); c.fill(); this.label(text, x, top - 9 * s, 10 * s, ink, max, c, 600); };
    if (p.a.state === "waiting_approval") say("Needs you", "#fbb315", "#2b1c00", 90 * s);
    else if (p.a.state === "working" && p.doing === "seat") say(p.a.task ?? "Working", "#22d3ee", "#04222a", 66 * s);
    else if (p.doing === "visit" && p.note) say(p.note, "#f3ede2", "#23211f", 150 * s);
    else if (p.doing === "chat") {
      const q = this.people.get(p.with ?? ""); if (!q || q.path.length) return;
      if ((Math.floor(t / 2.2) % 2 === 0) === (p.a.id < q.a.id)) { this.box(p.x - 14 * s, top - 15 * s, 28 * s, 15 * s, 7 * s, "#f3ede2"); for (let i = 0; i < 3; i++) { c.fillStyle = "#4a433b"; c.beginPath(); c.arc(p.x + (i - 1) * 6 * s, top - 7.5 * s + Math.sin(t * 8 - i) * 1.4 * s, 1.8 * s, 0, 7); c.fill(); } }
    }
  }
  private bar(x: number, y: number) { const s = this.s; this.shadow(x, y, 48 * s); this.box(x - 46 * s, y - 24 * s, 92 * s, 24 * s, 3 * s, "#4d5562"); this.box(x - 46 * s, y - 31 * s, 92 * s, 11 * s, 3 * s, "#dcd6cc"); this.box(x - 34 * s, y - 56 * s, 24 * s, 28 * s, 3 * s, "#23272e"); this.box(x - 30 * s, y - 51 * s, 16 * s, 6 * s, 1.5 * s, "#e24d4c"); this.box(x - 27 * s, y - 38 * s, 10 * s, 8 * s, 1.5 * s, "#f3ede2"); for (let i = 0; i < 3; i++) this.box(x + (4 + i * 11) * s, y - 37 * s, 7 * s, 8 * s, 1.5 * s, ["#f3ede2", "#e0a458", "#7fb7be"][i]); if (this.moving) for (let i = 0; i < 2; i++) { const k = (this.t * 0.5 + i * 0.5) % 1; this.ctx.fillStyle = `rgba(255,255,255,${0.2 * (1 - k)})`; this.ctx.beginPath(); this.ctx.arc(x - 22 * s + Math.sin(k * 6 + i) * 3, y - 42 * s - k * 22 * s, (2 + k * 3) * s, 0, 7); this.ctx.fill(); } }
  private sofa(x: number, y: number) { const s = this.s; this.shadow(x, y, 50 * s); this.box(x - 46 * s, y - 38 * s, 92 * s, 28 * s, 7 * s, "#8a4a3c"); this.box(x - 42 * s, y - 20 * s, 41 * s, 15 * s, 4 * s, "#a85d4c"); this.box(x + 1 * s, y - 20 * s, 41 * s, 15 * s, 4 * s, "#a85d4c"); this.box(x - 50 * s, y - 27 * s, 12 * s, 26 * s, 5 * s, "#743d31"); this.box(x + 38 * s, y - 27 * s, 12 * s, 26 * s, 5 * s, "#743d31"); this.box(x - 40 * s, y - 7 * s, 80 * s, 6 * s, 2 * s, "#743d31"); }
  private table(x: number, y: number) { const s = this.s, c = this.ctx; this.shadow(x, y, 14 * s); this.box(x - 2.5 * s, y - 28 * s, 5 * s, 27 * s, 2, "#5a606b"); c.fillStyle = "#8d6440"; c.beginPath(); c.ellipse(x, y - 27 * s, 19 * s, 8 * s, 0, 0, 7); c.fill(); c.fillStyle = "#b5845a"; c.beginPath(); c.ellipse(x, y - 30 * s, 19 * s, 8 * s, 0, 0, 7); c.fill(); this.box(x - 9 * s, y - 38 * s, 6 * s, 8 * s, 1.5 * s, "#f3ede2"); this.box(x + 4 * s, y - 36 * s, 6 * s, 8 * s, 1.5 * s, "#7fb7be"); }
  private plant(x: number, y: number, k: number) { const s = this.s * k, c = this.ctx; this.shadow(x, y, 11 * s); for (let i = 0; i < 7; i++) { c.save(); c.translate(x, y - 14 * s); c.rotate((i - 3) * 0.38 + Math.sin(this.t + i) * 0.02); c.fillStyle = i % 2 ? "#3f8f5a" : "#2f7548"; c.beginPath(); c.ellipse(0, -15 * s, 4.5 * s, 16 * s, 0, 0, 7); c.fill(); c.restore(); } this.box(x - 9 * s, y - 15 * s, 18 * s, 15 * s, 3 * s, "#c9724a"); }
}
