// Pure commit-graph model. No DOM. All state is plain JSON so it can be cloned,
// saved to a file and compared.

export type LinkType = 'squash' | 'cherry' | 'revert';

export interface Commit {
  id: string;
  parents: string[];
  /** Branch the commit was made on; decides its swim lane. */
  lane: string;
  msg: string;
  seq: number;
  /** For rebased / rewritten copies (C3' is a copy of C3). */
  copyOf?: string;
  /** Dashed "came from" links (squash merge, cherry-pick, revert). */
  links?: { type: LinkType; from: string }[];
  /** For a squash of a chain: the commits it replaced. */
  squashOf?: string[];
}

export type Head = { branch: string; detached?: undefined } | { detached: string; branch?: undefined };

export interface Repo {
  commits: Record<string, Commit>;
  order: string[];
  branches: Record<string, string>;
  tags: Record<string, string>;
  head: Head;
  counter: number;
  seq: number;
}

export type MergeMode = 'ff' | 'ff-only' | 'no-ff' | 'squash';

export class GitError extends Error {
  /** Optional structured hint the UI can act on (e.g. offer a rebase). */
  constructor(message: string, public hint?: { kind: 'rebase-then-ff'; src: string; target: string }) {
    super(message);
  }
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function createRepo(): Repo {
  const repo: Repo = { commits: {}, order: [], branches: {}, tags: {}, head: { branch: 'main' }, counter: 0, seq: 0 };
  const c = newCommit(repo, [], 'main', 'Initial commit');
  repo.branches.main = c.id;
  return repo;
}

export function cloneRepo(repo: Repo): Repo {
  return JSON.parse(JSON.stringify(repo));
}

function newCommit(repo: Repo, parents: string[], lane: string, msg: string, extra: Partial<Commit> = {}): Commit {
  const id = extra.id ?? `C${++repo.counter}`;
  const c: Commit = { ...extra, id, parents: [...parents], lane, msg, seq: ++repo.seq };
  if (!c.links?.length) delete c.links;
  repo.commits[id] = c;
  repo.order.push(id);
  return c;
}

/** C3 -> C3', C3' -> C3'' (skipping ids already taken). */
function copyId(repo: Repo, orig: string): string {
  let id = orig + "'";
  while (has(repo.commits, id)) id += "'";
  return id;
}

export function headId(repo: Repo): string {
  return repo.head.branch !== undefined ? repo.branches[repo.head.branch] : repo.head.detached!;
}

export function headLane(repo: Repo): string {
  return repo.head.branch ?? 'detached';
}

export function headLabel(repo: Repo): string {
  return repo.head.branch ?? `detached HEAD at ${repo.head.detached}`;
}

function setHead(repo: Repo, id: string) {
  if (repo.head.branch !== undefined) repo.branches[repo.head.branch] = id;
  else repo.head = { detached: id };
}

export function findBranch(repo: Repo, name: string): string | undefined {
  if (has(repo.branches, name)) return name;
  const lc = name.toLowerCase();
  return Object.keys(repo.branches).find((b) => b.toLowerCase() === lc);
}

function findTag(repo: Repo, name: string): string | undefined {
  if (has(repo.tags, name)) return name;
  const lc = name.toLowerCase();
  return Object.keys(repo.tags).find((t) => t.toLowerCase() === lc);
}

function lookup(repo: Repo, name: string): string | undefined {
  if (/^head$/i.test(name) || name === '@') return headId(repo);
  const b = findBranch(repo, name);
  if (b) return repo.branches[b];
  const t = findTag(repo, name);
  if (t) return repo.tags[t];
  const lc = name.toLowerCase();
  return Object.keys(repo.commits).find((k) => k.toLowerCase() === lc);
}

/** Resolve a revision: branch, tag, commit id, HEAD, with ~n and ^n suffixes. */
export function resolve(repo: Repo, ref: string): string {
  if (!ref) throw new GitError('missing revision');
  const m = /^(.*?)((?:[~^]\d*)*)$/.exec(ref)!;
  let id = lookup(repo, m[1]);
  if (!id) throw new GitError(`unknown revision '${ref}'`);
  for (const [, op, num] of m[2].matchAll(/([~^])(\d*)/g)) {
    const n = num === '' ? 1 : Number(num);
    if (op === '~') {
      for (let i = 0; i < n; i++) {
        const p: string | undefined = repo.commits[id].parents[0];
        if (!p) throw new GitError(`'${ref}': not that many ancestors`);
        id = p;
      }
    } else if (n > 0) {
      const p: string | undefined = repo.commits[id].parents[n - 1];
      if (!p) throw new GitError(`'${ref}': commit has no parent ${n}`);
      id = p;
    }
  }
  return id;
}

export function ancestors(repo: Repo, id: string): Set<string> {
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    if (seen.has(cur) || !repo.commits[cur]) continue;
    seen.add(cur);
    stack.push(...repo.commits[cur].parents);
  }
  return seen;
}

/** True when a is b or an ancestor of b. */
export function isAncestor(repo: Repo, a: string, b: string): boolean {
  return ancestors(repo, b).has(a);
}

export function refTips(repo: Repo): string[] {
  const tips = [...Object.values(repo.branches), ...Object.values(repo.tags)];
  if (repo.head.detached) tips.push(repo.head.detached);
  return tips;
}

export function reachable(repo: Repo): Set<string> {
  const out = new Set<string>();
  for (const t of refTips(repo)) for (const id of ancestors(repo, t)) out.add(id);
  return out;
}

const bySeq = (repo: Repo) => (a: string, b: string) => repo.commits[a].seq - repo.commits[b].seq;

export function branchesAt(repo: Repo, id: string): string[] {
  return Object.keys(repo.branches).filter((b) => repo.branches[b] === id);
}

const NAME_RE = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!\/)(?!.*\/$)[A-Za-z0-9._\/-]+$/;
function validateName(repo: Repo, name: string, what: 'branch' | 'tag') {
  if (!NAME_RE.test(name) || /^head$/i.test(name)) throw new GitError(`'${name}' is not a valid ${what} name`);
  if (/^c\d+'*$/i.test(name)) throw new GitError(`'${name}' looks like a commit id; pick another ${what} name`);
  if (what === 'branch' && findBranch(repo, name)) throw new GitError(`a branch named '${findBranch(repo, name)}' already exists`);
  if (what === 'tag' && findTag(repo, name)) throw new GitError(`tag '${name}' already exists`);
}

// ---------------------------------------------------------------- operations
// Each returns console lines describing what happened.

export function commit(repo: Repo, n = 1, msg?: string): string[] {
  if (!Number.isInteger(n) || n < 1 || n > 50) throw new GitError('commit count must be between 1 and 50');
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = newCommit(repo, [headId(repo)], headLane(repo), msg ?? `Work on ${headLane(repo)}`);
    setHead(repo, c.id);
    ids.push(c.id);
  }
  return [`[${headLabel(repo)}] ${ids.length === 1 ? ids[0] : `${ids[0]}…${ids.at(-1)} (${ids.length} commits)`}`];
}

export function createBranch(repo: Repo, name: string, start = 'HEAD'): string[] {
  validateName(repo, name, 'branch');
  repo.branches[name] = resolve(repo, start);
  return [`Created branch '${name}' at ${repo.branches[name]}`];
}

export function switchBranch(repo: Repo, name: string): string[] {
  const b = findBranch(repo, name);
  if (!b) throw new GitError(`invalid reference: '${name}' (use 'git switch -c ${name}' to create it)`);
  repo.head = { branch: b };
  return [`Switched to branch '${b}'`];
}

export function checkout(repo: Repo, target: string): string[] {
  const b = findBranch(repo, target);
  if (b) return switchBranch(repo, b);
  const id = resolve(repo, target);
  repo.head = { detached: id };
  return [`HEAD is now at ${id} (detached HEAD)`];
}

export function deleteBranch(repo: Repo, name: string, force = false): string[] {
  const b = findBranch(repo, name);
  if (!b) throw new GitError(`branch '${name}' not found`);
  if (repo.head.branch === b) throw new GitError(`cannot delete branch '${b}': it is checked out (switch away first)`);
  if (!force) {
    const tip = repo.branches[b];
    const others = cloneRepo(repo);
    delete others.branches[b];
    if (!reachable(others).has(tip)) throw new GitError(`branch '${b}' is not fully merged; use -D to delete anyway`);
  }
  delete repo.branches[b];
  return [`Deleted branch ${b}`];
}

export function renameBranch(repo: Repo, oldName: string, newName: string): string[] {
  const b = findBranch(repo, oldName);
  if (!b) throw new GitError(`branch '${oldName}' not found`);
  validateName(repo, newName, 'branch');
  repo.branches[newName] = repo.branches[b];
  delete repo.branches[b];
  for (const c of Object.values(repo.commits)) if (c.lane === b) c.lane = newName;
  if (repo.head.branch === b) repo.head = { branch: newName };
  return [`Renamed '${b}' to '${newName}'`];
}

function label(repo: Repo, ref: string): string {
  return findBranch(repo, ref) ?? ref;
}

/**
 * Merge SRC into TARGET (tutor extension: real git merges into HEAD).
 * TARGET, when given, becomes HEAD first.
 */
export function merge(repo: Repo, srcRef: string, target?: string, mode: MergeMode = 'ff'): string[] {
  const out: string[] = [];
  if (target !== undefined) {
    const tb = findBranch(repo, target);
    if (!tb) throw new GitError(`merge target '${target}' is not a branch`);
    if (repo.head.branch !== tb) {
      repo.head = { branch: tb };
      out.push(`Switched to branch '${tb}'`);
    }
  }
  const tgt = headId(repo);
  const src = resolve(repo, srcRef);
  const srcName = label(repo, srcRef);
  const tgtName = headLabel(repo);
  if (isAncestor(repo, src, tgt)) return [...out, 'Already up to date.'];

  if (mode === 'squash') {
    const taken = [...ancestors(repo, src)].filter((id) => !ancestors(repo, tgt).has(id));
    const c = newCommit(repo, [tgt], headLane(repo), `Squash merge ${srcName}`, { links: [{ type: 'squash', from: src }] });
    setHead(repo, c.id);
    return [...out, `Squashed ${taken.length} commit(s) from ${srcName} into ${c.id} on ${tgtName}`,
      `note: ${srcName} is NOT marked as merged; its commits still look unmerged.`];
  }
  if (isAncestor(repo, tgt, src) && mode !== 'no-ff') {
    setHead(repo, src);
    return [...out, `Fast-forward ${tgtName} → ${src}`];
  }
  if (mode === 'ff-only') {
    throw new GitError(`Not possible to fast-forward: ${tgtName} and ${srcName} have diverged.`, {
      kind: 'rebase-then-ff', src: srcName, target: tgtName,
    });
  }
  const c = newCommit(repo, [tgt, src], headLane(repo), `Merge ${srcName} into ${tgtName}`);
  setHead(repo, c.id);
  return [...out, `Merge made by the 'ort' strategy: ${c.id}`];
}

/** Replay HEAD's (or BRANCH's) unique commits onto UPSTREAM. */
export function rebase(repo: Repo, upstream: string, branch?: string): string[] {
  const out: string[] = [];
  if (branch !== undefined) out.push(...switchBranch(repo, branch));
  const onto = resolve(repo, upstream);
  const cur = headId(repo);
  if (isAncestor(repo, onto, cur)) return [...out, `Current branch ${headLabel(repo)} is up to date.`];
  if (isAncestor(repo, cur, onto)) {
    setHead(repo, onto);
    return [...out, `Fast-forwarded ${headLabel(repo)} to ${onto}.`];
  }
  const ontoAnc = ancestors(repo, onto);
  const replay = [...ancestors(repo, cur)]
    .filter((id) => !ontoAnc.has(id) && repo.commits[id].parents.length <= 1)
    .sort(bySeq(repo));
  let base = onto;
  const made: string[] = [];
  for (const id of replay) {
    const o = repo.commits[id];
    const c = newCommit(repo, [base], headLane(repo), o.msg, { id: copyId(repo, id), copyOf: id });
    base = c.id;
    made.push(`${id}→${c.id}`);
  }
  setHead(repo, base);
  return [...out, `Rebased ${headLabel(repo)} onto ${label(repo, upstream)}: ${made.join(', ')}`];
}

export function cherryPick(repo: Repo, refs: string[]): string[] {
  if (!refs.length) throw new GitError('cherry-pick: name at least one commit');
  const out: string[] = [];
  for (const ref of refs) {
    const id = resolve(repo, ref);
    const o = repo.commits[id];
    if (o.parents.length > 1) throw new GitError(`commit ${id} is a merge; cherry-picking merges is not supported`);
    const c = newCommit(repo, [headId(repo)], headLane(repo), o.msg, { id: copyId(repo, id), copyOf: id, links: [{ type: 'cherry', from: id }] });
    setHead(repo, c.id);
    out.push(`Cherry-picked ${id} as ${c.id}`);
  }
  return out;
}

export function revert(repo: Repo, refs: string[]): string[] {
  if (!refs.length) throw new GitError('revert: name at least one commit');
  return refs.map((ref) => {
    const id = resolve(repo, ref);
    const c = newCommit(repo, [headId(repo)], headLane(repo), `Revert "${repo.commits[id].msg}"`, { links: [{ type: 'revert', from: id }] });
    setHead(repo, c.id);
    return `Reverted ${id} in ${c.id}`;
  });
}

export function reset(repo: Repo, ref = 'HEAD'): string[] {
  const id = resolve(repo, ref);
  setHead(repo, id);
  return [`HEAD is now at ${id}`];
}

export function tag(repo: Repo, name: string, ref = 'HEAD'): string[] {
  validateName(repo, name, 'tag');
  repo.tags[name] = resolve(repo, ref);
  return [`Tagged ${repo.tags[name]} as ${name}`];
}

export function deleteTag(repo: Repo, name: string): string[] {
  const t = findTag(repo, name);
  if (!t) throw new GitError(`tag '${name}' not found`);
  delete repo.tags[t];
  return [`Deleted tag '${t}'`];
}

/** Expand "C3..C5" to the inclusive first-parent chain C3, C4, C5. */
export function expandRange(repo: Repo, a: string, b: string): string[] {
  const start = resolve(repo, a);
  let id: string | undefined = resolve(repo, b);
  const chain: string[] = [];
  while (id) {
    chain.unshift(id);
    if (id === start) return chain;
    id = repo.commits[id].parents[0];
  }
  throw new GitError(`${a} is not on the first-parent line of ${b}`);
}

/** Squash a contiguous chain into one commit; rewrites descendants and refs. */
export function squash(repo: Repo, spec: number | string[]): string[] {
  let chain: string[];
  if (typeof spec === 'number') {
    if (!Number.isInteger(spec) || spec < 2) throw new GitError('squash needs at least 2 commits');
    chain = [];
    let id: string | undefined = headId(repo);
    for (let i = 0; i < spec; i++) {
      if (!id) throw new GitError(`there are not ${spec} commits on ${headLabel(repo)}`);
      chain.unshift(id);
      id = repo.commits[id].parents[0];
    }
  } else {
    chain = [...new Set(spec.map((r) => resolve(repo, r)))].sort(bySeq(repo));
  }
  if (chain.length < 2) throw new GitError('select at least two commits to squash');
  chain.forEach((id, i) => {
    const c = repo.commits[id];
    if (c.parents.length > 1) throw new GitError(`cannot squash merge commit ${id}`);
    if (i > 0 && c.parents[0] !== chain[i - 1]) throw new GitError('squash: commits must form one unbroken line');
  });
  const first = repo.commits[chain[0]];
  const last = repo.commits[chain.at(-1)!];
  const reach = reachable(repo);
  const sq = newCommit(repo, first.parents, last.lane, `Squash of ${chain[0]}..${last.id}`, { squashOf: chain });
  const map = new Map<string, string>(chain.map((id) => [id, sq.id]));
  const affected = new Set(chain);
  const toCopy = [...reach]
    .filter((id) => !affected.has(id))
    .sort(bySeq(repo))
    .filter((id) => {
      if (repo.commits[id].parents.some((p) => affected.has(p))) {
        affected.add(id);
        return true;
      }
      return false;
    });
  for (const id of toCopy) {
    const o = repo.commits[id];
    const c = newCommit(repo, o.parents.map((p) => map.get(p) ?? p), o.lane, o.msg, { id: copyId(repo, id), copyOf: id, links: o.links });
    map.set(id, c.id);
  }
  for (const b of Object.keys(repo.branches)) repo.branches[b] = map.get(repo.branches[b]) ?? repo.branches[b];
  for (const t of Object.keys(repo.tags)) repo.tags[t] = map.get(repo.tags[t]) ?? repo.tags[t];
  if (repo.head.detached) repo.head = { detached: map.get(repo.head.detached) ?? repo.head.detached };
  return [`Squashed ${chain.length} commits into ${sq.id}` + (toCopy.length ? `; rewrote ${toCopy.length} later commit(s)` : '')];
}

export function canSquash(repo: Repo, ids: string[]): boolean {
  try {
    squash(cloneRepo(repo), ids);
    return true;
  } catch {
    return false;
  }
}

/** Drop commits no ref can reach. */
export function gc(repo: Repo): string[] {
  const reach = reachable(repo);
  const dead = repo.order.filter((id) => !reach.has(id));
  for (const id of dead) delete repo.commits[id];
  repo.order = repo.order.filter((id) => reach.has(id));
  return [`Removed ${dead.length} unreachable commit(s)`];
}

export function log(repo: Repo, n = 10): string[] {
  const out: string[] = [];
  let id: string | undefined = headId(repo);
  while (id && out.length < n) {
    const c: Commit = repo.commits[id];
    const refs = [...branchesAt(repo, id), ...Object.keys(repo.tags).filter((t) => repo.tags[t] === id).map((t) => `tag: ${t}`)];
    out.push(`${c.id}${refs.length ? ` (${refs.join(', ')})` : ''} ${c.msg}`);
    id = c.parents[0];
  }
  return out;
}

export function status(repo: Repo): string[] {
  return [repo.head.branch !== undefined ? `On branch ${repo.head.branch} at ${headId(repo)}` : `HEAD detached at ${repo.head.detached}`];
}

export function listBranches(repo: Repo): string[] {
  return Object.keys(repo.branches).sort().map((b) => `${repo.head.branch === b ? '*' : ' '} ${b} → ${repo.branches[b]}`);
}

/** Pick the branch a gesture on this commit most likely means as a merge source. */
export function sourceRefFor(repo: Repo, id: string): string {
  const tips = branchesAt(repo, id);
  const lane = repo.commits[id]?.lane;
  return tips.find((b) => b === lane) ?? tips.find((b) => b !== repo.head.branch) ?? tips[0] ?? id;
}

/** Pick the branch a click on this commit most likely means as a merge target. */
export function targetBranchFor(repo: Repo, id: string): string | undefined {
  const tips = branchesAt(repo, id);
  if (tips.length) return tips.find((b) => b === repo.head.branch) ?? tips.find((b) => b === repo.commits[id].lane) ?? tips[0];
  const lane = repo.commits[id]?.lane;
  const lb = lane && findBranch(repo, lane);
  if (lb && isAncestor(repo, id, repo.branches[lb])) return lb;
  return Object.keys(repo.branches).find((b) => isAncestor(repo, id, repo.branches[b]));
}
