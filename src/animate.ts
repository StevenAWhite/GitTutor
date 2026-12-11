// Tweens the graph from the previous layout to the new one. Existing commits
// slide; new commits grow out of their parent; rebased / cherry-picked copies
// fly from their original commit, one after another, so a rebase reads as
// "these commits are replayed onto the new base".

import type { Repo } from './model';
import type { Layout } from './layout';
import type { Frame } from './render';

type P = { x: number; y: number };

interface Track {
  from: P;
  to: P;
  a0: number;
  delay: number;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Animator {
  private raf = 0;
  private tracks = new Map<string, Track>();
  private start = 0;
  private duration = 0;
  private onFrame: ((f: Frame) => void) | null = null;
  private target: Layout | null = null;

  constructor(private reduceMotion = () => false) {}

  get running() {
    return this.raf !== 0;
  }

  /** Begin animating to `layout`. `prev` is what's on screen now. */
  run(prev: Map<string, P> | null, repo: Repo, layout: Layout, onFrame: (f: Frame) => void, speed = 1) {
    this.finish(false);
    this.onFrame = onFrame;
    this.target = layout;
    if (!prev || this.reduceMotion()) {
      onFrame(finalFrame(layout));
      return;
    }
    const fresh = layout.visible.filter((id) => !prev.has(id)).sort((a, b) => repo.commits[a].seq - repo.commits[b].seq);
    const copies = fresh.filter((id) => repo.commits[id].copyOf && prev.has(repo.commits[id].copyOf!));
    const stagger = Math.min(220, 1400 / Math.max(1, fresh.length)) / speed;
    const base = 380 / speed;
    this.tracks.clear();
    let maxEnd = base;
    for (const id of layout.visible) {
      const to = layout.pos.get(id)!;
      let from = prev.get(id);
      let a0 = 1;
      let delay = 0;
      if (!from) {
        const c = repo.commits[id];
        const i = fresh.indexOf(id);
        delay = (copies.length ? 200 / speed : 0) + i * stagger;
        if (c.copyOf && prev.has(c.copyOf)) from = prev.get(c.copyOf)!;
        else {
          const p = c.parents.find((x) => prev.has(x) || layout.pos.has(x));
          from = (p && (prev.get(p) ?? layout.pos.get(p))) || to;
          a0 = 0;
        }
      }
      this.tracks.set(id, { from, to, a0, delay });
      maxEnd = Math.max(maxEnd, delay + base);
    }
    this.duration = maxEnd;
    this.start = performance.now();
    const tick = (now: number) => {
      const t = now - this.start;
      this.onFrame?.(this.frameAt(t, base));
      if (t >= this.duration) {
        this.raf = 0;
        return;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private frameAt(t: number, base: number): Frame {
    const pos = new Map<string, P>();
    const alpha = new Map<string, number>();
    for (const [id, tr] of this.tracks) {
      const k = ease(Math.min(1, Math.max(0, (t - tr.delay) / base)));
      pos.set(id, { x: tr.from.x + (tr.to.x - tr.from.x) * k, y: tr.from.y + (tr.to.y - tr.from.y) * k });
      alpha.set(id, tr.a0 + (1 - tr.a0) * k);
    }
    return { pos, alpha };
  }

  /** Jump to the end state of any running animation. */
  finish(draw = true) {
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      if (draw && this.target && this.onFrame) this.onFrame(finalFrame(this.target));
    }
  }
}

export function finalFrame(layout: Layout): Frame {
  return { pos: layout.pos, alpha: new Map() };
}
