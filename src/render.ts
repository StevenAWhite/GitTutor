// SVG rendering. Pure string output so the animator can redraw every frame.

import { headId, type Repo } from './model';
import { DX, R, laneRank, type Layout } from './layout';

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
  pos: Map<string, { x: number; y: number }>;
  /** 0..1 per commit (new commits grow in). */
  alpha: Map<string, number>;
}

export interface RenderOpts {
  selection: Set<string>;
  flash?: Set<string>;
}

type P = { x: number; y: number };

function branchOff(p: P, c: P): string {
  if (Math.abs(p.y - c.y) < 1) return `M${p.x},${p.y}L${c.x},${c.y}`;
  const x1 = Math.min(c.x, p.x + DX);
  const mx = (p.x + x1) / 2;
  return `M${p.x},${p.y}C${mx},${p.y} ${mx},${c.y} ${x1},${c.y}L${c.x},${c.y}`;
}

function mergeIn(p: P, c: P): string {
  if (Math.abs(p.y - c.y) < 1) return `M${p.x},${p.y}L${c.x},${c.y}`;
  const x0 = Math.max(p.x, c.x - DX);
  const mx = (x0 + c.x) / 2;
  return `M${p.x},${p.y}L${x0},${p.y}C${mx},${p.y} ${mx},${c.y} ${c.x},${c.y}`;
}

function pillWidth(text: string) {
  return Math.round(text.length * 6.6 + 16);
}

export function renderGraph(repo: Repo, layout: Layout, frame: Frame, opts: RenderOpts): { svg: string; minY: number; maxX: number } {
  const edges: string[] = [];
  const links: string[] = [];
  const nodes: string[] = [];
  const pills: string[] = [];
  const head = headId(repo);
  let minY = 0;
  let maxX = 0;

  for (const id of layout.visible) {
    const c = repo.commits[id];
    const cp = frame.pos.get(id) ?? layout.pos.get(id)!;
    const a = frame.alpha.get(id) ?? 1;
    const orphan = !layout.reach.has(id);
    c.parents.forEach((pid, i) => {
      const pp = frame.pos.get(pid) ?? layout.pos.get(pid);
      if (!pp) return;
      const color = laneColor(i === 0 ? c.lane : repo.commits[pid].lane);
      const d = i === 0 ? branchOff(pp, cp) : mergeIn(pp, cp);
      edges.push(`<path class="edge${orphan ? ' orphan' : ''}" d="${d}" stroke="${color}" opacity="${(orphan ? 0.35 : 0.9) * a}"/>`);
    });
    for (const l of c.links ?? []) {
      const fp = frame.pos.get(l.from) ?? layout.pos.get(l.from);
      if (!fp) continue;
      const my = Math.min(fp.y, cp.y) - 28;
      links.push(`<path class="link link-${l.type}" d="M${fp.x},${fp.y}C${fp.x},${my} ${cp.x},${my} ${cp.x},${cp.y}" opacity="${a}"><title>${l.type} of ${esc(l.from)}</title></path>`);
    }
  }

  for (const id of layout.visible) {
    const c = repo.commits[id];
    const p = frame.pos.get(id) ?? layout.pos.get(id)!;
    const a = frame.alpha.get(id) ?? 1;
    const orphan = !layout.reach.has(id);
    const color = laneColor(c.lane);
    const cls = ['commit'];
    if (orphan) cls.push('orphan');
    if (id === head) cls.push('head');
    if (opts.selection.has(id)) cls.push('selected');
    if (opts.flash?.has(id)) cls.push('flash');
    if (c.parents.length > 1) cls.push('merge');
    const r = R * (0.4 + 0.6 * a);
    const tip = [
      `${id} · ${c.lane}`,
      c.msg,
      c.copyOf ? `copy of ${c.copyOf}` : '',
      c.squashOf ? `squash of ${c.squashOf.join(', ')}` : '',
      c.parents.length > 1 ? `merge of ${c.parents.join(' + ')}` : '',
      orphan ? 'unreachable: no branch or tag points here any more' : '',
    ].filter(Boolean).join('\n');
    nodes.push(
      `<g class="${cls.join(' ')}" data-id="${esc(id)}" transform="translate(${p.x},${p.y})" opacity="${a}">` +
        `<circle class="hit" r="${R + 9}"/>` +
        `<circle class="ring" r="${R + 5}"/>` +
        `<circle class="dot" r="${r}" fill="${color}"/>` +
        `<text class="cid" dy="0.35em">${esc(id)}</text>` +
        `<title>${esc(tip)}</title></g>`,
    );
    maxX = Math.max(maxX, p.x);

    // Branch pills stacked above, tags below.
    const bnames = Object.keys(repo.branches).filter((b) => repo.branches[b] === id)
      .sort((x, y) => (x === repo.head.branch ? -1 : y === repo.head.branch ? 1 : x.localeCompare(y)));
    let y = p.y - R - 10;
    if (repo.head.detached === id) bnames.unshift('');
    for (const b of bnames) {
      const isHead = b === '' || b === repo.head.branch;
      const text = b === '' ? 'HEAD (detached)' : isHead ? `HEAD → ${b}` : b;
      const w = pillWidth(text);
      const fill = b === '' ? '#4b5565' : laneColor(findLaneFor(repo, b));
      pills.push(
        `<g class="pill branch${isHead ? ' is-head' : ''}" data-branch="${esc(b)}" data-id="${esc(id)}" transform="translate(${p.x - w / 2},${y - 18})" opacity="${a}">` +
          `<rect width="${w}" height="18" rx="9" fill="${fill}"/><text x="${w / 2}" y="12.5">${esc(text)}</text></g>`,
      );
      minY = Math.min(minY, y - 22);
      maxX = Math.max(maxX, p.x + w / 2);
      y -= 21;
    }
    let ty = p.y + R + 6;
    for (const t of Object.keys(repo.tags).filter((k) => repo.tags[k] === id)) {
      const w = pillWidth(t) - 4;
      pills.push(
        `<g class="pill tag" transform="translate(${p.x - w / 2},${ty})" opacity="${a}"><rect width="${w}" height="17" rx="3"/><text x="${w / 2}" y="12">${esc(t)}</text></g>`,
      );
      ty += 20;
    }
  }
  return {
    svg: `<g class="edges">${edges.join('')}</g><g class="links">${links.join('')}</g><g class="nodes">${nodes.join('')}</g><g class="pills">${pills.join('')}</g><g class="overlay"></g>`,
    minY,
    maxX,
  };
}

/** A branch's colour is its own lane if it has commits there, else the tip's lane. */
function findLaneFor(repo: Repo, b: string): string {
  const tip = repo.commits[repo.branches[b]];
  return Object.values(repo.commits).some((c) => c.lane === b) ? b : tip.lane;
}
