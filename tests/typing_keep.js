// Background redraws never disturb typing; case fields save quietly while typing, history when the field is left (Nov 18).
const { chromium } = require('playwright'), path = require('path');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await require('./_pw_quiet').launch(); const p = await b.newPage({ viewport: { width: 1200, height: 850 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto('file://' + path.join(__dirname, '..', 'web', 'pet_station.html')); await p.waitForTimeout(2500);
  await p.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); document.getElementById('landing').style.display = 'none'; CASES.length = 0; CASES.push(mkCase('PET-9', STAFF[1].name, {})); render(); openCaseModal('PET-9'); });
  await p.waitForTimeout(300);
  await p.evaluate(() => storeModeSet('PET-9', 'type')); await p.waitForTimeout(100);
  await p.click('#cd-store'); await p.keyboard.type('12');
  await p.evaluate(() => { for (let i = 0; i < 3; i++) { renderCase(); render(); } });   // another screen's change, the 1-second timer
  await p.keyboard.type('34');
  const r1 = await p.evaluate(() => ({ v: document.getElementById('cd-store').value, f: document.activeElement.id }));
  ok(r1.v === '1234' && r1.f === 'cd-store', 'typing continues through background redraws (text and cursor kept) ' + JSON.stringify(r1));
  await p.waitForTimeout(2400);
  ok(await p.evaluate(() => getCase('PET-9').store === '1234' && !getCase('PET-9').log.some(l => /Store/.test(l.action) && l.details === '1234')), 'saved quietly while typing (no history line yet)');
  await p.click('#cd-model'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => getCase('PET-9').store) === '1234', 'leaving the field saves it, as before');
  await p.keyboard.type('AP'); await p.click('#cd-store'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => getCase('PET-9').model) === 'AP', 'leaving the next field saves it too');
  await p.evaluate(() => { getCase('PET-9').model = 'AP-999'; renderCase(); });   // another screen changed it while the case is open
  await p.waitForTimeout(100);
  ok(await p.evaluate(() => document.getElementById('cd-model').value) === 'AP-999', 'a saved change from another screen shows in the open case (the old value is not kept on screen)');
  await p.evaluate(() => { document.getElementById('new-in').focus(); });
  await p.keyboard.type('Check cable'); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => document.getElementById('new-in').value) === '', 'a submitted entry (Enter) is not put back after the redraw');
  // Dec 27: a change from another screen shows in the open case at once, also while someone types in it: the field in use, its text
  // and the cursor are not touched (before: the case waited until the field was left)
  await p.evaluate(() => { const c = getCase('PET-9'); c.items.push({ id: 'far1', text: 'Added by a colleague', done: false, rem: null, by: 'Someone', at: Date.now() }); });
  await p.click('#cd-model'); await p.keyboard.press('Home'); await p.keyboard.type('X');
  const live = await p.evaluate(() => { const e = document.getElementById('cd-model'); e.__mark = 1; const before = document.querySelectorAll('#case-body .ci-row').length; const c = getCase('PET-9'); c.items.push({ id: 'far2', text: 'Second one from a colleague', done: false, rem: null, by: 'Someone', at: Date.now() }); c.pOrd = Date.UTC(2026, 11, 20, 3, 0); caseRedraw(); const n = document.getElementById('cd-model'); return { same: n.__mark === 1, focus: document.activeElement === n, v: n.value, at: n.selectionStart, rows: document.querySelectorAll('#case-body .ci-row').length - before, has: document.getElementById('case-body').textContent.includes('Second one from a colleague'), date: (document.getElementById('cd-pOrd-btn') || {}).textContent }; });
  ok(live.same && live.focus && live.v[0] === 'X' && live.at === 1 && live.has && live.rows >= 1, 'an update from another screen shows at once while someone types; field, text and cursor stay ' + JSON.stringify(live));
  ok(/2026/.test(live.date || ''), 'a date set on another screen shows in the open case (it kept the older date until the case was opened again) ' + live.date);
  await p.keyboard.type('Y');
  ok((await p.evaluate(() => document.getElementById('cd-model').value)).startsWith('XY'), 'typing goes on in the same place');
  // a tick lands on the item that was clicked, also when a colleague's item arrives between press and release
  const cb = p.locator('#case-body .ci-row:has-text("Second one from a colleague") input[type=checkbox]'); await cb.scrollIntoViewIfNeeded(); const box = await cb.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down();
  await p.evaluate(() => { const c = getCase('PET-9'); c.items.splice(c.items.length, 0, { id: 'far3', text: 'Third one', done: false, rem: null, by: 'Someone', at: Date.now() }); caseRedraw(); });
  await p.mouse.up(); await p.waitForTimeout(120);
  ok(await p.evaluate(() => getCase('PET-9').items.filter(i => i.done && !i.req).map(i => i.id).join()) === 'far2', 'a click counts although the case was redrawn while the button was down, for the item that was clicked');
  await p.evaluate(() => { toggleItem('PET-9', 'far2'); getCase('PET-9').items.reverse(); toggleItem('PET-9', 'far1'); });
  ok(await p.evaluate(() => getCase('PET-9').items.filter(i => i.done && !i.req).map(i => i.id).join()) === 'far1', 'a tick goes by the item, not by its place in the list');
  ok(!errs.length, 'no browser errors ' + errs.join(' | '));
  await b.close();
  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
