// SVG rendering. Pure string output so the animator can redraw every frame.
// Geometry is computed in logical space (time along x) and mapped through the
// layout's View, so the same code draws horizontal and vertical graphs. Text is
// placed in screen space so it is never rotated.

import { headId, type Repo } from './model';
import { DX, R, laneRank, type Layout, type View } from './layout';

const FEATURE_COLORS = ['#2fbf8a', '#e0559a', '#d49a1c', '#5b7ce0', '#c75b4a', '#6fae3c', '#b05fd1', '#1f9fb0'];

export function laneColor(name: string): string {
  switch (laneRank(name)) {
    case 0: return '#4a9fe0';
    case 1: return '#f07c2e';
    case 2: return '#22b8bf';
    case 3: return '#9b6fe0';
    case 5: return '#8a94a6';
  }
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FEATURE_COLORS[h % FEATURE_COLORS.length];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface Frame {
  /** Logical positions. */
  pos: Map<string, { x: number; y: number }>;
  /** 0..1 per commit (new commits grow in). */
  alpha: Map<string, number>;
}

export interface RenderOpts {
  selection: Set<string>;
  /** 'minimal': quiet text labels, ids on hover. 'full': pills and ids everywhere. */
  labels?: 'minimal' | 'full';
  flash?: Set<string>;
}

export interface BBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type P = { x: number; y: number };
type Seg = ['M' | 'L', P] | ['C', P, P, P];

/** Build an SVG path from logical segments, mapped to the screen. */
export function pathD(view: View, segs: Seg[]): string {
  return segs
    .map(([op, ...pts]) => op + pts.map((p) => {
      const s = view.toScreen(p);
      return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
    }).join(' '))
    .join('');
}

/** Line leaving a parent for a commit on another lane: the bend sits near the parent. */
export function branchOff(p: P, c: P): Seg[] {
  if (Math.abs(p.y - c.y) < 1) return [['M', p], ['L', c]];
  const x1 = Math.min(c.x, p.x + DX);
  const mx = (p.x + x1) / 2;
  return [['M', p], ['C', { x: mx, y: p.y }, { x: mx, y: c.y }, { x: x1, y: c.y }], ['L', c]];
}

/** Merge line: runs along the source lane, bending in just before the merge commit. */
export function mergeIn(p: P, c: P): Seg[] {
  if (Math.abs(p.y - c.y) < 1) return [['M', p], ['L', c]];
  const x0 = Math.max(p.x, c.x - DX);
  const mx = (x0 + c.x) / 2;
  return [['M', p], ['L', { x: x0, y: p.y }], ['C', { x: mx, y: p.y }, { x: mx, y: c.y }, c]];
}

function pillWidth(text: string) {
  return Math.round(text.length * 6.6 + 16);
}

const textWidth = (t: string, px = 6.4) => t.length * px;

export function renderGraph(repo: Repo, layout: Layout, frame: Frame, opts: RenderOpts): { svg: string; bbox: BBox } {
  const view = layout.view;
  const vertical = view.orientation === 'vertical';
  const edges: string[] = [];
  const links: string[] = [];
  const nodes: string[] = [];
  const labels: string[] = [];
  const head = headId(repo);
  const box: BBox = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (x0: number, y0: number, x1: number, y1: number) => {
    box.x0 = Math.min(box.x0, x0);
    box.y0 = Math.min(box.y0, y0);
    box.x1 = Math.max(box.x1, x1);
    box.y1 = Math.max(box.y1, y1);
  };
  const lpos = (id: string) => frame.pos.get(id) ?? layout.pos.get(id);

  for (const id of layout.visible) {
    const c = repo.commits[id];
    const cp = lpos(id)!;
    const a = frame.alpha.get(id) ?? 1;
    const orphan = !layout.reach.has(id);
    c.parents.forEach((pid, i) => {
      const pp = lpos(pid);
      if (!pp) return;
      const color = laneColor(i === 0 ? c.lane : repo.commits[pid].lane);
      const d = pathD(view, i === 0 ? branchOff(pp, cp) : mergeIn(pp, cp));
      edges.push(`<path class="edge${orphan ? ' orphan' : ''}" d="${d}" stroke="${color}" opacity="${(orphan ? 0.35 : 0.9) * a}"/>`);
    });
    for (const l of c.links ?? []) {
      const fp = lpos(l.from);
      if (!fp) continue;
      // Arc bulges "above" the lanes in logical space (to the left when vertical).
      const my = Math.min(fp.y, cp.y) - 28;
      const d = pathD(view, [['M', fp], ['C', { x: fp.x, y: my }, { x: cp.x, y: my }, cp]]);
      links.push(`<path class="link link-${l.type}" d="${d}" opacity="${a}"><title>${l.type} of ${esc(l.from)}</title></path>`);
    }
  }

  for (const id of layout.visible) {
    const c = repo.commits[id];
    const s = view.toScreen(lpos(id)!);
    const a = frame.alpha.get(id) ?? 1;
    const orphan = !layout.reach.has(id);
    const cls = ['commit'];
    if (orphan) cls.push('orphan');
    if (id === head) cls.push('head');
    if (opts.selection.has(id)) cls.push('selected');
    if (opts.flash?.has(id)) cls.push('flash');
    if (c.parents.length > 1) cls.push('merge');
    const tip = [
      `${id} · ${c.lane}`,
      c.msg,
      c.copyOf ? `copy of ${c.copyOf}` : '',
      c.squashOf ? `squash of ${c.squashOf.join(', ')}` : '',
      c.parents.length > 1 ? `merge of ${c.parents.join(' + ')}` : '',
      orphan ? 'unreachable: no branch or tag points here any more' : '',
    ].filter(Boolean).join('\n');
    nodes.push(
      `<g class="${cls.join(' ')}" data-id="${esc(id)}" transform="translate(${s.x.toFixed(1)},${s.y.toFixed(1)})" opacity="${a}">` +
        `<circle class="hit" r="${R + 9}"/>` +
        `<circle class="ring" r="${R + 5}"/>` +
        `<circle class="dot" r="${R * (0.4 + 0.6 * a)}" fill="${laneColor(c.lane)}"/>` +
        `<text class="cid" dy="0.35em">${esc(id)}</text>` +
        `<title>${esc(tip)}</title></g>`,
    );
    grow(s.x - R - 8, s.y - R - 8, s.x + R + 8, s.y + R + 8);

    const names = Object.keys(repo.branches).filter((b) => repo.branches[b] === id)
      .sort((x, y) => (x === repo.head.branch ? -1 : y === repo.head.branch ? 1 : x.localeCompare(y)));
    if (repo.head.detached === id) names.unshift('');
    const tags = Object.keys(repo.tags).filter((k) => repo.tags[k] === id);
    if (opts.labels === 'full') fullLabels(repo, s, a, names, tags, labels, grow);
    else quietLabels(repo, layout, id, s, a, names, tags, vertical, labels, grow);
  }
  if (!isFinite(box.x0)) Object.assign(box, { x0: 0, y0: 0, x1: 100, y1: 100 });
  return {
    svg: `<g class="edges">${edges.join('')}</g><g class="links">${links.join('')}</g><g class="nodes">${nodes.join('')}</g><g class="labels">${labels.join('')}</g><g class="overlay"></g>`,
    bbox: box,
  };
}

type Grow = (x0: number, y0: number, x1: number, y1: number) => void;

/** Full labels: filled pills stacked above the commit, tag boxes below. */
function fullLabels(repo: Repo, s: P, a: number, names: string[], tags: string[], out: string[], grow: Grow) {
  let y = s.y - R - 10;
  for (const b of names) {
    const isHead = b === '' || b === repo.head.branch;
    const text = b === '' ? 'HEAD (detached)' : isHead ? `HEAD → ${b}` : b;
    const w = pillWidth(text);
    const fill = b === '' ? '#4b5565' : laneColor(findLaneFor(repo, b));
    out.push(
      `<g class="pill branch${isHead ? ' is-head' : ''}" transform="translate(${s.x - w / 2},${y - 18})" opacity="${a}">` +
        `<rect width="${w}" height="18" rx="9" fill="${fill}"/><text x="${w / 2}" y="12.5">${esc(text)}</text></g>`,
    );
    grow(s.x - w / 2, y - 20, s.x + w / 2, y);
    y -= 21;
  }
  let ty = s.y + R + 6;
  for (const t of tags) {
    const w = pillWidth(t) - 4;
    out.push(`<g class="pill tag" transform="translate(${s.x - w / 2},${ty})" opacity="${a}"><rect width="${w}" height="17" rx="3"/><text x="${w / 2}" y="12">${esc(t)}</text></g>`);
    grow(s.x - w / 2, ty, s.x + w / 2, ty + 18);
    ty += 20;
  }
}

/**
 * Minimal labels: branch names as small coloured text just past the tip in the
 * direction of time (right when horizontal, above when vertical), or to the
 * side when the line continues; tags as muted text underneath.
 */
function quietLabels(repo: Repo, layout: Layout, id: string, s: P, a: number, names: string[], tags: string[], vertical: boolean, out: string[], grow: Grow) {
  if (names.length) {
    const home = layout.pos.get(id)!;
    // Is the next slot along time occupied on this lane? Then label sideways.
    const blocked = [...layout.pos.values()].some((q) => Math.abs(q.y - home.y) < 1 && Math.abs(q.x - (home.x + DX)) < 1);
    const lh = 14;
    const ahead = vertical ? !blocked : blocked; // true = stack above the node
    names.forEach((b, i) => {
      const isHead = b === '' || b === repo.head.branch;
      const text = b === '' ? '● HEAD' : isHead ? `● ${b}` : b;
      const fill = b === '' ? 'var(--muted)' : laneColor(findLaneFor(repo, b));
      const w = textWidth(text);
      let x: number, y: number, anchor: string;
      if (ahead) {
        [x, y, anchor] = [s.x, s.y - R - 8 - (names.length - 1 - i) * lh, 'middle'];
        grow(x - w / 2, y - 11, x + w / 2, y + 3);
      } else {
        [x, y, anchor] = [s.x + R + 7, s.y + 4 + (i - (names.length - 1) / 2) * lh, 'start'];
        grow(x, y - 11, x + w, y + 3);
      }
      out.push(`<text class="blabel${isHead ? ' is-head' : ''}" x="${x}" y="${y}" text-anchor="${anchor}" fill="${fill}" opacity="${a}">${esc(text)}</text>`);
    });
  }
  if (tags.length) {
    const t = tags.join(', ');
    // Vertical: put tags to the left so they don't sit on the line to the previous commit.
    const [x, y, anchor] = vertical ? [s.x - R - 6, s.y + 4, 'end'] : [s.x, s.y + R + 13, 'middle'];
    out.push(`<text class="tlabel" x="${x}" y="${y}" text-anchor="${anchor}" opacity="${a}">${esc(t)}</text>`);
    const w = textWidth(t, 6);
    grow(vertical ? x - w : x - w / 2, y - 10, vertical ? x : x + w / 2, y + 3);
  }
}

/** A branch's colour is its own lane if it has commits there, else the tip's lane. */
function findLaneFor(repo: Repo, b: string): string {
  const tip = repo.commits[repo.branches[b]];
  return Object.values(repo.commits).some((c) => c.lane === b) ? b : tip.lane;
}
