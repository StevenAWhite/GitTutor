import { describe, expect, it } from 'vitest';
import * as G from '../src/model';
import { execute, splitLine, tokenize } from '../src/commands';
import { Session } from '../src/session';
import { computeLayout } from '../src/layout';
import { autoBranchName } from '../src/names';
import { DEMOS } from '../src/demos';

/** Run lines in order on a fresh repo; throws on the first error. */
function repoFrom(...lines: string[]) {
  let r = G.createRepo();
  for (const l of lines) {
    const res = execute(r, l);
    if (!res.ok) throw new Error(`${l}: ${res.lines.at(-1)?.text}`);
    r = res.repo;
  }
  return r;
}

function err(r: G.Repo, line: string) {
  const res = execute(r, line);
  expect(res.ok).toBe(false);
  return res;
}

describe('parsing', () => {
  it('splits on ; and && outside quotes', () => {
    expect(splitLine('git commit; git commit -m "a;b" && git log')).toEqual(['git commit', 'git commit -m "a;b"', 'git log']);
  });
  it('keeps primes in ids', () => {
    expect(tokenize("git cherry-pick C3' 'two words'")).toEqual(['git', 'cherry-pick', "C3'", 'two words']);
  });
});

describe('the user\'s example', () => {
  it('git switch -b Feature_1; git commit 5; git merge Feature_1 main --ff', () => {
    const r = repoFrom('git switch -b Feature_1', 'git commit 5', 'git merge Feature_1 main --ff');
    expect(r.branches.Feature_1).toBe('C6');
    expect(r.branches.main).toBe('C6'); // fast-forward: no new commit
    expect(r.head).toEqual({ branch: 'main' });
    expect(Object.keys(r.commits)).toHaveLength(6);
  });
  it('branch -b also creates and switches', () => {
    const r = repoFrom('git branch -b f2', 'commit 2');
    expect(r.head.branch).toBe('f2');
    expect(r.branches.f2).toBe('C3');
  });
});

describe('merge strategies', () => {
  const diverged = () => repoFrom('git switch -c feat', 'git commit 2', 'git switch main', 'git commit');
  it('--ff makes a merge commit when diverged', () => {
    const r = repoFrom('git switch -c feat', 'git commit 2', 'git switch main', 'git commit', 'git merge feat');
    const tip = r.commits[r.branches.main];
    expect(tip.parents).toEqual(['C4', 'C3']);
  });
  it('--ff-only fails with a rebase hint when diverged', () => {
    const res = err(diverged(), 'git merge feat main --ff-only');
    expect(res.hint).toEqual({ kind: 'rebase-then-ff', src: 'feat', target: 'main' });
  });
  it('rebase then --ff-only succeeds and leaves a straight line', () => {
    const r = repoFrom('git switch -c feat', 'git commit 2', 'git switch main', 'git commit',
      'git rebase main feat; git merge feat main --ff-only');
    expect(r.branches.main).toBe(r.branches.feat);
    expect(r.branches.main).toBe("C3'");
    expect(r.commits["C2'"].parents).toEqual(['C4']);
    expect(r.commits["C3'"].copyOf).toBe('C3');
  });
  it('--no-ff always makes a merge commit', () => {
    const r = repoFrom('git switch -c feat', 'git commit', 'git merge feat main --no-ff');
    expect(r.commits[r.branches.main].parents).toHaveLength(2);
  });
  it('--squash makes one single-parent commit and leaves the branch unmerged', () => {
    const r = execute(diverged(), 'git merge feat main --squash').repo;
    const tip = r.commits[r.branches.main];
    expect(tip.parents).toEqual(['C4']);
    expect(tip.links).toEqual([{ type: 'squash', from: 'C3' }]);
    expect(G.isAncestor(r, r.branches.feat, r.branches.main)).toBe(false);
  });
  it('already merged is a no-op', () => {
    const r = repoFrom('git switch -c feat', 'git commit', 'git merge feat main');
    expect(execute(r, 'git merge feat main').lines.at(-1)?.text).toMatch(/up to date/);
  });
});

describe('history rewriting', () => {
  it('squash N squashes the tip chain', () => {
    const r = repoFrom('git switch -c feat', 'git commit 3', 'squash 3');
    const tip = r.commits[r.branches.feat];
    expect(tip.parents).toEqual(['C1']);
    expect(tip.squashOf).toEqual(['C2', 'C3', 'C4']);
  });
  it('squashing the middle of a line rewrites later commits and refs', () => {
    const r = repoFrom('git switch -c feat', 'git commit 4', 'git tag t1', 'squash C2..C3');
    const tip = r.commits[r.branches.feat];
    expect(tip.id).toBe("C5'");
    expect(r.commits["C4'"].parents).toEqual(['C6']);
    expect(r.tags.t1).toBe("C5'");
  });
  it('refuses non-contiguous squash', () => {
    err(repoFrom('git switch -c feat', 'git commit 3'), 'squash C2 C4');
  });
  it('cherry-pick copies with a link', () => {
    const r = repoFrom('git switch -c feat', 'git commit 2', 'git switch main', 'git cherry-pick C3');
    expect(r.commits[r.branches.main].links).toEqual([{ type: 'cherry', from: 'C3' }]);
  });
  it('reset leaves unreachable commits that gc removes', () => {
    const r = repoFrom('git commit 3', 'git reset --hard HEAD~2');
    expect(r.branches.main).toBe('C2');
    expect(G.reachable(r).has('C4')).toBe(false);
    const g = repoFrom('git commit 3', 'git reset --hard HEAD~2', 'gc');
    expect(g.commits.C4).toBeUndefined();
  });
});

describe('branches and refs', () => {
  it('-d refuses unmerged, -D forces', () => {
    const r = repoFrom('git switch -c feat', 'git commit', 'git switch main');
    err(r, 'git branch -d feat');
    expect(execute(r, 'git branch -D feat').repo.branches.feat).toBeUndefined();
  });
  it('cannot delete the checked-out branch', () => {
    err(G.createRepo(), 'git branch -d main');
  });
  it('resolves HEAD~n, ^2 and case-insensitive names', () => {
    const r = repoFrom('git switch -c Feat', 'git commit', 'git switch main', 'git commit', 'git merge feat --no-ff');
    expect(G.resolve(r, 'HEAD^2')).toBe('C2');
    expect(G.resolve(r, 'main~1')).toBe('C3');
    expect(G.resolve(r, 'c2')).toBe('C2');
  });
  it('rename moves the lane too', () => {
    const r = repoFrom('git switch -c feat', 'git commit', 'git branch -m feat feature/x');
    expect(r.commits.C2.lane).toBe('feature/x');
    expect(r.head.branch).toBe('feature/x');
  });
  it('auto names are cute, gitflow-prefixed and deterministic', () => {
    const r = repoFrom('git switch -c develop', 'git commit');
    const a = autoBranchName(r, 'C2');
    expect(a).toMatch(/^feature\/[a-z]+-[a-z]+$/);
    expect(autoBranchName(r, 'C1')).toMatch(/^hotfix\//);
    const r2 = repoFrom('git switch -c develop', 'git commit', 'git switch -c');
    expect(r2.head.branch).toBe(a);
    expect(autoBranchName(r2, 'C2')).not.toBe(a);
  });
});

describe('demos and layout', () => {
  it('gitflow demo builds main, develop and an open feature', () => {
    const r = execute(G.createRepo(), 'demo gitflow').repo;
    expect(Object.keys(r.branches).sort()).toEqual(['develop', 'feature/sleepy-panda', 'main']);
    expect(Object.keys(r.tags).sort()).toEqual(['v0.1', 'v0.2', 'v1.0']);
    const L = computeLayout(r);
    expect(L.lanes.get('main')!.row).toBe(0);
    const order = ['main', 'hotfix/urgent-fix', 'release/1.0', 'develop'].map((n) => L.lanes.get(n)!.row);
    expect([...order].sort((a, b) => a - b)).toEqual(order); // Gitflow row order
  });
  it('parents are always left of children', () => {
    const r = execute(G.createRepo(), 'demo strategies').repo;
    const L = computeLayout(r);
    for (const id of L.visible) for (const p of r.commits[id].parents) expect(L.col.get(p)!).toBeLessThan(L.col.get(id)!);
  });
});

describe('session and files', () => {
  it('undo / redo move through the timeline', () => {
    const s = new Session();
    s.run('git commit 2');
    s.run('git switch -c f');
    expect(s.repo.head.branch).toBe('f');
    s.undo();
    expect(s.repo.head.branch).toBe('main');
    s.redo();
    expect(s.repo.head.branch).toBe('f');
  });
  it('a new step after undo drops the later steps', () => {
    const s = new Session();
    s.run('git commit');
    s.run('git commit');
    s.undo();
    const res = s.run('git switch -c x');
    expect(res.discarded).toBe(1);
    expect(s.steps.map((x) => x.cmd)).toEqual(['git commit', 'git switch -c x']);
  });
  it('typos are not recorded; instructive failures are', () => {
    const s = new Session();
    s.run('git frobnicate');
    expect(s.steps).toHaveLength(0);
    s.run('git switch -c f; git commit; git switch main; git commit');
    s.run('git merge f main --ff-only');
    expect(s.steps.at(-1)).toMatchObject({ result: 'error' });
  });
  it('read-only commands are not recorded', () => {
    const s = new Session();
    s.run('git log');
    s.run('git branch');
    expect(s.steps).toHaveLength(0);
  });
  it('save → load round trip replays to the same graph', () => {
    const s = new Session();
    s.title = 'Round trip';
    s.run('demo strategies');
    s.run('git merge feature/squash-me main --squash', 'drag');
    s.steps[1].note = 'Squash keeps main linear';
    const file = JSON.parse(JSON.stringify(s.toFile()));
    const { session: t, warning } = Session.fromFile(file);
    expect(warning).toBeUndefined();
    expect(t.title).toBe('Round trip');
    expect(t.steps[1]).toEqual({ cmd: 'git merge feature/squash-me main --squash', via: 'drag', note: 'Squash keeps main linear' });
    expect(JSON.stringify(t.repo)).toBe(JSON.stringify(s.repo));
  });
  it('falls back to the snapshot when steps no longer replay', () => {
    const s = new Session();
    s.run('git commit 2');
    const file = JSON.parse(JSON.stringify(s.toFile()));
    file.steps = [{ cmd: 'git commit 1' }];
    const { session: t, warning } = Session.fromFile(file);
    expect(warning).toMatch(/snapshot|saved graph/);
    expect(t.repo.branches.main).toBe('C3');
  });
  it('saving mid-timeline keeps every step and the position', () => {
    const s = new Session();
    s.run('git commit');
    s.run('git switch -c f');
    s.run('git commit 2');
    s.goto(1);
    const file = JSON.parse(JSON.stringify(s.toFile()));
    expect(file.steps).toHaveLength(3);
    expect(file.cursor).toBe(1);
    const { session: t, warning } = Session.fromFile(file);
    expect(warning).toBeUndefined();
    expect(t.steps).toHaveLength(3);
    expect(t.cursor).toBe(1);
    expect(t.repo.head.branch).toBe('main');
    t.goto(3);
    expect(t.repo.branches.f).toBe('C4');
  });
  it('demos are multi-step, captioned timelines that replay cleanly', () => {
    for (const [name, d] of Object.entries(DEMOS)) {
      const s = new Session();
      s.load(d.steps);
      expect(s.steps.length, name).toBeGreaterThan(1);
      for (let i = 0; i < s.steps.length; i++) expect(execute(s.repoAt(i), s.steps[i].cmd).ok, `${name} step ${i}`).toBe(true);
    }
    expect(DEMOS.gitflow.steps.every((s) => s.note)).toBe(true);
  });
  it('rejects non-GitTutor files', () => {
    expect(() => Session.fromFile({ hello: 1 })).toThrow();
  });
  it('plain text scripts load with # captions', () => {
    const s = Session.fromScript('# Start a feature\ngit switch -c f\ngit commit 3\n');
    expect(s.steps[0]).toEqual({ cmd: 'git switch -c f', note: 'Start a feature' });
    expect(s.repo.branches.f).toBe('C4');
  });
});
