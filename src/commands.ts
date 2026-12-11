// Command parser + executor. Every gesture in the UI is turned into one of these
// command lines, so the console always shows the git equivalent.

import * as G from './model';
import { autoBranchName } from './names';
import { DEMOS } from './demos';

export interface OutLine {
  text: string;
  kind: 'cmd' | 'out' | 'err' | 'info';
}

export interface ExecResult {
  repo: G.Repo;
  lines: OutLine[];
  ok: boolean;
  hint?: G.GitError['hint'];
}

const ALIASES: Record<string, string> = {
  c: 'commit', ci: 'commit', cm: 'commit',
  b: 'branch', br: 'branch',
  s: 'switch', sw: 'switch',
  co: 'checkout',
  m: 'merge',
  rb: 'rebase',
  cp: 'cherry-pick', pick: 'cherry-pick',
  t: 'tag',
  sq: 'squash',
  rv: 'revert',
  st: 'status',
};

/** Split on ';' and '&&' outside quotes. */
export function splitLine(line: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      cur += ch;
    } else if ((ch === '"' || ch === "'") && /(^|\s)$/.test(cur)) {
      quote = ch;
      cur += ch;
    } else if (ch === ';') {
      parts.push(cur);
      cur = '';
    } else if (ch === '&' && line[i + 1] === '&') {
      parts.push(cur);
      cur = '';
      i++;
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Whitespace tokenizer; quotes only open at the start of a token (so C3' works). */
export function tokenize(s: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    if (s[i] === '"' || s[i] === "'") {
      const q = s[i++];
      let tok = '';
      while (i < s.length && s[i] !== q) tok += s[i++];
      i++;
      out.push(tok);
    } else {
      let tok = '';
      while (i < s.length && !/\s/.test(s[i])) tok += s[i++];
      out.push(tok);
    }
  }
  return out;
}

const isFlag = (a: string) => a.startsWith('-') && !/^-\d+$/.test(a);

function positionals(args: string[]): string[] {
  return args.filter((a) => !isFlag(a));
}

function runOne(repo: G.Repo, tokens: string[]): { repo: G.Repo; lines: string[] } {
  let t = tokens;
  if (t[0]?.toLowerCase() === 'git') t = t.slice(1);
  if (!t.length) throw new G.GitError("type a git command, e.g. 'git commit 3' (or 'help')");
  const cmd = ALIASES[t[0].toLowerCase()] ?? t[0].toLowerCase();
  const args = t.slice(1);
  const flags = new Set(args.filter(isFlag));
  const pos = positionals(args);
  const flag = (...names: string[]) => names.some((n) => flags.has(n));

  switch (cmd) {
    case 'new':
      return { repo: G.createRepo(), lines: ['New network: main with one commit'] };
    case 'demo': {
      const name = (pos[0] ?? 'gitflow').toLowerCase();
      const script = DEMOS[name];
      if (!script) throw new G.GitError(`unknown demo '${name}'. Try: ${Object.keys(DEMOS).join(', ')}`);
      let r = G.createRepo();
      for (const step of script.steps) {
        for (const part of splitLine(step.cmd)) r = runOne(r, tokenize(part)).repo;
      }
      return { repo: r, lines: [`Loaded demo '${name}': ${script.title}`] };
    }
    case 'commit': {
      let n = 1;
      let msg: string | undefined;
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-m' || a === '--message') {
          msg = args[++i];
          if (msg === undefined) throw new G.GitError('-m needs a message');
        } else if (/^\d+$/.test(a)) n = Number(a);
        else if (!isFlag(a)) throw new G.GitError(`commit: unexpected '${a}' (try 'git commit 3')`);
      }
      return { repo, lines: G.commit(repo, n, msg) };
    }
    case 'branch': {
      if (flag('-d', '-D', '--delete')) {
        if (!pos.length) throw new G.GitError('branch -d: name a branch');
        return { repo, lines: pos.flatMap((b) => G.deleteBranch(repo, b, flag('-D', '--force', '-f'))) };
      }
      if (flag('-m', '-M', '--move')) {
        if (pos.length === 1 && repo.head.branch) return { repo, lines: G.renameBranch(repo, repo.head.branch, pos[0]) };
        if (pos.length === 2) return { repo, lines: G.renameBranch(repo, pos[0], pos[1]) };
        throw new G.GitError('usage: git branch -m [old] new');
      }
      if (flag('-b', '-c', '--create')) return createAndSwitch(repo, pos[0], pos[1]);
      if (!pos.length) return { repo, lines: G.listBranches(repo) };
      return { repo, lines: G.createBranch(repo, pos[0], pos[1]) };
    }
    case 'switch':
    case 'checkout': {
      if (flag('-c', '-b', '-C', '-B', '--create')) return createAndSwitch(repo, pos[0], pos[1]);
      if (!pos.length) throw new G.GitError(`${cmd}: name a branch${cmd === 'checkout' ? ' or commit' : ''}`);
      if (cmd === 'switch' && !G.findBranch(repo, pos[0]) && !flag('--detach', '-d')) {
        throw new G.GitError(`'${pos[0]}' is not a branch. Use 'git switch -c ${pos[0]}' to create it, or 'git checkout ${pos[0]}' for a commit.`);
      }
      return { repo, lines: G.checkout(repo, pos[0]) };
    }
    case 'merge': {
      const mode: G.MergeMode = flag('--squash') ? 'squash' : flag('--no-ff') ? 'no-ff' : flag('--ff-only') ? 'ff-only' : 'ff';
      if (!pos.length) throw new G.GitError('merge: name the branch to merge (git merge feature_1 [into-branch])');
      if (pos.length > 2) throw new G.GitError('merge: usage git merge SOURCE [TARGET] [--ff|--ff-only|--no-ff|--squash]');
      return { repo, lines: G.merge(repo, pos[0], pos[1], mode) };
    }
    case 'rebase':
      if (flag('-i', '--interactive')) throw new G.GitError("interactive rebase isn't modelled; use 'squash C3..C5' instead");
      if (!pos.length) throw new G.GitError('rebase: name the upstream (git rebase main [branch])');
      return { repo, lines: G.rebase(repo, pos[0], pos[1]) };
    case 'cherry-pick':
      return { repo, lines: G.cherryPick(repo, expandRanges(repo, pos)) };
    case 'revert':
      return { repo, lines: G.revert(repo, pos) };
    case 'reset':
      return { repo, lines: G.reset(repo, pos[0]) };
    case 'tag':
      if (flag('-d', '--delete')) return { repo, lines: pos.flatMap((n) => G.deleteTag(repo, n)) };
      if (!pos.length) return { repo, lines: Object.keys(repo.tags).sort().map((k) => `${k} → ${repo.tags[k]}`) };
      return { repo, lines: G.tag(repo, pos[0], pos[1]) };
    case 'squash':
      if (pos.length === 1 && /^\d+$/.test(pos[0])) return { repo, lines: G.squash(repo, Number(pos[0])) };
      return { repo, lines: G.squash(repo, expandRanges(repo, pos)) };
    case 'log':
      return { repo, lines: G.log(repo, pos[0] && /^\d+$/.test(pos[0]) ? Number(pos[0]) : 10) };
    case 'status':
      return { repo, lines: G.status(repo) };
    case 'gc':
      return { repo, lines: G.gc(repo) };
    default:
      throw new G.GitError(`'${t[0]}' is not a known command. Type 'help'.`);
  }
}

function createAndSwitch(repo: G.Repo, name: string | undefined, start?: string) {
  const startId = G.resolve(repo, start ?? 'HEAD');
  const n = name ?? autoBranchName(repo, startId);
  const lines = G.createBranch(repo, n, startId);
  lines.push(...G.switchBranch(repo, n));
  return { repo, lines };
}

function expandRanges(repo: G.Repo, refs: string[]): string[] {
  return refs.flatMap((r) => {
    const m = /^(.+?)\.\.(.+)$/.exec(r);
    return m ? G.expandRange(repo, m[1], m[2]) : [r];
  });
}

/** Run a whole console line against a copy of repo. Stops at the first error. */
export function execute(repo: G.Repo, line: string): ExecResult {
  let r = G.cloneRepo(repo);
  const lines: OutLine[] = [];
  for (const part of splitLine(line)) {
    try {
      const res = runOne(r, tokenize(part));
      r = res.repo;
      lines.push(...res.lines.map((text) => ({ text, kind: 'out' as const })));
    } catch (e) {
      if (e instanceof G.GitError) {
        lines.push({ text: `error: ${e.message}`, kind: 'err' });
        return { repo: r, lines, ok: false, hint: e.hint };
      }
      throw e;
    }
  }
  return { repo: r, lines, ok: true };
}

/** True when the line would change the graph (vs log/status/list). */
export function isReadOnly(line: string): boolean {
  return splitLine(line).every((p) => {
    const t = tokenize(p);
    const w = (t[0]?.toLowerCase() === 'git' ? t[1] : t[0])?.toLowerCase() ?? '';
    const cmd = ALIASES[w] ?? w;
    const rest = t.slice(t[0]?.toLowerCase() === 'git' ? 2 : 1);
    if (cmd === 'log' || cmd === 'status') return true;
    if ((cmd === 'branch' || cmd === 'tag') && rest.length === 0) return true;
    return false;
  });
}

export const HELP: [string, string][] = [
  ['git commit 5', 'make 5 commits on the current branch (git is optional: "commit 5")'],
  ['git switch -c NAME [start]', 'create a branch and switch to it (also -b, checkout -b, branch -b). Leave NAME out for a cute name'],
  ['git switch NAME / checkout C3', 'move HEAD to a branch, or to a commit (detached)'],
  ['git branch [NAME] / -d / -m', 'list, create, delete, rename branches'],
  ['git merge SRC [TARGET] --ff', 'merge SRC into TARGET (default: current). --ff fast-forwards when it can'],
  ['  --ff-only / --no-ff / --squash', 'refuse unless FF possible / always a merge commit / one squashed commit'],
  ['git rebase UPSTREAM [BRANCH]', 'replay BRANCH\'s commits on top of UPSTREAM (copies get a \' mark)'],
  ['squash 3 / squash C3..C5', 'combine commits into one (like an interactive rebase)'],
  ['cherry-pick C4 / revert C4', 'copy a commit onto HEAD / add a commit that undoes it'],
  ['reset --hard REF / tag v1.0 [REF]', 'move the current branch / label a commit'],
  ['log, status, gc', 'history, where HEAD is, drop unreachable commits'],
  ['demo gitflow | strategies | new', 'load a starter network, or start blank'],
  ['undo, redo, save, open, help', 'app commands (Ctrl+Z / Ctrl+Y also work)'],
  ['a; b  or  a && b', 'run several commands as one step'],
];
