// @ts-check
/**
 * For Editor's tests in a page: show a workbench as the person does. The top bar's one button names the workbench
 * shown; with two, a press shows the other (the edit and the canvas), with more it opens the menu of them, whose row
 * is pressed. Nothing when it is shown already.
 * @param {import('playwright-core').Page} page @param {string} name the workbench (`edit`, `canvas`, `screening`…)
 * @param {{ dispatch?: boolean }} [how] `dispatch`: pressed as an event, not by the pointer (a button under a loading
 *   surface)
 */
export async function showWorkbench(page, name, { dispatch = false } = {}) {
  const shown = page.locator(`[data-work-mode="${name}"]`);
  if (await shown.count()) return;
  const press = (/** @type {import('playwright-core').Locator} */ el) => (dispatch ? el.dispatchEvent('click') : el.click());
  const row = page.locator(`[data-mode-option="${name}"]`);
  /* the button can be painted before its click handler is attached; press again until the menu or mode appears */
  for (let attempt = 0; attempt < 3; attempt++) {
    await press(page.locator('[data-work-mode]'));
    try {
      await Promise.race([row.waitFor({ timeout: 6_000 }), shown.waitFor({ timeout: 6_000 })]);
      break;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  if (await row.count()) await press(row);
  await shown.waitFor({ timeout: 45_000 });
}
