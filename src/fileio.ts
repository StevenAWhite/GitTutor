// Open / save network files. Uses the File System Access API where available
// (Chromium, installed PWA) so Save writes back to the same file; falls back to
// a download and a file input elsewhere.

import { Session } from './session';

export const EXT = '.gittutor';

type Handle = any; // FileSystemFileHandle (not in all TS DOM libs)
let currentHandle: Handle | null = null;

const pickerTypes = [{ description: 'GitTutor network', accept: { 'application/json': [EXT, '.json'], 'text/plain': ['.txt'] } }];

export function hasNativeFiles(): boolean {
  return 'showSaveFilePicker' in window && 'showOpenFilePicker' in window;
}

export function parseNetwork(text: string): { session: Session; warning?: string } {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) return Session.fromFile(JSON.parse(trimmed));
  return { session: Session.fromScript(text) };
}

function fileName(title: string) {
  return (title.trim().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'network') + EXT;
}

export async function saveNetwork(session: Session, saveAs = false): Promise<string> {
  const json = JSON.stringify(session.toFile(), null, 2);
  if (hasNativeFiles()) {
    if (!currentHandle || saveAs) {
      currentHandle = await (window as any).showSaveFilePicker({ suggestedName: fileName(session.title), types: pickerTypes });
    }
    const w = await currentHandle.createWritable();
    await w.write(json);
    await w.close();
    return currentHandle.name as string;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = fileName(session.title);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return a.download;
}

export async function openWithPicker(fallbackInput: HTMLInputElement): Promise<{ text: string; name: string } | null> {
  if (hasNativeFiles()) {
    const [h] = await (window as any).showOpenFilePicker({ types: pickerTypes, multiple: false });
    currentHandle = h;
    const f: File = await h.getFile();
    return { text: await f.text(), name: f.name };
  }
  return new Promise((resolve) => {
    fallbackInput.value = '';
    fallbackInput.onchange = async () => {
      const f = fallbackInput.files?.[0];
      currentHandle = null;
      resolve(f ? { text: await f.text(), name: f.name } : null);
    };
    fallbackInput.click();
  });
}

export function setHandle(h: Handle | null) {
  currentHandle = h;
}

export function forgetHandle() {
  currentHandle = null;
}
