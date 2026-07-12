import {
  Application, Container, Graphics, Particle, ParticleContainer, Sprite, Text, Texture,
  Mesh, MeshGeometry, BitmapFont, BitmapText,
} from "pixi.js";
import { useGraph } from "./store";
import { SpatialHash } from "./hit";
import { T_MEMORY, T_HUB, T_SAT, T_GHOST, T_FOLDER, type RenderGraph } from "./view";

const BG = 0x0b0b10, ACCENT = 0xff6a3d, HUB_WHITE = 0xffffff, GHOST_GREY = 0x5a5a72;

// Chunked GPU line batches (R-05.4): MeshGeometry with line-list topology and the
// stock mesh shader (white texture + tint) — no custom GLSL to break across
// renderer backends. Positions update in place; alpha rides mesh.alpha.
type EdgeLayer = { mesh: Mesh; geometry: MeshGeometry; count: number; baseAlpha: number };

function makeEdgeLayer(color: number, alpha: number): EdgeLayer {
  const geometry = new MeshGeometry({
    positions: new Float32Array(4),
    uvs: new Float32Array(4),
    indices: new Uint32Array([0, 1]),
    topology: "line-list",
  });
  const mesh = new Mesh({ geometry, texture: Texture.WHITE });
  mesh.tint = color;
  mesh.alpha = alpha;
  return { mesh, geometry, count: 0, baseAlpha: alpha };
}

const hexToNum = (h: string) => parseInt(h.slice(1), 16);
const easeCubicOut = (t: number) => 1 - Math.pow(1 - t, 3);

export class GraphRenderer {
  app = new Application();
  world = new Container();                 // camera space
  edgeLayer0!: EdgeLayer;                  // links
  edgeLayer1!: EdgeLayer;                  // catalogue/pin, brighter (R-05.2)
  nodeLayers = new Map<number, ParticleContainer>();   // per dept (R-05.4)
  glowLayer = new Container();
  labelLayer = new Container();
  chipLayer = new Container();
  particles: Particle[] = [];
  textures!: { circle: Texture; ring: Texture; hexBadge: Texture; square: Texture; glow: Texture };
  hash = new SpatialHash();
  labelPool: BitmapText[] = [];
  chipPool: Container[] = [];
  cur = new Float32Array(0);               // displayed positions
  from = new Float32Array(0);
  target = new Float32Array(0);
  draw = new Float32Array(0);              // after spin
  tweenT = 1;
  grow = new Float32Array(0);              // per-node grow animation progress
  spinAngles: number[] = [];
  seenEpoch = -1;
  seenPosEpoch = -1;
  seenFitEpoch = 0;
  hashDirty = true;
  destroyed = false;
  fps = 60;
  private prevPaths = new Set<string>();
  private theme = { bg: BG, accent: ACCENT, edges: 0x3a3a55, edgesAccent: ACCENT };
  private seenTheme: unknown = null;
  private dragging = false;
  private dragNodeId = -1;                 // node being moved with the pointer
  private dragRing = -1;                   // its ring index (rings layout, for spin inverse)
  private nodeDragged = false;
  private lastPointer = { x: 0, y: 0 };
  private flyAnim: { fromX: number; fromY: number; toX: number; toY: number;
                     fromS: number; toS: number; t: number } | null = null;

  async init(canvasHost: HTMLElement): Promise<void> {
    await this.app.init({
      background: BG, resizeTo: canvasHost, antialias: true,
      preference: "webgl",                 // custom line shaders ship GL; Pixi uses WebGL2
      autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1),
    });
    canvasHost.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.makeTextures();
    this.edgeLayer0 = makeEdgeLayer(0x3a3a55, 0.5);
    this.edgeLayer1 = makeEdgeLayer(ACCENT, 0.8);
    this.world.addChild(this.edgeLayer0.mesh, this.edgeLayer1.mesh);
    this.world.addChild(this.glowLayer);
    this.world.addChild(this.chipLayer, this.labelLayer);
    try {
      BitmapFont.install({ name: "lbl", style: { fontFamily: "Arial", fontSize: 24, fill: 0xe6e6f0 } });
    } catch { /* font may already exist on HMR */ }
    this.world.position.set(this.app.screen.width / 2, this.app.screen.height / 2);
    this.world.scale.set(0.9);
    this.bindPointer(canvasHost);
    this.app.ticker.add(() => this.tick());
  }

  private makeTextures(): void {
    const R = 24;
    const circle = new Graphics().circle(R, R, R * 0.9).fill(0xffffff);
    const ring = new Graphics().circle(R, R, R * 0.72).stroke({ width: 6, color: 0xffffff });
    const hexG = new Graphics();
    const pts: number[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      pts.push(R + Math.cos(a) * R * 0.85, R + Math.sin(a) * R * 0.85);
    }
    hexG.poly(pts).fill(0xffffff);
    const square = new Graphics().roundRect(4, 4, R * 2 - 8, R * 2 - 8, 7).fill(0xffffff);
    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = glowCanvas.height = 128;
    const ctx = glowCanvas.getContext("2d")!;
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, "rgba(255,255,255,0.9)");
    grad.addColorStop(0.35, "rgba(255,255,255,0.25)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    this.textures = {
      circle: this.app.renderer.generateTexture(circle),
      ring: this.app.renderer.generateTexture(ring),
      hexBadge: this.app.renderer.generateTexture(hexG),
      square: this.app.renderer.generateTexture(square),
      glow: Texture.from(glowCanvas),
    };
  }

  // ---- structure sync (epoch) ----
  private syncStructure(rg: RenderGraph): void {
    for (const layer of this.nodeLayers.values()) { this.world.removeChild(layer); layer.destroy(); }
    this.nodeLayers.clear();
    this.particles = new Array(rg.n);
    const deptColor = (d: number) =>
      hexToNum(rg.depts[d]?.color ?? "#8A8AA3");
    const newPaths = new Set(rg.paths);
    const growing = this.prevPaths.size > 0;
    this.grow = new Float32Array(rg.n).fill(1);
    for (let i = 0; i < rg.n; i++) {
      const t = rg.type[i];
      let layer = this.nodeLayers.get(rg.dept[i]);
      if (!layer) {
        layer = new ParticleContainer({ dynamicProperties: { position: true, color: false } });
        this.nodeLayers.set(rg.dept[i], layer);
        this.world.addChildAt(layer, this.world.getChildIndex(this.glowLayer));
      }
      const texture =
        t === T_GHOST ? this.textures.ring :
        t === T_SAT ? this.textures.hexBadge :
        t === T_FOLDER ? this.textures.square : this.textures.circle;
      const tint =
        t === T_HUB ? HUB_WHITE :
        t === T_MEMORY ? this.theme.accent :
        t === T_GHOST ? GHOST_GREY : deptColor(rg.dept[i]);
      const scale = (rg.size[i] * 2) / 48;
      const p = new Particle({ texture, x: 0, y: 0, tint,
        scaleX: scale, scaleY: scale, anchorX: 0.5, anchorY: 0.5,
        alpha: t === T_GHOST ? 0.55 : 1 });
      this.particles[i] = p;
      layer.addParticle(p);
      if (growing && !this.prevPaths.has(rg.paths[i])) this.grow[i] = 0;   // pop-in (R-05.17)
    }
    this.prevPaths = newPaths;
    // reset spin state per ring set
    this.spinAngles = [];
  }

  private syncPositions(rg: RenderGraph, pos: Float32Array, structureChanged: boolean): void {
    const n = rg.n;
    if (structureChanged || this.cur.length !== n * 2) {
      // keep old display positions for surviving nodes so deltas animate in place
      const old = new Map<string, [number, number]>();
      if (this.cur.length && this.target.length === this.cur.length) {
        let k = 0;
        for (const path of this.lastPaths) {
          old.set(path, [this.cur[k * 2], this.cur[k * 2 + 1]]);
          k++;
        }
      }
      this.cur = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const prev = old.get(rg.paths[i]);
        this.cur[i * 2] = prev ? prev[0] : pos[i * 2];
        this.cur[i * 2 + 1] = prev ? prev[1] : pos[i * 2 + 1];
      }
      this.draw = new Float32Array(n * 2);
    }
    this.from = this.cur.slice();
    this.target = pos;
    const reduced = useGraph.getState().reducedMotion;
    this.tweenT = reduced ? 1 : 0;
    this.hashDirty = true;
    this.lastPaths = [...rg.paths];
  }
  private lastPaths: string[] = [];

  private rebuildEdges(rg: RenderGraph, drawPos: Float32Array): void {
    const counts = [0, 0];
    for (let i = 0; i < rg.edges.length; i += 3) counts[rg.edges[i + 2] === 1 ? 1 : 0]++;
    for (const [kind, layer] of [this.edgeLayer0, this.edgeLayer1].entries()) {
      const verts = Math.max(2, counts[kind] * 2);
      if (layer.geometry.positions.length !== verts * 2) {
        layer.geometry.positions = new Float32Array(verts * 2);
        layer.geometry.uvs = new Float32Array(verts * 2);
        layer.geometry.indices = Uint32Array.from({ length: verts }, (_, i) => i);
      }
      layer.count = counts[kind];
      layer.mesh.visible = counts[kind] > 0;
    }
    const d0 = this.edgeLayer0.geometry.positions;
    const d1 = this.edgeLayer1.geometry.positions;
    let o0 = 0, o1 = 0;
    for (let i = 0; i < rg.edges.length; i += 3) {
      const a = rg.edges[i], b = rg.edges[i + 1];
      if (rg.edges[i + 2] === 1) {
        d1[o1++] = drawPos[a * 2]; d1[o1++] = drawPos[a * 2 + 1];
        d1[o1++] = drawPos[b * 2]; d1[o1++] = drawPos[b * 2 + 1];
      } else {
        d0[o0++] = drawPos[a * 2]; d0[o0++] = drawPos[a * 2 + 1];
        d0[o0++] = drawPos[b * 2]; d0[o0++] = drawPos[b * 2 + 1];
      }
    }
    this.edgeLayer0.geometry.getBuffer("aPosition").update();
    this.edgeLayer1.geometry.getBuffer("aPosition").update();
  }

  // ---- per-frame ----
  private tick(): void {
    if (this.destroyed) return;
    const dt = this.app.ticker.deltaMS;
    this.fps = this.fps * 0.95 + (1000 / Math.max(1, dt)) * 0.05;
    const s = useGraph.getState();
    if (s.theme !== this.seenTheme) {          // theme from _brain/config.json (Settings)
      this.seenTheme = s.theme;
      this.theme = { bg: hexToNum(s.theme.background), accent: hexToNum(s.theme.accent),
                     edges: hexToNum(s.theme.edges), edgesAccent: hexToNum(s.theme.edgesAccent) };
      this.app.renderer.background.color = this.theme.bg;
      this.edgeLayer0.mesh.tint = this.theme.edges;
      this.edgeLayer1.mesh.tint = this.theme.edgesAccent;
      for (const c of this.chipPool) (c.children[1] as Text).style.fill = this.theme.accent;
      this.seenEpoch = -1;                     // re-tint particles at next structure sync
    }
    const rg = s.rg;
    if (!rg || !s.pos) return;

    let structureChanged = false;
    if (s.epoch !== this.seenEpoch) {
      this.seenEpoch = s.epoch;
      this.syncStructure(rg);
      structureChanged = true;
    }
    if (s.posEpoch !== this.seenPosEpoch) {
      this.seenPosEpoch = s.posEpoch;
      this.syncPositions(rg, s.pos, structureChanged);
    }
    if (s.fitEpoch !== this.seenFitEpoch) {
      this.seenFitEpoch = s.fitEpoch;
      this.fitToContent(s.pos);
    }

    // tween toward target (250 ms ease, R-05 layouts)
    let moved = false;
    if (this.tweenT < 1) {
      this.tweenT = Math.min(1, this.tweenT + dt / 250);
      const e = easeCubicOut(this.tweenT);
      for (let i = 0; i < this.cur.length; i++)
        this.cur[i] = this.from[i] + (this.target[i] - this.from[i]) * e;
      moved = true;
    }

    if (this.nodeDragged) { this.nodeDragged = false; moved = true; }

    // ring spin (R-05.8): ω_i = spin × 0.02 × (i odd ? -1 : 1) rad/s, labels upright
    const spinning = s.layout === "rings" && s.ringSpin > 0 && !s.reducedMotion && s.rings.length > 0;
    if (spinning || moved || structureChanged) {
      this.draw.set(this.cur);
      if (spinning) {
        while (this.spinAngles.length < s.rings.length) this.spinAngles.push(0);
        s.rings.forEach((ring, ri) => {
          this.spinAngles[ri] += s.ringSpin * 0.02 * (dt / 1000) * (ri % 2 ? -1 : 1);
          const cos = Math.cos(this.spinAngles[ri]), sin = Math.sin(this.spinAngles[ri]);
          for (const id of ring.members) {
            const x = this.cur[id * 2], y = this.cur[id * 2 + 1];
            this.draw[id * 2] = x * cos - y * sin;
            this.draw[id * 2 + 1] = x * sin + y * cos;
          }
        });
      }
      moved = true;
      this.hashDirty = true;
    }

    // grow animation for popped-in nodes (400 ms)
    let anyGrow = false;
    for (let i = 0; i < this.grow.length; i++) {
      if (this.grow[i] < 1) { this.grow[i] = Math.min(1, this.grow[i] + dt / 400); anyGrow = true; }
    }

    // push positions to particles
    if (moved || anyGrow || structureChanged) {
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.x = this.draw[i * 2]; p.y = this.draw[i * 2 + 1];
        if (this.grow[i] < 1) {
          const base = (rg.size[i] * 2) / 48;
          const e = easeCubicOut(this.grow[i]);
          p.scaleX = p.scaleY = base * e;
        }
      }
      this.rebuildEdges(rg, this.draw);
    }

    // zoom-dependent edge alpha: below z<0.35 edges fade to a faint field (R-05.2)
    const zoom = this.world.scale.x;
    const fade = zoom < 0.35 ? Math.max(0.25, zoom / 0.35) : 1;
    // search dim: hits glow, everything else dims to 12% (R-05 dock spec)
    const dim = s.searchHits.length > 0;
    for (const layer of this.nodeLayers.values()) layer.alpha = dim ? 0.12 : 1;
    this.edgeLayer0.mesh.alpha = this.edgeLayer0.baseAlpha * fade * (dim ? 0.3 : 1);
    this.edgeLayer1.mesh.alpha = this.edgeLayer1.baseAlpha * fade * (dim ? 0.3 : 1);

    if (this.hashDirty) { this.hash.build(this.draw, rg.n); this.hashDirty = false; }

    this.updateGlow(rg, s.hovered, s.selected, s.searchHits);
    this.updateLabels(rg, s.hovered, s.selected, s.searchHits, s.fileNames, zoom);
    this.updateChips(rg, spinning);
    this.updateFly(dt, s.flyTo);

    (window as any).__cortextraPerf = { fps: Math.round(this.fps), nodes: rg.n,
                                     edges: rg.edges.length / 3, zoom };
  }

  private glowPool: Sprite[] = [];
  private updateGlow(rg: RenderGraph, hovered: number, selected: number, hits: number[]): void {
    const want: Array<{ i: number; tint: number; big: boolean }> = [];
    if (rg.hub >= 0) want.push({ i: rg.hub, tint: HUB_WHITE, big: true });
    if (hovered >= 0) want.push({ i: hovered, tint: HUB_WHITE, big: false });
    if (selected >= 0) want.push({ i: selected, tint: this.theme.accent, big: true });
    for (const h of hits.slice(0, 60)) want.push({ i: h, tint: this.theme.accent, big: false });
    while (this.glowPool.length < want.length) {
      const sp = new Sprite(this.textures.glow);
      sp.anchor.set(0.5);
      sp.blendMode = "add";
      this.glowLayer.addChild(sp);
      this.glowPool.push(sp);
    }
    this.glowPool.forEach((sp, k) => {
      if (k >= want.length) { sp.visible = false; return; }
      const { i, tint, big } = want[k];
      sp.visible = true;
      sp.tint = tint;
      sp.position.set(this.draw[i * 2], this.draw[i * 2 + 1]);
      const r = rg.size[i] * (big ? 6 : 4);
      sp.width = sp.height = r;
    });
  }

  // Label LOD rule, exact (PRD-05 13.5)
  private updateLabels(rg: RenderGraph, hovered: number, selected: number,
                       hits: number[], fileNames: boolean, zoom: number): void {
    const degreeThreshold = zoom < 0.6 ? 24 : zoom < 1.2 ? 8 : 0;
    const want: number[] = [];
    if (rg.hub >= 0) want.push(rg.hub);
    if (hovered >= 0) want.push(hovered);
    if (selected >= 0 && selected !== hovered) want.push(selected);
    for (const h of hits.slice(0, 30)) want.push(h);
    if (fileNames) {
      const half = { w: this.app.screen.width / 2 / zoom, h: this.app.screen.height / 2 / zoom };
      const cx = -this.world.position.x / zoom + this.app.screen.width / 2 / zoom,
            cy = -this.world.position.y / zoom + this.app.screen.height / 2 / zoom;
      void cx; void cy;
      for (let i = 0; i < rg.n && want.length < 240; i++) {
        if (rg.degree[i] >= degreeThreshold && rg.type[i] !== T_SAT) {
          const x = this.draw[i * 2], y = this.draw[i * 2 + 1];
          const sx = x * zoom + this.world.position.x, sy = y * zoom + this.world.position.y;
          if (sx > -40 && sx < this.app.screen.width + 40 && sy > -20 && sy < this.app.screen.height + 20)
            want.push(i);
        }
      }
      void half;
    }
    while (this.labelPool.length < Math.min(260, want.length)) {
      const t = new BitmapText({ text: "", style: { fontFamily: "lbl", fontSize: 24 } });
      t.anchor?.set?.(0.5, 0);
      this.labelLayer.addChild(t);
      this.labelPool.push(t);
    }
    const seen = new Set<number>();
    let k = 0;
    for (const i of want) {
      if (seen.has(i) || k >= this.labelPool.length) continue;
      seen.add(i);
      const t = this.labelPool[k++];
      t.visible = true;
      t.text = rg.names[i];
      const scale = Math.min(0.55, Math.max(0.32, 0.5 / Math.sqrt(zoom)));
      t.scale.set(scale / Math.max(0.25, Math.sqrt(zoom)) * Math.sqrt(zoom));
      t.scale.set(0.5 / zoom < 0.3 ? 0.3 : Math.min(0.6, 0.5 / zoom));
      t.position.set(this.draw[i * 2], this.draw[i * 2 + 1] + rg.size[i] + 2);
    }
    for (; k < this.labelPool.length; k++) this.labelPool[k].visible = false;
  }

  private updateChips(rg: RenderGraph, spinning: boolean): void {
    while (this.chipPool.length < rg.chips.length) {
      const c = new Container();
      const label = new Text({ text: "", style: { fontFamily: "Inter, Arial", fontSize: 13,
        fill: 0xe6e6f0, fontWeight: "600" } });
      label.anchor.set(0.5, 1);
      const count = new Text({ text: "", style: { fontFamily: "Consolas, monospace", fontSize: 12,
        fill: this.theme.accent } });
      count.anchor.set(0.5, 0);
      c.addChild(label, count);
      this.chipLayer.addChild(c);
      this.chipPool.push(c);
    }
    this.chipPool.forEach((c, k) => {
      if (k >= rg.chips.length) { c.visible = false; return; }
      const chip = rg.chips[k];
      c.visible = true;
      let x = chip.x, y = chip.y;
      if (spinning && this.spinAngles[k] !== undefined) {
        const cos = Math.cos(this.spinAngles[k]), sin = Math.sin(this.spinAngles[k]);
        const rx = x * cos - y * sin, ry = x * sin + y * cos;
        x = rx; y = ry;                          // chip rides its ring; text stays upright
      }
      c.position.set(x, y);
      const inv = 1 / Math.max(0.2, this.world.scale.x);
      c.scale.set(Math.min(2.4, inv));
      (c.children[0] as Text).text = chip.label;
      (c.children[1] as Text).text = String(chip.count);
    });
  }

  // ---- camera ----
  private bindPointer(host: HTMLElement): void {
    const canvas = this.app.canvas;
    canvas.style.touchAction = "none";
    const worldXY = (e: { clientX: number; clientY: number }): [number, number] => {
      const rect = canvas.getBoundingClientRect();
      return [(e.clientX - rect.left - this.world.position.x) / this.world.scale.x,
              (e.clientY - rect.top - this.world.position.y) / this.world.scale.y];
    };
    canvas.addEventListener("pointerdown", (e) => {
      this.flyAnim = null;
      const [wx, wy] = worldXY(e);
      const hit = this.hash.pick(wx, wy, this.draw, 10 / this.world.scale.x + 6);
      if (hit >= 0) {                       // grab the node, not the camera
        const s = useGraph.getState();
        this.dragNodeId = hit;
        this.dragRing = s.layout === "rings"
          ? s.rings.findIndex(r => r.members.includes(hit)) : -1;
        s.beginNodeDrag(hit);
        canvas.style.cursor = "grabbing";
        return;
      }
      this.dragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("pointerup", () => {
      this.dragging = false;
      if (this.dragNodeId >= 0) { this.dragNodeId = -1; this.dragRing = -1; canvas.style.cursor = ""; }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (this.dragNodeId >= 0) {
        let [wx, wy] = worldXY(e);
        // rings spin draws rotated copies: store unrotated coordinates so the
        // node lands exactly under the cursor after the spin re-applies
        if (this.dragRing >= 0 && this.spinAngles[this.dragRing]) {
          const a = -this.spinAngles[this.dragRing];
          const cos = Math.cos(a), sin = Math.sin(a);
          [wx, wy] = [wx * cos - wy * sin, wx * sin + wy * cos];
        }
        const i = this.dragNodeId;
        this.cur[i * 2] = wx; this.cur[i * 2 + 1] = wy;
        if (this.from.length > i * 2 + 1) { this.from[i * 2] = wx; this.from[i * 2 + 1] = wy; }
        if (this.target.length > i * 2 + 1) {          // pos array: what Bake persists
          this.target[i * 2] = wx; this.target[i * 2 + 1] = wy;
        }
        this.nodeDragged = true;
        return;
      }
      if (this.dragging) {
        this.world.position.x += e.clientX - this.lastPointer.x;
        this.world.position.y += e.clientY - this.lastPointer.y;
        this.lastPointer = { x: e.clientX, y: e.clientY };
        return;
      }
      const [wx, wy] = worldXY(e);
      const rad = 10 / this.world.scale.x + 6;
      const hit = this.hash.pick(wx, wy, this.draw, rad);
      canvas.style.cursor = hit >= 0 ? "grab" : "";
      useGraph.getState().hover(hit);
    });
    canvas.addEventListener("pointerleave", () => useGraph.getState().hover(-1));
    canvas.addEventListener("click", (e) => {
      const rect = canvas.getBoundingClientRect();
      const wx = (e.clientX - rect.left - this.world.position.x) / this.world.scale.x;
      const wy = (e.clientY - rect.top - this.world.position.y) / this.world.scale.y;
      const hit = this.hash.pick(wx, wy, this.draw, 10 / this.world.scale.x + 6);
      useGraph.getState().select(hit);
    });
    canvas.addEventListener("dblclick", (e) => {
      const s = useGraph.getState();
      if (s.view !== "folders" || !s.rg) return;
      const rect = canvas.getBoundingClientRect();
      const wx = (e.clientX - rect.left - this.world.position.x) / this.world.scale.x;
      const wy = (e.clientY - rect.top - this.world.position.y) / this.world.scale.y;
      const hit = this.hash.pick(wx, wy, this.draw, 10 / this.world.scale.x + 6);
      const folder = hit >= 0 ? s.rg.folderPaths[hit] ?? s.rg.paths[hit] : null;
      if (hit >= 0 && folder) {
        const dir = s.rg.folderPaths[hit] ?? (folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : null);
        if (dir) s.toggleFolder(dir);
      }
    });
    host.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0012);
      const next = Math.min(8, Math.max(0.02, this.world.scale.x * factor));
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const wx = (mx - this.world.position.x) / this.world.scale.x;
      const wy = (my - this.world.position.y) / this.world.scale.y;
      this.world.scale.set(next);
      this.world.position.set(mx - wx * next, my - wy * next);
    }, { passive: false });
  }

  // Fit the camera to the layout's bounding box (used on load and layout switch).
  private fitToContent(pos: Float32Array): void {
    if (!pos.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pos.length; i += 2) {
      if (pos[i] < minX) minX = pos[i];
      if (pos[i] > maxX) maxX = pos[i];
      if (pos[i + 1] < minY) minY = pos[i + 1];
      if (pos[i + 1] > maxY) maxY = pos[i + 1];
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const halfW = Math.max(120, (maxX - minX) / 2), halfH = Math.max(120, (maxY - minY) / 2);
    const scale = Math.min(2.5, Math.max(0.03, Math.min(
      (this.app.screen.width / 2 - 50) / halfW,
      (this.app.screen.height / 2 - 50) / halfH)));
    this.flyAnim = {
      fromX: this.world.position.x, fromY: this.world.position.y,
      toX: this.app.screen.width / 2 - cx * scale,
      toY: this.app.screen.height / 2 - cy * scale,
      fromS: this.world.scale.x, toS: scale,
      t: useGraph.getState().reducedMotion ? 1 : 0,
    };
  }

  private updateFly(dt: number, flyTo: number): void {
    const s = useGraph.getState();
    if (flyTo >= 0 && s.rg) {
      const targetScale = Math.max(this.world.scale.x, 1.1);
      this.flyAnim = {
        fromX: this.world.position.x, fromY: this.world.position.y,
        toX: this.app.screen.width / 2 - this.draw[flyTo * 2] * targetScale,
        toY: this.app.screen.height / 2 - this.draw[flyTo * 2 + 1] * targetScale,
        fromS: this.world.scale.x, toS: targetScale,
        t: s.reducedMotion ? 1 : 0,
      };
      s.clearFly();
    }
    if (this.flyAnim) {
      this.flyAnim.t = Math.min(1, this.flyAnim.t + dt / 350);   // 350 ms camera fly
      const e = easeCubicOut(this.flyAnim.t);
      this.world.position.set(
        this.flyAnim.fromX + (this.flyAnim.toX - this.flyAnim.fromX) * e,
        this.flyAnim.fromY + (this.flyAnim.toY - this.flyAnim.fromY) * e);
      this.world.scale.set(this.flyAnim.fromS + (this.flyAnim.toS - this.flyAnim.fromS) * e);
      if (this.flyAnim.t >= 1) this.flyAnim = null;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.app.destroy(true, { children: true, texture: true });
  }
}
