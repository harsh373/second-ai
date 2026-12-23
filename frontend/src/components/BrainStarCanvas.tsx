import { useEffect, useRef } from 'react';
import type { BrainEdge, BrainNode } from '../api/brain.api';
import { layoutGraph, type Point } from '../utility/brainGraph';
import { nodeHasContradiction } from '../utility/nodeGap';

interface Props {
  nodes: BrainNode[];
  edges: BrainEdge[];
  /** Stars that match the filter and search. null means all of them. */
  matched: Set<string> | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Height covered by the header and top controls. */
  topInset: number;
}

interface Star {
  node: BrainNode;
  pos: Point;
  r: number;
  tension: boolean;
  score: number;
  phase: number;
}

interface Scene {
  stars: Star[];
  byId: Map<string, Star>;
  edges: BrainEdge[];
  hubs: Set<string>;
}

interface Camera {
  x: number;
  y: number;
  k: number;
}

const GREEN = '#10b981';
const RED = '#ef4444';
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

function buildScene(nodes: BrainNode[], edges: BrainEdge[]): Scene {
  const positions = layoutGraph(nodes.map((n) => n.id), edges);
  const degree = new Map<string, number>();
  for (const e of edges) {
    degree.set(e.source_node_id, (degree.get(e.source_node_id) ?? 0) + 1);
    degree.set(e.target_node_id, (degree.get(e.target_node_id) ?? 0) + 1);
  }
  const stars = nodes.map((node, i) => {
    const d = degree.get(node.id) ?? 0;
    const tension = nodeHasContradiction(node);
    // Pinned and tension stars never shrink to a footnote, even with no links.
    const floor = node.is_pinned || tension ? 6 : 0;
    return {
      node,
      pos: positions.get(node.id)!,
      r: Math.max(3 + Math.min(d, 8) * 0.9 + (node.is_pinned ? 2.5 : 0), floor),
      tension,
      score: d + (node.is_pinned ? 10 : 0) + (tension ? 9 : 0),
      phase: i * 1.7,
    };
  });
  const hubs = new Set(
    [...stars].sort((a, b) => b.score - a.score).slice(0, 5).map((s) => s.node.id),
  );
  return { stars, byId: new Map(stars.map((s) => [s.node.id, s])), edges, hubs };
}

// Glows are drawn once and reused: building gradients every frame is slow on phones.
function glowSprite(color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `${color}88`);
  grad.addColorStop(0.35, `${color}33`);
  grad.addColorStop(1, `${color}00`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

export default function BrainStarCanvas(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  const api = useRef<{ update: () => void; recenter: () => void } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sprites = {
      green: glowSprite(GREEN),
      red: glowSprite(RED),
      white: glowSprite('#e8eaed'),
      slate: glowSprite('#64748b'),
    };
    let scene = buildScene(propsRef.current.nodes, propsRef.current.edges);
    let seen = { nodes: propsRef.current.nodes, edges: propsRef.current.edges };
    let selected: string | null = null;
    let width = 0;
    let height = 0;
    let fitK = 1;
    const cam: Camera = { x: 0, y: 0, k: 1 };
    let target: Camera = { ...cam };
    let touched = false;
    let dirty = true;
    let last = 0;
    let frame = 0;
    const alpha = new Map<string, number>();
    let ghosts: { star: Star; start: number }[] = [];

    // The part of the screen not covered by controls, tab bar or the inspector.
    function view() {
      const wide = width >= 768;
      const open = propsRef.current.selectedId !== null;
      const top = propsRef.current.topInset;
      const right = width - (open && wide ? 392 : 0);
      const bottom = height - (open && !wide ? height * 0.56 : wide ? 24 : 76);
      return { left: 0, top, right, bottom: Math.max(bottom, top + 80) };
    }

    function fit(): Camera {
      const v = view();
      if (scene.stars.length === 0) return { x: width / 2, y: height / 2, k: 1 };
      const xs = scene.stars.map((s) => s.pos.x);
      const ys = scene.stars.map((s) => s.pos.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const k = clamp(
        Math.min(
          (v.right - v.left - 80) / Math.max(maxX - minX, 1),
          (v.bottom - v.top - 80) / Math.max(maxY - minY, 1),
        ),
        0.15,
        1.6,
      );
      return {
        k,
        x: (v.left + v.right) / 2 - ((minX + maxX) / 2) * k,
        y: (v.top + v.bottom) / 2 - ((minY + maxY) / 2) * k,
      };
    }

    function refit() {
      target = fit();
      fitK = target.k;
    }

    function focus(id: string) {
      const s = scene.byId.get(id);
      if (!s) return;
      const v = view();
      const k = Math.max(target.k, 1);
      target = {
        k,
        x: (v.left + v.right) / 2 - s.pos.x * k,
        y: (v.top + v.bottom) / 2 - s.pos.y * k,
      };
      touched = true;
    }

    function update() {
      const p = propsRef.current;
      if (p.nodes !== seen.nodes || p.edges !== seen.edges) {
        const next = buildScene(p.nodes, p.edges);
        for (const s of scene.stars) {
          if (!next.byId.has(s.node.id)) {
            // Copy the position: a new layout must not move the fading star.
            ghosts.push({ star: { ...s, pos: { ...s.pos } }, start: performance.now() });
          }
        }
        const wasEmpty = scene.stars.length === 0;
        scene = next;
        seen = { nodes: p.nodes, edges: p.edges };
        if (wasEmpty) refit();
      }
      if (p.selectedId !== selected) {
        selected = p.selectedId;
        if (selected) focus(selected);
      }
      if (!touched) refit();
      dirty = true;
    }

    function draw(now: number) {
      const still = motion.matches;
      const light = document.documentElement.dataset.theme === 'light';
      const ink = light ? '#334155' : '#e8eaed';
      const { matched, selectedId } = propsRef.current;
      const dpr = window.devicePixelRatio || 1;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.clearRect(0, 0, width, height);

      if (scene.stars.length === 0) {
        ctx!.fillStyle = ink;
        for (let i = 0; i < 70; i++) {
          ctx!.globalAlpha = 0.08 + (still ? 0 : 0.06 * Math.sin(now / 900 + i));
          ctx!.fillRect((i * 137.5) % width, (i * 89.3 + i * i * 7) % height, 2, 2);
        }
        ctx!.globalAlpha = 1;
      }

      const near = new Set<string>();
      if (selectedId) {
        near.add(selectedId);
        for (const e of scene.edges) {
          if (e.source_node_id === selectedId) near.add(e.target_node_id);
          if (e.target_node_id === selectedId) near.add(e.source_node_id);
        }
      }

      const screen = (s: Star) => ({
        x: s.pos.x * cam.k + cam.x + (still ? 0 : Math.sin(now / 2600 + s.phase) * 1.5),
        y: s.pos.y * cam.k + cam.y + (still ? 0 : Math.cos(now / 3100 + s.phase) * 1.5),
      });

      for (const s of scene.stars) {
        const id = s.node.id;
        const lit = selectedId ? near.has(id) : matched ? matched.has(id) : true;
        const goal = lit ? 1 : 0.18;
        const current = alpha.get(id) ?? goal;
        const next = still || Math.abs(goal - current) < 0.02 ? goal : current + (goal - current) * 0.2;
        if (next !== goal) dirty = true;
        alpha.set(id, next);
      }

      const pills: { x: number; y: number; text: string }[] = [];
      for (const e of scene.edges) {
        const a = scene.byId.get(e.source_node_id);
        const b = scene.byId.get(e.target_node_id);
        if (!a || !b) continue;
        const p = screen(a);
        const q = screen(b);
        const active = e.source_node_id === selectedId || e.target_node_id === selectedId;
        ctx!.globalAlpha = active
          ? 0.7
          : 0.12 * Math.min(alpha.get(a.node.id) ?? 1, alpha.get(b.node.id) ?? 1) * (light ? 1.8 : 1);
        ctx!.strokeStyle = ink;
        ctx!.lineWidth = active ? 1.2 : 1;
        ctx!.beginPath();
        ctx!.moveTo(p.x, p.y);
        ctx!.lineTo(q.x, q.y);
        ctx!.stroke();
        if (active) {
          pills.push({
            x: (p.x + q.x) / 2,
            y: (p.y + q.y) / 2,
            // The arrow points from source to target.
            text: q.x >= p.x ? `${e.relation} →` : `← ${e.relation}`,
          });
        }
      }

      const zoom = Math.sqrt(clamp(cam.k, 0.5, 2.5));
      const paint = (s: Star, a: number, shrink: number) => {
        const p = screen(s);
        const r = s.r * zoom * shrink;
        const pinned = s.node.is_pinned;
        const dim = s.node.is_active ? 1 : 0.45;
        const sprite = pinned ? sprites.green : light ? sprites.slate : sprites.white;
        const twinkle = still ? 1 : 0.85 + 0.15 * Math.sin(now / 1100 + s.phase);
        const glow = r * (pinned ? 5.5 : 3.6);
        ctx!.globalAlpha = a * dim * twinkle;
        ctx!.drawImage(sprite, p.x - glow, p.y - glow, glow * 2, glow * 2);
        if (s.tension) {
          const pulse = still ? 0.5 : (Math.sin(now / 420 + s.phase) + 1) / 2;
          const halo = r * (4 + pulse * 1.5);
          ctx!.globalAlpha = a * (0.6 + pulse * 0.4);
          ctx!.drawImage(sprites.red, p.x - halo, p.y - halo, halo * 2, halo * 2);
          ctx!.strokeStyle = RED;
          ctx!.lineWidth = 1.2;
          ctx!.beginPath();
          ctx!.arc(p.x, p.y, r + 3 + pulse * 2, 0, Math.PI * 2);
          ctx!.stroke();
        }
        ctx!.globalAlpha = a * dim;
        ctx!.fillStyle = pinned ? GREEN : ink;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx!.fill();
        if (s.node.id === selectedId) {
          ctx!.globalAlpha = 1;
          ctx!.strokeStyle = ink;
          ctx!.lineWidth = 1.5;
          ctx!.beginPath();
          ctx!.arc(p.x, p.y, r + 7, 0, Math.PI * 2);
          ctx!.stroke();
        }
      };
      for (const s of scene.stars) paint(s, alpha.get(s.node.id) ?? 1, 1);

      ghosts = ghosts.filter((g) => !still && now - g.start < 450);
      for (const g of ghosts) {
        const left = 1 - (now - g.start) / 450;
        paint(g.star, left, left);
        dirty = true;
      }

      // Labels: most important first, and never on top of each other.
      ctx!.textAlign = 'center';
      ctx!.textBaseline = 'top';
      ctx!.font = '500 11px -apple-system, system-ui, sans-serif';
      const zoomed = clamp((cam.k / fitK - 1.25) / 0.6, 0, 1);
      const boxes: { l: number; r: number; t: number; b: number }[] = [];
      const rank = (s: Star) =>
        (s.node.id === selectedId ? 1000 : near.has(s.node.id) ? 500 : 0) + s.score;
      for (const s of [...scene.stars].sort((a, b) => rank(b) - rank(a))) {
        const id = s.node.id;
        const forced = selectedId ? near.has(id) : matched ? matched.has(id) : scene.hubs.has(id);
        const strength = (forced ? 1 : zoomed) * (alpha.get(id) ?? 1);
        if (strength < 0.3) continue;
        const p = screen(s);
        if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) continue;
        const text = s.node.title.length > 26 ? `${s.node.title.slice(0, 25)}…` : s.node.title;
        const half = ctx!.measureText(text).width / 2;
        const x = clamp(p.x, half + 6, Math.max(width - half - 6, half + 6));
        const t = p.y + s.r * zoom + 6;
        const box = { l: x - half - 4, r: x + half + 4, t, b: t + 14 };
        if (boxes.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t)) continue;
        boxes.push(box);
        ctx!.globalAlpha = strength * 0.9;
        ctx!.fillStyle = ink;
        ctx!.fillText(text, x, t);
      }

      ctx!.textBaseline = 'middle';
      ctx!.font = '600 10px -apple-system, system-ui, sans-serif';
      for (const pill of pills) {
        const w = ctx!.measureText(pill.text).width + 14;
        ctx!.globalAlpha = 0.94;
        ctx!.fillStyle = light ? '#ffffff' : '#191c1b';
        ctx!.beginPath();
        ctx!.roundRect(pill.x - w / 2, pill.y - 9, w, 18, 9);
        ctx!.fill();
        ctx!.fillStyle = pill.text.includes('contradicts') ? RED : ink;
        ctx!.fillText(pill.text, pill.x, pill.y + 0.5);
      }
      ctx!.globalAlpha = 1;
    }

    function loop(now: number) {
      frame = requestAnimationFrame(loop);
      const ease = motion.matches ? 1 : 0.18;
      const moving =
        Math.abs(target.x - cam.x) > 0.3 ||
        Math.abs(target.y - cam.y) > 0.3 ||
        Math.abs(target.k - cam.k) > 0.002;
      if (moving) {
        cam.x += (target.x - cam.x) * ease;
        cam.y += (target.y - cam.y) * ease;
        cam.k += (target.k - cam.k) * ease;
      }
      // Full frame rate while something moves; about 30fps for ambient twinkle to save battery.
      if (!moving && !dirty && (motion.matches || now - last < 32)) return;
      dirty = false;
      last = now;
      draw(now);
    }

    function resize() {
      const rect = canvas!.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      width = rect.width;
      height = rect.height;
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      if (!touched) {
        refit();
        Object.assign(cam, target);
      }
      dirty = true;
    }

    // ---------- gestures ----------
    const pointers = new Map<number, Point>();
    let start: Point = { x: 0, y: 0 };
    let tap = false;

    const local = (e: PointerEvent | WheelEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    function zoomAt(at: Point, factor: number) {
      const k = clamp(cam.k * factor, 0.15, 4);
      const ratio = k / cam.k;
      cam.x = at.x - (at.x - cam.x) * ratio;
      cam.y = at.y - (at.y - cam.y) * ratio;
      cam.k = k;
    }

    function manual() {
      target = { ...cam };
      touched = true;
      dirty = true;
    }

    function down(e: PointerEvent) {
      canvas!.setPointerCapture(e.pointerId);
      const p = local(e);
      pointers.set(e.pointerId, p);
      tap = pointers.size === 1;
      start = p;
    }

    function move(e: PointerEvent) {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const next = local(e);
      const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
      pointers.set(e.pointerId, next);
      if (tap && Math.hypot(next.x - start.x, next.y - start.y) < 6) return;
      tap = false;
      if (other) {
        const before = Math.hypot(prev.x - other.x, prev.y - other.y);
        const after = Math.hypot(next.x - other.x, next.y - other.y);
        cam.x += (next.x - prev.x) / 2;
        cam.y += (next.y - prev.y) / 2;
        if (before > 0) zoomAt({ x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 }, after / before);
      } else {
        cam.x += next.x - prev.x;
        cam.y += next.y - prev.y;
      }
      manual();
    }

    function up(e: PointerEvent) {
      if (!pointers.delete(e.pointerId) || !tap || e.type === 'pointercancel') return;
      tap = false;
      const p = local(e);
      let best: string | null = null;
      let bestD = Infinity;
      for (const s of scene.stars) {
        const d = Math.hypot(s.pos.x * cam.k + cam.x - p.x, s.pos.y * cam.k + cam.y - p.y);
        if (d < Math.max(s.r * 2, 22) && d < bestD) {
          best = s.node.id;
          bestD = d;
        }
      }
      propsRef.current.onSelect(best);
    }

    function wheel(e: WheelEvent) {
      e.preventDefault();
      // Trackpad pinch arrives as ctrl + wheel with much smaller steps.
      zoomAt(local(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
      manual();
    }

    const redraw = () => {
      dirty = true;
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const themeObserver = new MutationObserver(redraw);
    themeObserver.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    motion.addEventListener('change', redraw);

    api.current = {
      update,
      recenter() {
        touched = false;
        refit();
        dirty = true;
      },
    };
    resize();
    update();
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      themeObserver.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
      motion.removeEventListener('change', redraw);
      api.current = null;
    };
  }, []);

  // The engine lives across renders; it only needs to hear that props changed.
  useEffect(() => {
    propsRef.current = props;
    api.current?.update();
  });

  return (
    <>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Star graph of ${props.nodes.length} memories. Switch to List view for keyboard access.`}
        className="fixed inset-0 block h-full w-full touch-none select-none"
      />
      {props.selectedId === null && props.nodes.length > 0 && (
        <button
          type="button"
          onClick={() => api.current?.recenter()}
          aria-label="Recenter"
          title="Recenter"
          className="liquid-glass fixed right-4 bottom-[calc(var(--nav-h)+1rem)] z-10 grid size-11 place-items-center rounded-full"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
          </svg>
        </button>
      )}
    </>
  );
}