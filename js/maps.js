// Map drawing for the website: the painted world map behind the region shields, and each region's own map in ink on
// parchment with pins. Everything is drawn on a <canvas> from the shapes in data/maps.json (fractions of the map).

// ---------- Palettes ----------

const WORLD = {
  sea: "#6F807B",
  seaDeep: "#55665F",
  land: "#6E4A33",
  highland: "#A7A095",
  river: "#7E9389",
  road: "#C9B48A",
  coast: "#2A1F16",
};

const INK = "#3A2D1E";
const PARCHMENT = "#D9C9A2";
const PARCHMENT_LIGHT = "#E4D6B2";
const PARCHMENT_EDGE = "#9C8457";
const SEA = "#93A69C";
const SEA_DEEP = "#7E9389";
const HIGHLAND = "#C7B48A";
const ROOFS = "#8E3B29";

/** Pin colours by kind: muted, like the marks on a worn map. */
export const KIND_COLOURS = {
  MISSION: "#E0B64F",
  SIDE: "#D9CFB8",
  CONTRACT: "#C8553D",
  TREASURE: "#B8A15A",
  GEAR: "#8FA8BC",
  GWENT: "#7FB0A4",
  POWER: "#9DB7D9",
  POI: "#B59A7A",
  REFERENCE: "#FFFFFF",
};

const SERIF = 'Georgia, "Times New Roman", serif';

function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

// ---------- Camera ----------

/** The map's rectangle in a canvas of w x h: as large as fits, or (cover) as small as still covers the canvas. */
function mapRect(w, h, aspect, cover) {
  const fit = Math.min(w, h * aspect);
  const width = cover ? Math.max(w, h * aspect) : fit;
  return { width, height: width / aspect };
}

export class Camera {
  constructor(w, h, aspect, cover, zoom = 1, fx = 0.5, fy = 0.5) {
    Object.assign(this, { w, h, aspect, cover, zoom, fx, fy });
    this.rect = mapRect(w, h, aspect, cover);
  }
  at(x, y) {
    return [this.w / 2 + (x - this.fx) * this.rect.width * this.zoom, this.h / 2 + (y - this.fy) * this.rect.height * this.zoom];
  }
  toMap(sx, sy) {
    return [(sx - this.w / 2) / (this.rect.width * this.zoom) + this.fx, (sy - this.h / 2) / (this.rect.height * this.zoom) + this.fy];
  }
  /** Zoomed by factor about a screen point (which stays put), then moved by a screen offset. */
  moved(cx, cy, dx, dy, factor) {
    const zoom = Math.min(7, Math.max(1, this.zoom * factor));
    const [mx, my] = this.toMap(cx, cy);
    const ax = cx + dx - this.w / 2;
    const ay = cy + dy - this.h / 2;
    const next = new Camera(this.w, this.h, this.aspect, this.cover, zoom, mx - ax / (this.rect.width * zoom), my - ay / (this.rect.height * zoom));
    return next.clamped();
  }
  clamped() {
    const halfX = this.w / (this.rect.width * this.zoom) / 2;
    const halfY = this.h / (this.rect.height * this.zoom) / 2;
    const clamp = (v, half) => (half >= 0.5 ? 0.5 : Math.min(1 - half, Math.max(half, v)));
    this.fx = clamp(this.fx, halfX);
    this.fy = clamp(this.fy, halfY);
    return this;
  }
}

// ---------- Shapes ----------

/** Traces a path through the points, rounded with Catmull-Rom curves so a few points read as a coast or a road. */
function trace(ctx, points, closed, cam) {
  const p = points.map(([x, y]) => cam.at(x, y));
  const n = p.length;
  if (n < 2) return;
  const get = (i) => (closed ? p[((i % n) + n) % n] : p[Math.min(n - 1, Math.max(0, i))]);
  ctx.moveTo(p[0][0], p[0][1]);
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const a = get(i - 1), b = get(i), c = get(i + 1), d = get(i + 2);
    ctx.bezierCurveTo(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, c[0], c[1]);
  }
  if (closed) ctx.closePath();
}

function shapePath(ctx, points, closed, cam) {
  ctx.beginPath();
  trace(ctx, points, closed, cam);
}

function fillShape(ctx, points, cam, fill, stroke, width) {
  shapePath(ctx, points, true, cam);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function inside(polygon, x, y) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** A small repeatable wobble, so hand-drawn marks do not line up like wallpaper. */
function jitter(i, j, salt) {
  const v = Math.sin(i * 12.9898 + j * 78.233 + salt * 37.719) * 43758.547;
  return v - Math.floor(v) - 0.5;
}

/** Calls mark(x, y) for grid points (screen space, step apart) that fall inside the polygon. */
function scatter(polygon, cam, step, salt, mark) {
  const corners = polygon.map(([x, y]) => cam.at(x, y));
  const left = Math.max(-step, Math.min(...corners.map((c) => c[0])));
  const right = Math.min(cam.w + step, Math.max(...corners.map((c) => c[0])));
  const top = Math.max(-step, Math.min(...corners.map((c) => c[1])));
  const bottom = Math.min(cam.h + step, Math.max(...corners.map((c) => c[1])));
  if (right <= left || bottom <= top) return 0;
  let count = 0;
  for (let row = 0, y = top; y <= bottom; y += step * 0.8, row++) {
    for (let col = 0, x = left + (row % 2 ? step / 2 : 0); x <= right; x += step, col++) {
      const sx = x + jitter(col, row, salt) * step * 0.5;
      const sy = y + jitter(row, col, salt) * step * 0.4;
      const [mx, my] = cam.toMap(sx, sy);
      if (inside(polygon, mx, my)) {
        mark(sx, sy);
        count++;
      }
    }
  }
  return count;
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function peak(ctx, x, y, s, ink, shade) {
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.moveTo(x, y - s * 0.7);
  ctx.lineTo(x + s, y + s * 0.6);
  ctx.lineTo(x + s * 0.15, y + s * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.6);
  ctx.lineTo(x, y - s * 0.7);
  ctx.lineTo(x + s, y + s * 0.6);
  ctx.stroke();
}

function tree(ctx, x, y, s) {
  ctx.fillStyle = rgba(INK, 0.25);
  ctx.beginPath();
  ctx.moveTo(x, y - s * 1.6);
  ctx.lineTo(x + s, y + s * 0.4);
  ctx.lineTo(x, y + s * 0.4);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = rgba(INK, 0.6);
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.4);
  ctx.lineTo(x, y - s * 1.6);
  ctx.lineTo(x + s, y + s * 0.4);
  ctx.stroke();
  line(ctx, x, y + s * 0.4, x, y + s * 1.1);
}

function tuft(ctx, x, y, s) {
  ctx.strokeStyle = rgba(INK, 0.45);
  ctx.lineWidth = 0.9;
  ctx.lineCap = "round";
  line(ctx, x - s, y, x + s, y);
  line(ctx, x - s * 0.4, y, x - s * 0.6, y - s * 0.8);
  line(ctx, x, y, x, y - s);
  line(ctx, x + s * 0.4, y, x + s * 0.6, y - s * 0.8);
}

function roof(ctx, x, y, s) {
  ctx.fillStyle = ROOFS;
  ctx.fillRect(x - s, y - s * 0.7, s * 2, s * 1.4);
  ctx.strokeStyle = rgba(INK, 0.85);
  ctx.lineWidth = 0.7;
  ctx.strokeRect(x - s, y - s * 0.7, s * 2, s * 1.4);
  ctx.strokeStyle = rgba(INK, 0.6);
  line(ctx, x - s, y, x + s, y);
}

/** Rivers as a chain of short strokes whose width follows the authored widths (a fraction of the map width). */
function smoothRiver(path) {
  if (path.length < 3) return path;
  const get = (i) => path[Math.min(path.length - 1, Math.max(0, i))];
  const out = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = get(i - 1), b = get(i), c = get(i + 1), d = get(i + 2);
    for (let k = 0; k < 6; k++) {
      const t = k / 6, t2 = t * t, t3 = t2 * t;
      const cr = (p0, p1, p2, p3) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
      out.push([cr(a[0], b[0], c[0], d[0]), cr(a[1], b[1], c[1], d[1]), b[2] + (c[2] - b[2]) * t]);
    }
  }
  out.push(path[path.length - 1]);
  return out;
}

function river(ctx, path, cam, edge, fill, minWidth) {
  const pts = smoothRiver(path);
  const scale = cam.rect.width * cam.zoom;
  ctx.lineCap = "round";
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 0 && !edge) continue;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay, aw] = pts[i];
      const [bx, by, bw] = pts[i + 1];
      const width = Math.max(minWidth, ((aw + bw) / 2) * scale);
      const [x1, y1] = cam.at(ax, ay);
      const [x2, y2] = cam.at(bx, by);
      ctx.strokeStyle = pass === 0 ? edge : fill;
      ctx.lineWidth = pass === 0 ? width + 2 : width;
      line(ctx, x1, y1, x2, y2);
    }
  }
}

function label(ctx, text, x, y, water, colours, size) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (water) {
    ctx.font = `italic ${size}px ${SERIF}`;
  } else {
    ctx.font = `${size}px ${SERIF}`;
    text = text.toUpperCase();
    if ("letterSpacing" in ctx) ctx.letterSpacing = `${Math.round(size * 0.18)}px`;
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = colours.halo;
  ctx.lineJoin = "round";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = water ? colours.water : colours.area;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** Prepares a canvas for its on-screen size at the device's pixel ratio and returns a 2D context in CSS pixels. */
export function setupCanvas(canvas, w, h) {
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

// ---------- The world map: earthy, painted ----------

export function drawWorld(ctx, w, h, map) {
  const cam = new Camera(w, h, map.aspect, false);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = WORLD.sea;
  ctx.fillRect(0, 0, w, h);
  const deep = ctx.createLinearGradient(0, 0, 0, h);
  deep.addColorStop(0, rgba(WORLD.seaDeep, 0));
  deep.addColorStop(1, rgba(WORLD.seaDeep, 0.6));
  ctx.fillStyle = deep;
  ctx.fillRect(0, 0, w, h);

  // Faint swell lines out at sea.
  ctx.strokeStyle = "rgba(230,240,235,0.06)";
  ctx.lineWidth = 1;
  for (let y = 8; y < h; y += 14) {
    ctx.beginPath();
    for (let x = 0; x <= w; x += 12) ctx.lineTo(x, y + Math.sin(x / 23 + y) * 2);
    ctx.stroke();
  }

  // Coasts: a soft dark shore under each land mass, then the land itself.
  ctx.save();
  ctx.shadowColor = "rgba(20,14,8,0.55)";
  ctx.shadowBlur = 10;
  for (const shape of map.land) fillShape(ctx, shape, cam, WORLD.land);
  ctx.restore();
  for (const shape of map.land) fillShape(ctx, shape, cam, WORLD.land, rgba(WORLD.coast, 0.8), 1.4);

  // Painted regional colours, clipped to the land so their edges stay on shore.
  ctx.save();
  ctx.beginPath();
  for (const shape of map.land) trace(ctx, shape, true, cam);
  ctx.clip();
  for (const [colour, shape] of map.fills || []) {
    ctx.save();
    ctx.filter = "blur(3px)";
    fillShape(ctx, shape, cam, rgba(colour, 0.75));
    ctx.restore();
  }
  // A grain of brush texture over the land.
  for (let i = 0; i < 1400; i++) {
    const x = (jitter(i, 7, 1) + 0.5) * w;
    const y = (jitter(3, i, 2) + 0.5) * h;
    ctx.fillStyle = i % 2 ? "rgba(255,240,210,0.05)" : "rgba(20,10,0,0.07)";
    ctx.fillRect(x, y, 2 + (i % 3), 1);
  }
  for (const shape of map.highlands) {
    fillShape(ctx, shape, cam, rgba(WORLD.highland, 0.55));
    scatter(shape, cam, 15, 5, (x, y) => peak(ctx, x, y, 4.5, "rgba(60,45,30,0.6)", "rgba(80,65,50,0.25)"));
  }
  for (const shape of map.lowland || []) fillShape(ctx, shape, cam, rgba(WORLD.land, 0.5));
  for (const shape of map.water) fillShape(ctx, shape, cam, WORLD.river, rgba(WORLD.coast, 0.6), 1);
  for (const path of map.rivers) river(ctx, path, cam, null, WORLD.river, 1.6);
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = rgba(WORLD.road, 0.45);
  ctx.lineWidth = 1.2;
  for (const road of map.roads) {
    shapePath(ctx, road, false, cam);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const shape of map.urban || []) fillShape(ctx, shape, cam, ROOFS, INK, 1);
  ctx.restore();

  const size = Math.max(11, Math.min(16, w / 60));
  for (const [text, x, y, kind] of map.labels) {
    const [sx, sy] = cam.at(x, y);
    label(ctx, text, sx, sy, kind === "water", { halo: "rgba(20,14,8,0.55)", water: "#D6E0DA", area: "#E6DCC4" }, kind === "water" ? size : size * 0.85);
  }

  if (map.compass) compass(ctx, cam, map.compass);

  // A dark vignette, like the edge of the game's map screen.
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
  v.addColorStop(0, "rgba(10,8,6,0)");
  v.addColorStop(1, "rgba(10,8,6,0.75)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

function compass(ctx, cam, [x, y, r]) {
  const [cx, cy] = cam.at(x, y);
  const radius = r * cam.rect.width * cam.zoom;
  ctx.save();
  ctx.strokeStyle = "rgba(230,220,196,0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.82, 0, Math.PI * 2);
  ctx.stroke();
  // Eight points: long ones to the compass points, short ones between.
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const len = i % 2 ? radius * 0.55 : radius * 1.1;
    const side = radius * (i % 2 ? 0.1 : 0.16);
    const tip = [cx + Math.cos(a) * len, cy + Math.sin(a) * len];
    const l = [cx + Math.cos(a - Math.PI / 2) * side, cy + Math.sin(a - Math.PI / 2) * side];
    const rr = [cx + Math.cos(a + Math.PI / 2) * side, cy + Math.sin(a + Math.PI / 2) * side];
    ctx.beginPath();
    ctx.moveTo(l[0], l[1]);
    ctx.lineTo(tip[0], tip[1]);
    ctx.lineTo(rr[0], rr[1]);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(230,220,196,0.75)";
  ctx.font = `${Math.max(10, radius * 0.4)}px ${SERIF}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText("N", cx, cy - radius * 1.12);
  ctx.restore();
}

// ---------- Region maps: ink on parchment ----------

function drawRegion(ctx, map, cam) {
  const { w, h } = cam;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = PARCHMENT;
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.75);
  glow.addColorStop(0, rgba(PARCHMENT_LIGHT, 0.6));
  glow.addColorStop(0.5, rgba(PARCHMENT_LIGHT, 0));
  glow.addColorStop(1, rgba(PARCHMENT_EDGE, 0.55));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const frame = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const ink = (a) => rgba(INK, a);
  if (map.base === "sea") {
    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, w, h);
  } else if (map.base === "mountain") {
    ctx.fillStyle = HIGHLAND;
    ctx.fillRect(0, 0, w, h);
    scatter(frame, cam, 18, 1, (x, y) => peak(ctx, x, y, 6, ink(0.7), ink(0.22)));
  }
  for (const shape of map.lowland) fillShape(ctx, shape, cam, PARCHMENT, ink(0.35), 1.2);
  for (const shape of map.water) {
    fillShape(ctx, shape, cam, SEA);
    ctx.save();
    shapePath(ctx, shape, true, cam);
    ctx.clip();
    for (const [width, colour] of [[10, ink(0.16)], [6, SEA], [2, rgba(SEA_DEEP, 0.35)]]) {
      shapePath(ctx, shape, true, cam);
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      ctx.stroke();
    }
    ctx.restore();
    fillShape(ctx, shape, cam, null, ink(0.8), 1.3);
  }
  for (const path of map.rivers) river(ctx, path, cam, ink(0.75), SEA, 2);
  for (const shape of map.land) {
    for (const [width, colour] of [[16, ink(0.1)], [13, SEA], [8, ink(0.16)], [5.5, SEA]]) {
      shapePath(ctx, shape, true, cam);
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      ctx.stroke();
    }
  }
  for (const shape of map.land) fillShape(ctx, shape, cam, PARCHMENT, ink(0.85), 1.3);
  for (const shape of map.highlands) {
    fillShape(ctx, shape, cam, rgba(HIGHLAND, 0.55));
    scatter(shape, cam, 16, 2, (x, y) => peak(ctx, x, y, 5.5, ink(0.7), ink(0.22)));
  }
  for (const shape of map.forest) scatter(shape, cam, 13, 3, (x, y) => tree(ctx, x, y, 3.2));
  for (const shape of map.marsh) scatter(shape, cam, 20, 4, (x, y) => tuft(ctx, x, y, 4));
  ctx.setLineDash([7, 4]);
  ctx.strokeStyle = ink(0.5);
  ctx.lineWidth = 1.3;
  ctx.lineCap = "round";
  for (const road of map.roads) {
    shapePath(ctx, road, false, cam);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.2;
  ctx.lineCap = "butt";
  for (const bridge of map.bridges) {
    shapePath(ctx, bridge, false, cam);
    ctx.stroke();
  }
  for (const shape of map.urban) {
    fillShape(ctx, shape, cam, rgba(ROOFS, 0.18));
    const drawn = scatter(shape, cam, 10, 6, (x, y) => roof(ctx, x, y, 2.6));
    if (!drawn) {
      const [x, y] = cam.at(shape[0][0], shape[0][1]);
      roof(ctx, x, y, 3);
    }
  }
  for (const [text, x, y, kind] of map.labels) {
    const [sx, sy] = cam.at(x, y);
    label(ctx, text, sx, sy, kind === "water", { halo: rgba(PARCHMENT_LIGHT, 0.7), water: "#2F4A52", area: INK }, kind === "water" ? 14 : 12);
  }
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.72);
  v.addColorStop(0, rgba(PARCHMENT_EDGE, 0));
  v.addColorStop(1, rgba(PARCHMENT_EDGE, 0.45));
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

/**
 * A region map that can be dragged and zoomed (mouse wheel, pinch or the buttons). pins: [{x, y, label, colour,
 * count, id}]. onPin(id) runs when a pin is tapped.
 */
export class RegionMapView {
  constructor(host, map, pins, onPin) {
    this.host = host;
    this.map = map;
    this.pins = pins;
    this.onPin = onPin;
    this.selected = null;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "region-canvas";
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", `Map of ${map.title}. The places with guide entries are listed below the map.`);
    host.appendChild(this.canvas);
    this.pointers = new Map();
    this.cam = null;
    this.bind();
    this.resize = this.resize.bind(this);
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(host);
    this.resize();
  }

  destroy() {
    this.observer.disconnect();
  }

  resize() {
    const w = Math.round(this.host.clientWidth);
    if (!w) return;
    const h = Math.round(Math.min(w / this.map.aspect, window.innerHeight * 0.68, 760));
    if (this.cam && this.cam.w === w && this.cam.h === h) return;
    const old = this.cam;
    this.cam = new Camera(w, h, this.map.aspect, true, old ? old.zoom : 1, old ? old.fx : 0.5, old ? old.fy : 0.5).clamped();
    this.ctx = setupCanvas(this.canvas, w, h);
    this.draw();
  }

  setPins(pins) {
    this.pins = pins;
    this.draw();
  }

  zoomBy(factor) {
    this.cam = this.cam.moved(this.cam.w / 2, this.cam.h / 2, 0, 0, factor);
    this.draw();
  }

  reset() {
    this.cam = new Camera(this.cam.w, this.cam.h, this.map.aspect, true);
    this.draw();
  }

  draw() {
    if (!this.cam) return;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      drawRegion(this.ctx, this.map, this.cam);
      this.drawPins();
    });
  }

  drawPins() {
    const ctx = this.ctx;
    for (const pin of this.pins) {
      const [x, y] = this.cam.at(pin.x, pin.y);
      pin.sx = x;
      pin.sy = y;
      const r = pin.id === this.selected ? 11 : 9;
      // A pin near the top edge hangs downwards so its head stays on screen.
      const flip = y < r * 2 + 8;
      const hy = flip ? y + r + 6 : y - r - 6;
      pin.hy = hy;
      ctx.save();
      ctx.shadowColor = "rgba(30,20,10,0.5)";
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      if (flip) ctx.arc(x, hy, r, Math.PI * 1.75, Math.PI * 1.25);
      else ctx.arc(x, hy, r, Math.PI * 0.75, Math.PI * 0.25);
      ctx.closePath();
      ctx.fillStyle = pin.colour;
      ctx.fill();
      ctx.restore();
      ctx.lineWidth = pin.id === this.selected ? 2.4 : 1.4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.font = `bold 10px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(pin.count > 99 ? "99+" : String(pin.count), x, hy);
    }
  }

  hit(sx, sy) {
    let best = null;
    let bestD = 22 * 22;
    for (const pin of this.pins) {
      if (pin.sx == null) continue;
      const dx = pin.sx - sx;
      const dy = pin.hy - sy;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = pin;
      }
    }
    return best;
  }

  select(id) {
    this.selected = id;
    this.draw();
  }

  bind() {
    const c = this.canvas;
    const local = (e) => {
      const r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    let start = null;
    let moved = 0;
    c.addEventListener("pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, local(e));
      if (this.pointers.size === 1) {
        start = local(e);
        moved = 0;
      }
    });
    c.addEventListener("pointermove", (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const prev = [...this.pointers.values()];
      const before = this.pointers.get(e.pointerId);
      const now = local(e);
      this.pointers.set(e.pointerId, now);
      if (this.pointers.size === 1) {
        moved += Math.hypot(now[0] - before[0], now[1] - before[1]);
        this.cam = this.cam.moved(before[0], before[1], now[0] - before[0], now[1] - before[1], 1);
      } else if (this.pointers.size === 2) {
        moved = 99;
        const next = [...this.pointers.values()];
        const mid = (p) => [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
        const dist = (p) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) || 1;
        const [ax, ay] = mid(prev);
        const [bx, by] = mid(next);
        this.cam = this.cam.moved(ax, ay, bx - ax, by - ay, dist(next) / dist(prev));
      }
      this.draw();
    });
    const end = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const point = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (e.type === "pointerup" && this.pointers.size === 0 && moved < 8 && start) {
        const pin = this.hit(point[0], point[1]);
        if (pin) {
          this.select(pin.id);
          this.onPin(pin.id);
        }
      }
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    c.addEventListener(
      "wheel",
      (e) => {
        // Plain scrolling moves the page; a trackpad pinch (ctrlKey) or Ctrl/Cmd + scroll zooms the map.
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const [x, y] = local(e);
        this.cam = this.cam.moved(x, y, 0, 0, Math.exp(-e.deltaY * 0.0015));
        this.draw();
      },
      { passive: false },
    );
  }
}
