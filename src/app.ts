import './style.css';
import * as G from './model';
import { HELP, execute, isReadOnly } from './commands';
import { DEMOS } from './demos';
import { computeLayout, DX, DY, type Layout } from './layout';
import { renderGraph, pathD, branchOff, type Frame } from './render';
import { Animator, finalFrame } from './animate';
import { autoBranchName } from './names';
import { Session } from './session';
import { forgetHandle, openWithPicker, parseNetwork, saveNetwork, setHandle } from './fileio';

// ------------------------------------------------------------------ elements
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('stage');
const svg = document.getElementById('graph') as unknown as SVGSVGElement;
const logEl = $('log');
const cli = $<HTMLInputElement>('cli-input');
const menu = $('menu');
const banner = $('banner');
const caption = $('caption');
const toastEl = $('toast');
const strategySel = $<HTMLSelectElement>('strategy');
const orphanToggle = $<HTMLInputElement>('show-orphans');
const labelSel = $<HTMLSelectElement>('labels');
const titleInput = $<HTMLInputElement>('title');
const scrub = $<HTMLInputElement>('scrub');
const stepLabel = $('step-label');
const noteInput = $<HTMLInputElement>('note');
const fileInput = $<HTMLInputElement>('file-input');

// ------------------------------------------------------------------ state
let session = new Session();
let layout: Layout = computeLayout(session.repo);
let shown: Map<string, { x: number; y: number }> | null = null;
let currentFrame: Frame = finalFrame(layout);
const selection = new Set<string>();
let flash = new Set<string>();
let pending: { kind: 'merge' | 'rebase'; src: string; mode?: G.MergeMode } | null = null;
let scale = 1;
let autoFit = true;
let playTimer = 0;
let dirty = false;
const history: string[] = [];
let histIdx = 0;
const animator = new Animator(() => matchMedia('(prefers-reduced-motion: reduce)').matches);

const MODE_FLAG: Record<G.MergeMode, string> = { 'no-ff': '--no-ff', ff: '--ff', 'ff-only': '--ff-only', squash: '--squash' };
const MODE_NAME: Record<G.MergeMode, string> = { 'no-ff': 'merge commit', ff: 'fast-forward if possible', 'ff-only': 'fast-forward only', squash: 'squash' };

// ------------------------------------------------------------------ rendering
function draw(frame: Frame) {
  currentFrame = frame;
  const { svg: markup, bbox } = renderGraph(session.repo, layout, frame, { selection, flash, labels: session.settings.labels });
  const pad = 24;
  const x0 = bbox.x0 - pad;
  const y0 = bbox.y0 - pad;
  const w = Math.max(bbox.x1 - bbox.x0 + 2 * pad, 240);
  const h = Math.max(bbox.y1 - bbox.y0 + 2 * pad, 120);
  svg.setAttribute('viewBox', `${x0} ${y0} ${w} ${h}`);
  svg.setAttribute('width', String(Math.round(w * scale)));
  svg.setAttribute('height', String(Math.round(h * scale)));
  svg.innerHTML = markup;
  svg.classList.toggle('picking', !!pending);
  svg.classList.toggle('labels-minimal', session.settings.labels !== 'full');
  svg.classList.toggle('vertical', layout.view.orientation === 'vertical');
}

function refresh(opts: { animate?: boolean; speed?: number } = {}) {
  const repo = session.repo;
  for (const id of [...selection]) if (!repo.commits[id]) selection.delete(id);
  layout = computeLayout(repo, session.settings.showUnreachable, session.settings.orientation);
  const step = session.steps[session.cursor - 1];
  caption.hidden = !step?.note;
  if (autoFit) fitScale();
  animator.run(opts.animate === false ? null : shown, repo, layout, draw, opts.speed ?? 1);
  shown = layout.pos;
  updateChrome();
  if (!autoFit) requestAnimationFrame(scrollToHead);
}

function redraw() {
  draw(animator.running ? currentFrame : finalFrame(layout));
}

/** Fit the finished drawing (not an in-between animation frame) to the stage. */
function fitScale() {
  const { bbox } = renderGraph(session.repo, layout, finalFrame(layout), { selection, labels: session.settings.labels });
  const w = Math.max(bbox.x1 - bbox.x0 + 48, 240);
  const h = Math.max(bbox.y1 - bbox.y0 + 48, 120);
  const sw = stage.clientWidth - 16;
  const sh = stage.clientHeight - 16 - (caption.hidden ? 0 : 64); // keep the caption off the graph
  // Touch screens keep commits finger-sized and let the stage scroll instead.
  const min = matchMedia('(pointer: coarse)').matches ? 0.85 : 0.35;
  scale = Math.max(min, Math.min(1.5, sw / w, sh / h));
}

function scrollToHead() {
  const lp = layout.pos.get(G.headId(session.repo));
  if (!lp) return;
  const p = layout.view.toScreen(lp);
  const vb = svg.viewBox.baseVal;
  const x = (p.x - vb.x) * scale;
  const y = (p.y - vb.y) * scale;
  if (x < stage.scrollLeft + 40 || x > stage.scrollLeft + stage.clientWidth - 40) stage.scrollLeft = x - stage.clientWidth / 2;
  if (y < stage.scrollTop + 40 || y > stage.scrollTop + stage.clientHeight - 40) stage.scrollTop = y - stage.clientHeight / 2;
}

function updateChrome() {
  ($('btn-undo') as HTMLButtonElement).disabled = !session.canUndo;
  ($('btn-redo') as HTMLButtonElement).disabled = !session.canRedo;
  scrub.max = String(session.steps.length);
  scrub.value = String(session.cursor);
  const step = session.steps[session.cursor - 1];
  stepLabel.textContent = session.steps.length
    ? `Step ${session.cursor}/${session.steps.length}${step ? `: ${step.cmd}` : ''}`
    : 'No steps yet';
  stepLabel.title = step?.cmd ?? '';
  noteInput.disabled = !step;
  noteInput.value = step?.note ?? '';
  const note = step?.note;
  caption.hidden = !note;
  caption.textContent = note ?? '';
  $('btn-play').textContent = playTimer ? '⏸' : '▶';
  $('head-status').textContent = G.status(session.repo)[0];
  document.title = `${dirty ? '• ' : ''}${session.title} · GitTutor`;
}

// ------------------------------------------------------------------ console
function logLine(text: string, kind: 'cmd' | 'out' | 'err' | 'info' = 'out', action?: { label: string; run: () => void }) {
  const div = document.createElement('div');
  div.className = `line ${kind}`;
  div.textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.className = 'inline-action';
    b.textContent = action.label;
    b.onclick = () => {
      b.disabled = true;
      action.run();
    };
    div.append(' ', b);
  }
  logEl.append(div);
  while (logEl.childElementCount > 400) logEl.firstElementChild!.remove();
  logEl.scrollTop = logEl.scrollHeight;
}

function toast(msg: string) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout((toast as any).t);
  (toast as any).t = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

const APP_COMMANDS: Record<string, () => void> = {
  undo: () => doUndo(),
  redo: () => doRedo(),
  help: () => showHelp(true),
  '?': () => showHelp(true),
  save: () => void doSave(false),
  open: () => void doOpen(),
  fit: () => {
    autoFit = true;
    refresh({ animate: false });
  },
  clear: () => {
    logEl.innerHTML = '';
  },
  play: () => togglePlay(),
};

/** Highlight the commits that block a fast-forward. */
function flashHint(hint: NonNullable<G.GitError['hint']>, r: G.Repo, offerFix: boolean) {
  const { src, target } = hint;
  const srcAnc = G.ancestors(r, G.resolve(r, src));
  flash = new Set([...G.ancestors(r, G.resolve(r, target))].filter((id) => !srcAnc.has(id)));
  setTimeout(() => {
    flash = new Set();
    redraw();
  }, 2600);
  const text = `${target} has commits that ${src} doesn't (highlighted).`;
  if (!offerFix) return logLine(text, 'info');
  logLine(`${text} Rebase ${src} onto ${target} first:`, 'info', {
    label: `Rebase ${src} onto ${target}, then fast-forward`,
    run: () => run(`git rebase ${target} ${src}; git merge ${src} ${target} --ff-only`, 'menu'),
  });
}

/** Ask before a change made mid-timeline throws away the later steps. */
function confirmDiscard(line: string, via: 'console' | 'drag' | 'menu') {
  const later = session.steps.length - session.cursor;
  pending = null;
  banner.hidden = false;
  banner.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = `You're at step ${session.cursor} of ${session.steps.length}. This change replaces the ${later} later step${later > 1 ? 's' : ''}.`;
  const go = document.createElement('button');
  go.textContent = 'Replace later steps';
  go.onclick = () => {
    banner.hidden = true;
    run(line, via, true);
  };
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.onclick = () => {
    banner.hidden = true;
    logLine('(cancelled; timeline unchanged)', 'info');
  };
  banner.append(text, go, cancel);
}

/** Run a console line (typed, or generated by a gesture). */
function run(line: string, via: 'console' | 'drag' | 'menu' = 'console', discardOk = false) {
  line = line.trim();
  if (!line) return;
  stopPlay();
  if (!discardOk) logLine(`$ ${line}`, 'cmd');
  const word = line.toLowerCase().replace(/^git\s+/, '');
  if (APP_COMMANDS[word]) {
    APP_COMMANDS[word]();
    return;
  }
  if (session.canRedo && !discardOk && !isReadOnly(line)) return confirmDiscard(line, via);
  const res = session.run(line, via);
  for (const l of res.lines) logLine(l.text, l.kind);
  if (res.discarded) logLine(`(dropped ${res.discarded} later step${res.discarded > 1 ? 's' : ''} from the timeline)`, 'info');
  if (res.hint?.kind === 'rebase-then-ff') flashHint(res.hint, session.repo, true);
  pending = null;
  banner.hidden = true;
  if (res.recorded) {
    markDirty();
    selection.clear();
  }
  const replaced = /^(git\s+)?(new|demo)\b/i.test(line);
  if (replaced) shown = null;
  refresh({ animate: !replaced });
}

cli.form!.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = cli.value;
  if (v.trim()) {
    history.push(v);
    histIdx = history.length;
  }
  cli.value = '';
  run(v);
});
cli.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp' && histIdx > 0) {
    cli.value = history[--histIdx];
    e.preventDefault();
  } else if (e.key === 'ArrowDown') {
    histIdx = Math.min(history.length, histIdx + 1);
    cli.value = history[histIdx] ?? '';
    e.preventDefault();
  } else if (e.key === 'Escape') cli.blur();
});

function prefill(text: string, selectFrom?: number, selectTo?: number) {
  cli.value = text;
  cli.focus();
  if (selectFrom !== undefined) cli.setSelectionRange(selectFrom, selectTo ?? text.length);
}

// ------------------------------------------------------------------ undo / timeline
function doUndo() {
  stopPlay();
  if (session.undo()) {
    logLine('(undo)', 'info');
    markDirty();
    refresh();
  }
}
function doRedo() {
  stopPlay();
  if (session.redo()) {
    echoStep(session.cursor - 1);
    markDirty();
    refresh();
  }
}
/** Replay step i's console output (playback shows the transcript, including failures). */
function echoStep(i: number) {
  const step = session.steps[i];
  if (!step) return;
  logLine(`$ ${step.cmd}`, 'cmd');
  const res = execute(session.repoAt(i), step.cmd);
  for (const l of res.lines) logLine(l.text, l.kind);
  if (res.hint?.kind === 'rebase-then-ff') flashHint(res.hint, session.repoAt(i + 1), false);
}
function gotoStep(i: number) {
  const from = session.cursor;
  session.goto(i);
  if (session.cursor === from + 1) echoStep(from);
  else if (session.cursor !== from) logLine(`(timeline: step ${session.cursor} of ${session.steps.length})`, 'info');
  refresh();
}
function stopPlay() {
  if (playTimer) {
    clearInterval(playTimer);
    playTimer = 0;
    updateChrome();
  }
}
function togglePlay() {
  if (playTimer) return stopPlay();
  if (session.cursor >= session.steps.length) session.goto(0);
  const speed = Number(($('speed') as HTMLSelectElement).value);
  refresh({ speed });
  playTimer = window.setInterval(() => {
    if (!session.redo()) return stopPlay();
    echoStep(session.cursor - 1);
    refresh({ speed });
  }, 1600 / speed);
  updateChrome();
}

$('btn-undo').onclick = doUndo;
$('btn-redo').onclick = doRedo;
$('btn-first').onclick = () => (stopPlay(), gotoStep(0));
$('btn-prev').onclick = () => (stopPlay(), gotoStep(session.cursor - 1));
$('btn-next').onclick = () => (stopPlay(), gotoStep(session.cursor + 1));
$('btn-last').onclick = () => (stopPlay(), gotoStep(session.steps.length));
$('btn-play').onclick = togglePlay;
scrub.oninput = () => (stopPlay(), gotoStep(Number(scrub.value)));
noteInput.oninput = () => {
  const step = session.steps[session.cursor - 1];
  if (!step) return;
  if (noteInput.value.trim()) step.note = noteInput.value;
  else delete step.note;
  caption.hidden = !step.note;
  caption.textContent = step.note ?? '';
  markDirty();
};

// ------------------------------------------------------------------ files
function markDirty() {
  dirty = true;
  autosave();
  updateChrome();
}

function autosave() {
  try {
    localStorage.setItem('gittutor:autosave', JSON.stringify(session.toFile()));
  } catch {
    /* storage unavailable: fine */
  }
}

function adopt(s: Session, message: string, warning?: string) {
  stopPlay();
  session = s;
  titleInput.value = s.title;
  strategySel.value = s.settings.mergeStrategy;
  orphanToggle.checked = s.settings.showUnreachable;
  labelSel.value = s.settings.labels;
  updateRotateButton();
  selection.clear();
  pending = null;
  shown = null;
  autoFit = true;
  dirty = false;
  logLine(message, 'info');
  if (warning) logLine(warning, 'err');
  refresh({ animate: false });
}

async function doSave(saveAs: boolean) {
  try {
    session.title = titleInput.value.trim() || 'Untitled network';
    const name = await saveNetwork(session, saveAs);
    dirty = false;
    updateChrome();
    toast(`Saved ${name}`);
  } catch (e: any) {
    if (e?.name !== 'AbortError') logLine(`Save failed: ${e?.message ?? e}`, 'err');
  }
}

async function doOpen() {
  try {
    const f = await openWithPicker(fileInput);
    if (f) loadText(f.text, f.name);
  } catch (e: any) {
    if (e?.name !== 'AbortError') logLine(`Open failed: ${e?.message ?? e}`, 'err');
  }
}

function loadText(text: string, name: string) {
  try {
    const { session: s, warning } = parseNetwork(text);
    if (s.title === 'Untitled network') s.title = name.replace(/\.(gittutor|json|txt)$/i, '');
    adopt(s, `Opened ${name}: ${s.steps.length} step(s), at step ${s.cursor}. Use the timeline (◀ ▶) to play it back.`, warning);
  } catch (e: any) {
    logLine(`Could not open ${name}: ${e?.message ?? e}`, 'err');
  }
}

$('btn-save').onclick = (e) => void doSave((e as MouseEvent).shiftKey);
$('btn-saveas').onclick = () => void doSave(true);
$('btn-open').onclick = () => void doOpen();
$('btn-new').onclick = () => {
  forgetHandle();
  adopt(new Session(), 'New network.');
};
($('demo-select') as HTMLSelectElement).onchange = (e) => {
  const sel = e.target as HTMLSelectElement;
  const d = DEMOS[sel.value];
  sel.value = '';
  if (!d) return;
  forgetHandle(); // never overwrite the file that was open before
  const s = new Session();
  s.title = d.label;
  s.load(d.steps);
  adopt(s, `Loaded demo '${d.label}' (${d.steps.length} steps). Press ⏮ then ▶ to watch it grow.`);
};
titleInput.onchange = () => {
  session.title = titleInput.value.trim() || 'Untitled network';
  markDirty();
};
strategySel.onchange = () => {
  session.settings.mergeStrategy = strategySel.value as G.MergeMode;
  toast(`Drag & menu merges now use: ${MODE_NAME[session.settings.mergeStrategy]}`);
  markDirty();
};
labelSel.onchange = () => {
  session.settings.labels = labelSel.value === 'full' ? 'full' : 'minimal';
  redraw();
  markDirty();
};
orphanToggle.onchange = () => {
  session.settings.showUnreachable = orphanToggle.checked;
  shown = null;
  refresh({ animate: false });
  markDirty();
};

// Drag a file onto the page to open it.
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
document.addEventListener('drop', async (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  e.preventDefault();
  forgetHandle();
  loadText(await f.text(), f.name);
});

// Installed PWA: double-clicking a .gittutor file opens it here.
if ('launchQueue' in window) {
  (window as any).launchQueue.setConsumer(async (params: any) => {
    const h = params.files?.[0];
    if (!h) return;
    setHandle(h);
    const f: File = await h.getFile();
    loadText(await f.text(), f.name);
  });
}

// ------------------------------------------------------------------ zoom
function zoom(f: number) {
  autoFit = false;
  scale = Math.max(0.3, Math.min(2.5, scale * f));
  redraw();
}
$('btn-zoom-in').onclick = () => zoom(1.2);
$('btn-rotate').onclick = () => {
  session.settings.orientation = session.settings.orientation === 'vertical' ? 'horizontal' : 'vertical';
  autoFit = true;
  shown = null;
  refresh({ animate: false });
  updateRotateButton();
  markDirty();
};
function updateRotateButton() {
  const v = session.settings.orientation === 'vertical';
  const b = $('btn-rotate');
  b.textContent = v ? '⇅ Vertical' : '⇄ Horizontal';
  b.title = v ? 'Switch to horizontal (time left → right)' : 'Switch to vertical (newest at top, main on the left)';
}
$('btn-zoom-out').onclick = () => zoom(1 / 1.2);
$('btn-fit').onclick = () => {
  autoFit = true;
  fitScale();
  redraw();
};
stage.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1);
}, { passive: false });
window.addEventListener('resize', () => {
  if (autoFit) {
    fitScale();
    redraw();
  }
});

// ------------------------------------------------------------------ gestures
type Gesture =
  | { kind: 'commit'; id: string; sx: number; sy: number; cx: number; cy: number; moved: boolean; touch: boolean; additive: boolean; timer?: number }
  | { kind: 'box'; sx: number; sy: number; cx: number; cy: number; moved: boolean; additive: boolean }
  | { kind: 'tap'; cx: number; cy: number; moved: boolean };
let gesture: Gesture | null = null;

function svgPoint(e: { clientX: number; clientY: number }) {
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM()!.inverse());
}

const overlay = () => svg.querySelector('.overlay') as SVGGElement;

function commitAt(e: { clientX: number; clientY: number }): string | undefined {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  return (el?.closest('[data-id]') as SVGElement | null)?.dataset.id;
}

svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  closeMenu();
  animator.finish();
  const id = commitAt(e);
  const p = svgPoint(e);
  const additive = e.shiftKey || e.ctrlKey || e.metaKey;
  if (id) {
    const g: Gesture = { kind: 'commit', id, sx: p.x, sy: p.y, cx: e.clientX, cy: e.clientY, moved: false, touch: e.pointerType !== 'mouse', additive };
    if (g.touch) {
      g.timer = window.setTimeout(() => {
        if (gesture === g && !g.moved) {
          gesture = null;
          if (!selection.has(id)) {
            selection.clear();
            selection.add(id);
            redraw();
          }
          openMenu(id, g.cx, g.cy);
        }
      }, 550);
    }
    gesture = g;
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
  } else if (e.pointerType === 'mouse') {
    gesture = { kind: 'box', sx: p.x, sy: p.y, cx: e.clientX, cy: e.clientY, moved: false, additive };
    svg.setPointerCapture(e.pointerId);
  } else {
    gesture = { kind: 'tap', cx: e.clientX, cy: e.clientY, moved: false };
  }
});

svg.addEventListener('pointermove', (e) => {
  if (!gesture) return;
  if (!gesture.moved && Math.hypot(e.clientX - gesture.cx, e.clientY - gesture.cy) > 8) {
    gesture.moved = true;
    if (gesture.kind === 'commit') clearTimeout(gesture.timer);
  }
  if (!gesture.moved) return;
  const p = svgPoint(e);
  if (gesture.kind === 'commit') {
    const lp = layout.view.toLogical(p);
    drawDragPreview(planDrag(gesture.id, lp, e), lp);
  }
  else if (gesture.kind === 'box') {
    const x = Math.min(p.x, gesture.sx);
    const y = Math.min(p.y, gesture.sy);
    overlay().innerHTML = `<rect class="box" x="${x}" y="${y}" width="${Math.abs(p.x - gesture.sx)}" height="${Math.abs(p.y - gesture.sy)}"/>`;
  }
});

svg.addEventListener('pointerup', (e) => {
  const g = gesture;
  gesture = null;
  if (!g) return;
  if (g.kind === 'commit') clearTimeout(g.timer);
  overlay().innerHTML = '';
  const p = svgPoint(e);
  if (g.kind === 'commit') {
    if (g.moved) {
      const plan = planDrag(g.id, layout.view.toLogical(p), e);
      if (plan.cmd) run(plan.cmd, 'drag');
      else if (plan.label) toast(plan.label);
    } else clickCommit(g.id, g.additive || g.touch);
  } else if (g.kind === 'box') {
    if (g.moved) {
      const x0 = Math.min(p.x, g.sx), x1 = Math.max(p.x, g.sx), y0 = Math.min(p.y, g.sy), y1 = Math.max(p.y, g.sy);
      if (!g.additive) selection.clear();
      for (const [id, lq] of layout.pos) {
        const q = layout.view.toScreen(lq);
        if (q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1) selection.add(id);
      }
      redraw();
      if (selection.size > 1) toast(`${selection.size} commits selected: right-click for Squash / Cherry-pick`);
    } else clearSelection();
  } else if (g.kind === 'tap' && !g.moved) clearSelection();
});

svg.addEventListener('pointercancel', () => {
  if (gesture?.kind === 'commit') clearTimeout(gesture.timer);
  gesture = null;
  overlay().innerHTML = '';
});

svg.addEventListener('dblclick', (e) => {
  const id = commitAt(e);
  if (!id || pending) return;
  const tips = G.branchesAt(session.repo, id);
  run(tips.length ? `git switch ${tips.includes(session.repo.head.branch!) ? session.repo.head.branch : tips[0]}` : `git checkout ${id}`, 'menu');
});

svg.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const id = commitAt(e);
  if (!id) return openMenu(null, e.clientX, e.clientY);
  if (!selection.has(id)) {
    selection.clear();
    selection.add(id);
    redraw();
  }
  openMenu(id, e.clientX, e.clientY);
});

function clickCommit(id: string, additive: boolean) {
  if (pending) return completePending(id);
  if (additive) {
    if (selection.has(id)) selection.delete(id);
    else selection.add(id);
  } else if (selection.size === 1 && selection.has(id)) selection.clear();
  else {
    selection.clear();
    selection.add(id);
  }
  redraw();
}

function clearSelection() {
  if (pending) {
    cancelPending();
    return;
  }
  if (selection.size) {
    selection.clear();
    redraw();
  }
}

interface DragPlan {
  cmd?: string;
  label: string;
  kind: 'merge' | 'extend' | 'branch' | 'invalid';
  to?: { x: number; y: number };
  ghosts?: { x: number; y: number }[];
}

function planDrag(startId: string, p: { x: number; y: number }, e: { clientX: number; clientY: number }): DragPlan {
  const repo = session.repo;
  const s = layout.pos.get(startId)!;
  const overId = commitAt(e);
  if (overId && overId !== startId) {
    const to = layout.pos.get(overId);
    const src = G.sourceRefFor(repo, startId);
    const tgt = G.targetBranchFor(repo, overId);
    if (!tgt) return { kind: 'invalid', label: 'No branch at that commit to merge into', to };
    if (tgt === src || G.isAncestor(repo, G.resolve(repo, src), repo.branches[tgt])) {
      return { kind: 'invalid', label: `${src} is already in ${tgt}`, to };
    }
    const mode = session.settings.mergeStrategy;
    return { kind: 'merge', cmd: `git merge ${src} ${tgt} ${MODE_FLAG[mode]}`, label: `merge ${src} → ${tgt} (${MODE_NAME[mode]})`, to };
  }
  const n = Math.max(1, Math.min(20, Math.round(Math.abs(p.x - s.x) / DX)));
  const sameRow = Math.abs(p.y - s.y) < DY / 2 && p.x > s.x;
  const tips = G.branchesAt(repo, startId);
  const ext = sameRow ? (repo.head.branch && tips.includes(repo.head.branch) ? repo.head.branch : tips[0]) : undefined;
  const ghostsAt = (y: number) => Array.from({ length: n }, (_, i) => ({ x: s.x + DX * (i + 1), y }));
  if (ext) {
    return {
      kind: 'extend',
      cmd: `${repo.head.branch === ext ? '' : `git switch ${ext}; `}git commit ${n}`,
      label: `+${n} commit${n > 1 ? 's' : ''} on ${ext}`,
      ghosts: ghostsAt(s.y),
    };
  }
  if (sameRow && repo.head.detached === startId) {
    return { kind: 'extend', cmd: `git commit ${n}`, label: `+${n} on detached HEAD`, ghosts: ghostsAt(s.y) };
  }
  const name = autoBranchName(repo, startId);
  return {
    kind: 'branch',
    cmd: `git switch -c ${name} ${startId}; git commit ${n}`,
    label: `new branch ${name} (+${n})`,
    ghosts: ghostsAt(p.y),
  };
}

function drawDragPreview(plan: DragPlan, p: { x: number; y: number }) {
  if (gesture?.kind !== 'commit') return;
  const view = layout.view;
  const s = layout.pos.get(gesture.id)!;
  let html = '';
  if (plan.kind === 'merge' || plan.kind === 'invalid') {
    const to = plan.to ?? p;
    const my = Math.min(s.y, to.y) - 40;
    html += `<path class="ghost-line ${plan.kind}" d="${pathD(view, [['M', s], ['C', { x: s.x, y: my }, { x: to.x, y: my }, to]])}"/>`;
    const t = view.toScreen(to);
    if (plan.to) html += `<circle class="ghost-target ${plan.kind}" cx="${t.x}" cy="${t.y}" r="24"/>`;
  } else if (plan.ghosts) {
    const last = plan.ghosts.at(-1)!;
    html += `<path class="ghost-line" d="${pathD(view, branchOff(s, last))}"/>`;
    for (const g of plan.ghosts) {
      const q = view.toScreen(g);
      html += `<circle class="ghost" cx="${q.x}" cy="${q.y}" r="13"/>`;
    }
  }
  const sp = view.toScreen(p);
  const lx = sp.x + 14;
  const ly = sp.y - 16;
  html += `<text class="ghost-label" x="${lx}" y="${ly}">${plan.label.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;
  overlay().innerHTML = html;
}

// ------------------------------------------------------------------ pending pick (merge into…, rebase onto…)
function startPending(kind: 'merge' | 'rebase', src: string, mode?: G.MergeMode) {
  pending = { kind, src, mode };
  banner.hidden = false;
  banner.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = kind === 'merge'
    ? `Click a commit on the branch to merge ${src} into (${MODE_NAME[mode!]}).`
    : `Click the commit or branch to rebase ${src} onto.`;
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel (Esc)';
  cancel.onclick = cancelPending;
  banner.append(text, cancel);
  redraw();
}

function cancelPending() {
  pending = null;
  banner.hidden = true;
  redraw();
}

function completePending(targetId: string) {
  const p = pending!;
  const repo = session.repo;
  if (p.kind === 'merge') {
    const tgt = G.targetBranchFor(repo, targetId);
    if (!tgt) return toast('No branch at that commit. Pick a commit on a branch.');
    run(`git merge ${p.src} ${tgt} ${MODE_FLAG[p.mode!]}`, 'menu');
  } else {
    const onto = G.targetBranchFor(repo, targetId) ?? targetId;
    run(`git rebase ${onto} ${p.src}`, 'menu');
  }
}

// ------------------------------------------------------------------ context menu
type Item = { label: string; act: () => void; hint?: string; danger?: boolean } | 'sep' | { header: string };

function openMenu(id: string | null, x: number, y: number) {
  const repo = session.repo;
  const items: Item[] = [];
  const sel = [...selection].filter((s) => repo.commits[s]).sort((a, b) => repo.commits[a].seq - repo.commits[b].seq);
  if (!id) {
    items.push({ label: `Commit on ${G.headLabel(repo)}`, act: () => run('git commit', 'menu') });
    items.push({ label: 'Undo', act: doUndo }, { label: 'Fit to screen', act: () => $('btn-fit').click() });
  } else if (sel.length > 1) {
    items.push({ header: `${sel.length} commits: ${sel.join(', ')}` });
    if (G.canSquash(repo, sel)) items.push({ label: `Squash ${sel.length} commits into one`, act: () => run(`squash ${sel.join(' ')}`, 'menu') });
    else items.push({ label: 'Squash (commits must be one unbroken line)', act: () => toast('Select consecutive commits on one line to squash'), hint: 'n/a' });
    items.push({ label: `Cherry-pick ${sel.length} onto ${G.headLabel(repo)}`, act: () => run(`git cherry-pick ${sel.join(' ')}`, 'menu') });
  } else {
    const c = repo.commits[id];
    const tips = G.branchesAt(repo, id);
    const src = G.sourceRefFor(repo, id);
    const srcIsBranch = !!G.findBranch(repo, src);
    const laneBranch = G.targetBranchFor(repo, id);
    const strategy = session.settings.mergeStrategy;
    items.push({ header: `${id} · ${c.lane}${tips.length ? ` · ${tips.join(', ')}` : ''}` });
    for (const b of tips) if (b !== repo.head.branch) items.push({ label: `Switch to ${b}`, act: () => run(`git switch ${b}`, 'menu') });
    if (!tips.length) items.push({ label: `Checkout ${id} (detached HEAD)`, act: () => run(`git checkout ${id}`, 'menu') });
    if (tips.length) {
      const b = tips.includes(repo.head.branch!) ? repo.head.branch! : tips[0];
      items.push({ label: `Commit on ${b}`, act: () => run(`${b === repo.head.branch ? '' : `git switch ${b}; `}git commit`, 'menu') });
    }
    items.push({ label: 'Branch off here', act: () => run(`git switch -c ${autoBranchName(repo, id)} ${id}`, 'menu') });
    items.push('sep');
    const order: G.MergeMode[] = [strategy, ...(['no-ff', 'squash', 'ff-only', 'ff'] as G.MergeMode[]).filter((m) => m !== strategy)];
    for (const m of order) {
      items.push({ label: `Merge ${src} into… (${MODE_NAME[m]})`, act: () => startPending('merge', src, m), hint: m === strategy ? 'default' : undefined });
    }
    const rebaseSrc = srcIsBranch ? src : laneBranch;
    if (rebaseSrc) items.push({ label: `Rebase ${rebaseSrc} onto…`, act: () => startPending('rebase', rebaseSrc) });
    items.push('sep');
    if (c.parents.length <= 1) items.push({ label: `Cherry-pick onto ${G.headLabel(repo)}`, act: () => run(`git cherry-pick ${id}`, 'menu') });
    items.push({ label: `Revert on ${G.headLabel(repo)}`, act: () => run(`git revert ${id}`, 'menu') });
    items.push({ label: `Reset ${G.headLabel(repo)} to here`, act: () => run(`git reset --hard ${id}`, 'menu') });
    items.push({ label: 'Tag…', act: () => prefill(`git tag ${nextVersion()} ${id}`, 8, 8 + nextVersion().length) });
    for (const b of tips) {
      items.push({ label: `Rename ${b}…`, act: () => prefill(`git branch -m ${b} ${b}`, 15 + b.length) });
      if (b !== repo.head.branch) items.push({ label: `Delete branch ${b}`, act: () => run(`git branch -D ${b}`, 'menu'), danger: true });
    }
  }
  menu.innerHTML = '';
  for (const it of items) {
    if (it === 'sep') {
      menu.append(Object.assign(document.createElement('hr')));
    } else if ('header' in it) {
      const h = document.createElement('div');
      h.className = 'menu-header';
      h.textContent = it.header;
      menu.append(h);
    } else {
      const b = document.createElement('button');
      b.className = `menu-item${it.danger ? ' danger' : ''}`;
      b.textContent = it.label;
      if (it.hint) {
        const s = document.createElement('span');
        s.className = 'menu-hint';
        s.textContent = it.hint;
        b.append(s);
      }
      b.onclick = () => {
        closeMenu();
        it.act();
      };
      menu.append(b);
    }
  }
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  (menu.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true });
}

function closeMenu() {
  menu.hidden = true;
}

document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !menu.contains(e.target as Node)) closeMenu();
});

function nextVersion(): string {
  const vs = Object.keys(session.repo.tags)
    .map((t) => /^v(\d+)\.(\d+)/.exec(t))
    .filter(Boolean)
    .map((m) => [Number(m![1]), Number(m![2])] as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const last = vs.at(-1);
  return last ? `v${last[0]}.${last[1] + 1}` : 'v1.0';
}

// ------------------------------------------------------------------ help
function showHelp(show: boolean) {
  $('help').hidden = !show;
}
$('btn-help').onclick = () => showHelp(true);
$('help-close').onclick = () => showHelp(false);
$('help').addEventListener('click', (e) => {
  if (e.target === $('help')) showHelp(false);
});
const helpTable = $('help-commands');
for (const [cmd, desc] of HELP) {
  const tr = document.createElement('tr');
  const a = document.createElement('td');
  const code = document.createElement('code');
  code.textContent = cmd;
  a.append(code);
  const b = document.createElement('td');
  b.textContent = desc;
  tr.append(a, b);
  helpTable.append(tr);
}
const demoSel = $('demo-select');
for (const [k, d] of Object.entries(DEMOS)) {
  const o = document.createElement('option');
  o.value = k;
  o.textContent = d.label;
  o.title = d.title;
  demoSel.append(o);
}

// ------------------------------------------------------------------ keyboard
document.addEventListener('keydown', (e) => {
  const inField = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void doSave(e.shiftKey);
  } else if (mod && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    void doOpen();
  } else if (e.key === 'Escape') {
    closeMenu();
    showHelp(false);
    if (pending) cancelPending();
    else if (selection.size) clearSelection();
  } else if (!inField && mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) doRedo();
    else doUndo();
  } else if (!inField && mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    doRedo();
  } else if (!inField && (e.key === '/' || e.key === ':')) {
    e.preventDefault();
    cli.focus();
  } else if (!inField && e.key === 'ArrowRight' && !mod) {
    gotoStep(session.cursor + 1);
  } else if (!inField && e.key === 'ArrowLeft' && !mod) {
    gotoStep(session.cursor - 1);
  }
});

window.addEventListener('beforeunload', (e) => {
  if (dirty && session.steps.length) e.preventDefault();
});

// ------------------------------------------------------------------ boot
function boot() {
  let restored = false;
  try {
    const saved = localStorage.getItem('gittutor:autosave');
    if (saved) {
      const data = JSON.parse(saved);
      const { session: s } = Session.fromFile(data);
      if (typeof data.cursor === 'number') s.goto(data.cursor);
      if (s.steps.length) {
        adopt(s, `Restored your last network (${s.steps.length} steps). Use New to start fresh.`);
        dirty = data.dirty ?? false;
        restored = true;
      }
    }
  } catch {
    /* ignore bad autosave */
  }
  if (!restored) {
    logLine("Welcome to GitTutor. Drag from a commit to draw, right-click for merge options, or type 'help'.", 'info');
    logLine("Try:  git switch -b Feature_1; git commit 5   then   git merge Feature_1 main --ff", 'info');
    refresh({ animate: false });
  }
  updateChrome();
}

boot();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
