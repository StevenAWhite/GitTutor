import { expect, test, type Page } from '@playwright/test';

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function cmd(page: Page, line: string) {
  await page.fill('#cli-input', line);
  await page.press('#cli-input', 'Enter');
  await page.waitForTimeout(1600); // let animations settle
}

/** Centre of a commit node in page coordinates. */
async function at(page: Page, id: string) {
  // Wait until the node exists and has stopped moving (animations redraw it).
  let last = '';
  for (let i = 0; i < 40; i++) {
    const box = await page.locator(`.commit[data-id="${id}"] .dot`).boundingBox().catch(() => null);
    const key = box ? `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)}` : '';
    if (box && key === last) return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    last = key;
    await page.waitForTimeout(120);
  }
  throw new Error(`commit ${id} never settled`);
}

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});
test.afterEach(() => expect(errors).toEqual([]));

test('the user\'s example sequence', async ({ page }) => {
  await cmd(page, 'git switch -b Feature_1; git commit 5');
  await cmd(page, 'git merge Feature_1 main --ff');
  await expect(page.locator('#log')).toContainText('Fast-forward main → C6');
  await expect(page.locator('.blabel.is-head')).toHaveText('● main');
  await shot(page, '01-user-example');
});

test('gitflow demo is a playable, captioned timeline', async ({ page }) => {
  await page.selectOption('#demo-select', 'gitflow');
  await page.waitForTimeout(1200);
  await expect(page.locator('.tlabel')).toHaveCount(3);
  await expect(page.locator('#step-label')).toContainText('Step 12/12');
  await shot(page, '02-gitflow');
  await page.selectOption('#labels', 'full');
  await expect(page.locator('.pill.tag')).toHaveCount(3);
  await shot(page, '02-gitflow-full');
  await page.selectOption('#labels', 'minimal');
  await page.click('#btn-first');
  await page.click('#btn-next');
  await page.click('#btn-next');
  await expect(page.locator('#caption')).toContainText('develop branches off main');
  await expect(page.locator('#log')).toContainText('$ git switch -c develop; git commit');
  await page.waitForTimeout(900);
  await shot(page, '02b-gitflow-step2');
});

test('editing mid-timeline asks before dropping later steps', async ({ page }) => {
  await page.selectOption('#demo-select', 'gitflow');
  await page.waitForTimeout(600);
  await page.click('#btn-prev');
  await cmd(page, 'git commit');
  await expect(page.locator('#banner')).toContainText('replaces the 1 later step');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#step-label')).toContainText('Step 11/12');
  await cmd(page, 'git commit');
  await page.getByRole('button', { name: 'Replace later steps' }).click();
  await page.waitForTimeout(600);
  await expect(page.locator('#step-label')).toContainText('Step 12/12: git commit');
});

test('playback replays an ff-only refusal', async ({ page }) => {
  await cmd(page, 'demo strategies');
  await cmd(page, 'git merge feature/rebase-me main --ff-only');
  await page.click('#btn-prev');
  await page.click('#btn-next');
  await expect(page.locator('#log .line.err').last()).toContainText('Not possible to fast-forward');
  await expect(page.locator('.commit.flash')).toHaveCount(2);
});

test('drag to add commits and drag off a branch', async ({ page }) => {
  await cmd(page, 'git commit');
  await page.click('#btn-zoom-out'); // fixed scale for predictable drags
  const c2 = await at(page, 'C2');
  const step = (await at(page, 'C2')).x - (await at(page, 'C1')).x;
  await page.mouse.move(c2.x, c2.y);
  await page.mouse.down();
  await page.mouse.move(c2.x + step * 1.5, c2.y, { steps: 5 });
  await page.mouse.move(c2.x + step * 3, c2.y, { steps: 5 });
  await shot(page, '03a-drag-preview');
  await page.mouse.up();
  await page.waitForTimeout(800);
  await expect(page.locator('#log')).toContainText('git commit 3');
  const c3 = await at(page, 'C3');
  await page.mouse.move(c3.x, c3.y);
  await page.mouse.down();
  await page.mouse.move(c3.x + step, c3.y + 90, { steps: 8 });
  await page.mouse.move(c3.x + step * 2, c3.y + 100, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  await expect(page.locator('#log')).toContainText(/git switch -c feature\/[a-z]+-[a-z]+ C3; git commit 2/);
  await shot(page, '03b-drag-branch');
  // Drag the feature tip onto main's tip: merge with the toolbar strategy (merge commit).
  const tip = await at(page, 'C7');
  const main = await at(page, 'C5');
  await page.mouse.move(tip.x, tip.y);
  await page.mouse.down();
  await page.mouse.move(main.x, main.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  await expect(page.locator('#log')).toContainText(/git merge feature\/\S+ main --no-ff/);
  await expect(page.locator('.commit.merge')).toHaveCount(1);
  await shot(page, '03c-drag-merge');
});

test('ff-only failure offers an animated rebase', async ({ page }) => {
  await page.selectOption('#demo-select', 'strategies');
  await page.waitForTimeout(600);
  await cmd(page, 'git merge feature/rebase-me main --ff-only');
  await expect(page.locator('#log')).toContainText('Not possible to fast-forward');
  await expect(page.locator('.commit.flash')).toHaveCount(2);
  await shot(page, '04a-ff-only-fail');
  await page.click('.inline-action');
  await page.waitForTimeout(250);
  await shot(page, '04b-rebase-animating');
  await page.waitForTimeout(1500);
  await expect(page.locator('#log')).toContainText('Fast-forward main');
  await shot(page, '04c-rebased');
});

test('box select + right click squash, then merge by click', async ({ page }) => {
  await cmd(page, 'git switch -c feat; git commit 3; git switch main; git commit');
  await page.click('#btn-zoom-out');
  const a = await at(page, 'C2');
  const b = await at(page, 'C4');
  await page.mouse.move(a.x - 30, a.y - 30);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.commit.selected')).toHaveCount(3);
  await page.mouse.click(b.x, b.y, { button: 'right' });
  await shot(page, '05a-menu');
  await page.getByRole('button', { name: /Squash 3 commits/ }).click();
  await page.waitForTimeout(800);
  await expect(page.locator('#log')).toContainText('Squashed 3 commits into C6');
  const sq = await at(page, 'C6');
  await page.mouse.click(sq.x, sq.y, { button: 'right' });
  await page.getByRole('button', { name: /Merge feat into… \(merge commit\)/ }).click();
  await expect(page.locator('#banner')).toBeVisible();
  const main = await at(page, 'C5');
  await page.mouse.click(main.x, main.y);
  await page.waitForTimeout(800);
  await expect(page.locator('#log')).toContainText('git merge feat main --no-ff');
  await shot(page, '05b-squashed-merged');
});

test('timeline undo/redo and playback controls', async ({ page }) => {
  await cmd(page, 'git commit 2');
  await cmd(page, 'git switch -c f; git commit');
  await expect(page.locator('#step-label')).toContainText('Step 2/2');
  await page.click('#btn-undo');
  await expect(page.locator('#step-label')).toContainText('Step 1/2');
  await page.fill('#note', 'Two commits on main');
  await page.click('#btn-redo');
  await page.click('#btn-prev');
  await expect(page.locator('#caption')).toHaveText('Two commits on main');
  await shot(page, '06-caption');
});

test('save file round trip (download fallback)', async ({ page }) => {
  await page.evaluate(() => { delete (window as any).showSaveFilePicker; delete (window as any).showOpenFilePicker; });
  await cmd(page, 'demo strategies');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save')]);
  const path = await dl.path();
  await page.click('#btn-new');
  await expect(page.locator('.commit')).toHaveCount(1);
  await page.evaluate(() => (document.getElementById('btn-open') as HTMLButtonElement).click());
  await page.setInputFiles('#file-input', path!);
  await page.waitForTimeout(600);
  await expect(page.locator('#log')).toContainText('Opened');
  await expect(page.locator('.commit')).toHaveCount(13);
});

test('saving while stepped back keeps the whole timeline', async ({ page }) => {
  await page.evaluate(() => { delete (window as any).showSaveFilePicker; delete (window as any).showOpenFilePicker; });
  await page.selectOption('#demo-select', 'gitflow');
  await page.click('#btn-first');
  await page.click('#btn-next');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save')]);
  const path = (await dl.path())!;
  await page.evaluate(() => (document.getElementById('btn-open') as HTMLButtonElement).click());
  await page.setInputFiles('#file-input', path);
  await expect(page.locator('#step-label')).toContainText('Step 1/12');
  await page.click('#btn-last');
  await expect(page.locator('.tlabel')).toHaveCount(3);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('layout fits a phone', async ({ page }) => {
    await page.selectOption('#demo-select', 'gitflow');
    await page.waitForTimeout(1200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    await shot(page, '07-phone');
  });
});

test('vertical orientation: newest on top, drag up to commit', async ({ page }) => {
  await page.selectOption('#demo-select', 'gitflow');
  await page.click('#btn-rotate');
  await expect(page.locator('#btn-rotate')).toContainText('Vertical');
  const c1 = await at(page, 'C1');
  const c15 = await at(page, 'C15');
  const c2 = await at(page, 'C2');
  expect(c15.y).toBeLessThan(c1.y); // newer is higher
  expect(c2.x).toBeGreaterThan(c1.x); // develop lane is right of main
  // The drawing is centred in the stage when it fits.
  const g = (await page.locator('#graph').boundingBox())!;
  const st = (await page.locator('#stage').boundingBox())!;
  expect(Math.abs(g.x + g.width / 2 - (st.x + st.width / 2))).toBeLessThan(12);
  await shot(page, '08-vertical');
  const tip = await at(page, 'C8'); // feature/sleepy-panda tip
  const gap = c1.y - c2.y; // one column of time
  await page.mouse.move(tip.x, tip.y);
  await page.mouse.down();
  await page.mouse.move(tip.x, tip.y - gap, { steps: 6 });
  await page.mouse.move(tip.x, tip.y - gap * 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#log')).toContainText('git switch feature/sleepy-panda; git commit 2');
  await page.waitForTimeout(1200);
  await shot(page, '08b-vertical-drag');
  // Orientation is saved with the network.
  await page.reload();
  await expect(page.locator('#btn-rotate')).toContainText('Vertical');
});
