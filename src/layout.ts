// Deterministic swim-lane layout. x = commit depth (parents always left of
// children); rows grouped in Gitflow order and packed when lanes don't overlap.

import { reachable, type Repo } from './model';

export const DX = 76;
export const DY = 84;
export const R = 15;
export const PAD_L = 56;
export const PAD_T = 64;

export interface Lane {
  name: string;
  rank: number;
  start: number;
  end: number;
  firstSeq: number;
  row: number;
}

export type Orientation = 'horizontal' | 'vertical';
type Pt = { x: number; y: number };

/**
 * Layout works in "logical" coordinates (time along x, lanes along y). A View
 * maps them to the screen. Vertical = rotated: lanes left→right (main first),
 * newest commits at the top, like a classic Gitflow diagram.
 */
export interface View {
  orientation: Orientation;
  toScreen(p: Pt): Pt;
  toLogical(p: Pt): Pt;
}

export function makeView(orientation: Orientation, logicalWidth: number): View {
  if (orientation === 'vertical') {
    return {
      orientation,
      toScreen: (p) => ({ x: p.y, y: logicalWidth - p.x }),
      toLogical: (s) => ({ x: logicalWidth - s.y, y: s.x }),
    };
  }
  return { orientation, toScreen: (p) => ({ x: p.x, y: p.y }), toLogical: (s) => ({ x: s.x, y: s.y }) };
}

export interface Layout {
  view: View;
  pos: Map<string, { x: number; y: number }>;
  col: Map<string, number>;
  lanes: Map<string, Lane>;
  reach: Set<string>;
  visible: string[];
  rows: number;
  width: number;
  height: number;
}

export function laneRank(name: string): number {
  const n = name.toLowerCase();
  if (/^(main|master|trunk)$/.test(n)) return 0;
  if (n.startsWith('hotfix')) return 1;
  if (n.startsWith('release')) return 2;
  if (/^(develop|dev|development)$/.test(n)) return 3;
  if (n === 'detached') return 5;
  return 4;
}

export function computeLayout(repo: Repo, showUnreachable = true, orientation: Orientation = 'horizontal'): Layout {
  const reach = reachable(repo);
  const visible = repo.order.filter((id) => repo.commits[id] && (showUnreachable || reach.has(id)));
  const vis = new Set(visible);
  const col = new Map<string, number>();
  for (const id of visible) {
    let m = -1;
    for (const p of repo.commits[id].parents) if (col.has(p)) m = Math.max(m, col.get(p)!);
    col.set(id, m + 1);
  }

  // Unreachable commits (left behind by rebase / squash / reset) get their own
  // row beside their lane so they never sit underneath the live commits.
  const laneOf = (id: string) => (reach.has(id) ? repo.commits[id].lane : `${repo.commits[id].lane}\u0000old`);
  const lanes = new Map<string, Lane>();
  for (const id of visible) {
    const c = repo.commits[id];
    const x = col.get(id)!;
    const key = laneOf(id);
    let L = lanes.get(key);
    if (!L) {
      L = { name: key, rank: laneRank(c.lane) + (reach.has(id) ? 0 : 0.5), start: x, end: x, firstSeq: c.seq, row: 0 };
      lanes.set(key, L);
    }
    L.start = Math.min(L.start, x);
    L.end = Math.max(L.end, x);
  }
  // A merge line runs along the source lane's row until just before the merge commit.
  for (const id of visible) {
    const c = repo.commits[id];
    c.parents.slice(1).forEach((p) => {
      if (!vis.has(p)) return;
      const L = lanes.get(laneOf(p))!;
      if (L.name !== laneOf(id)) L.end = Math.max(L.end, col.get(id)! - 1);
    });
  }

  const sorted = [...lanes.values()].sort((a, b) => a.rank - b.rank || a.start - b.start || a.firstSeq - b.firstSeq);
  let base = 0;
  for (let i = 0; i < sorted.length; ) {
    const rank = sorted[i].rank;
    const ends: number[] = [];
    for (; i < sorted.length && sorted[i].rank === rank; i++) {
      const L = sorted[i];
      let r = ends.findIndex((e) => e < L.start);
      if (r < 0) {
        r = ends.length;
        ends.push(L.end);
      } else ends[r] = L.end;
      L.row = base + r;
    }
    base += ends.length;
  }

  const pos = new Map<string, { x: number; y: number }>();
  let maxCol = 0;
  for (const id of visible) {
    const x = col.get(id)!;
    maxCol = Math.max(maxCol, x);
    pos.set(id, { x: PAD_L + x * DX, y: PAD_T + lanes.get(laneOf(id))!.row * DY });
  }
  const width = PAD_L * 2 + maxCol * DX + 180;
  return {
    view: makeView(orientation, width),
    pos, col, lanes, reach, visible,
    rows: base,
    width,
    height: PAD_T + Math.max(1, base) * DY + 20,
  };
}
