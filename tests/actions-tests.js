const fixture = document.querySelector('#fixture');
document.querySelector('#run').addEventListener('click', async () => {
  const results = [];
  const test = (name, fn) => { try { fn(); results.push({ name, pass: true }); } catch (error) { results.push({ name, pass: false, error: error.message }); } };
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const rejects = (fn) => { let threw = false; try { fn(); } catch { threw = true; } assert(threw, 'Expected rejection'); };
  const setup = () => {
    fixture.innerHTML = '<label>Search products<input type="search" id="query"></label><button id="search">Search</button><button id="disabled" disabled>Disabled</button><input id="readonly" aria-label="Readonly" readonly><button id="mutate">Mutate</button>';
    const snapshot = RelayPage.capture();
    const id = (label) => snapshot.snapshotText.split('\n').find((line) => line.includes(`"${label}"`))?.match(/^\[(e\d+)\]/)?.[1];
    return { ...snapshot, id };
  };
  test('Search types escaped text, fires input/change, then dispatches a click', () => {
    const run = setup(); const events = []; let clicked = false;
    fixture.querySelector('#query').addEventListener('input', () => events.push('input'));
    fixture.querySelector('#query').addEventListener('change', () => events.push('change'));
    fixture.querySelector('#search').addEventListener('click', () => { clicked = true; });
    const text = 'headphones "quoted"';
    RelayPage.validate(run.snapshotId, `relay.type("${run.id('Search products')}", ${JSON.stringify(text)});relay.click("${run.id('Search')}");`);
    RelayPage.execute(run.snapshotId, 0); RelayPage.execute(run.snapshotId, 1);
    assert(fixture.querySelector('#query').value === text && events.join(',') === 'input,change' && clicked, 'Incorrect typing/click result');
    rejects(() => RelayPage.execute(run.snapshotId, 1));
  });
  test('Invalid later commands reject the whole batch before any typing', () => {
    const run = setup(); rejects(() => RelayPage.validate(run.snapshotId, `relay.type("${run.id('Search products')}", "x");alert(1);`));
    assert(fixture.querySelector('#query').value === '', 'Batch partially executed');
  });
  test('Unknown IDs, disabled and readonly controls fail before execution', () => {
    const run = setup();
    for (const script of ['relay.click("e999");', `relay.click("${run.id('Disabled')}");`, `relay.type("${run.id('Readonly')}", "x");`]) rejects(() => RelayPage.validate(run.snapshotId, script));
  });
  test('Detached, hidden and renamed targets fail revalidation', () => {
    for (const change of [(node) => node.remove(), (node) => { node.hidden = true; }, (node) => { node.textContent = 'Different action'; }]) {
      const run = setup(); RelayPage.validate(run.snapshotId, `relay.click("${run.id('Search')}");`);
      change(fixture.querySelector('#search')); rejects(() => RelayPage.execute(run.snapshotId, 0));
    }
  });
  test('Retained node identity prevents a replacement button from receiving a click', () => {
    const run = setup(); RelayPage.validate(run.snapshotId, `relay.click("${run.id('Search')}");`);
    fixture.querySelector('#search').outerHTML = '<button>Search</button>'; rejects(() => RelayPage.execute(run.snapshotId, 0));
  });
  test('Changes after typing stop the final click and retain the first result', () => {
    const run = setup();
    fixture.querySelector('#query').addEventListener('input', () => fixture.querySelector('#search').remove());
    RelayPage.validate(run.snapshotId, `relay.type("${run.id('Search products')}", "x");relay.click("${run.id('Search')}");`);
    assert(RelayPage.execute(run.snapshotId, 0).dispatched, 'Typing was not dispatched'); rejects(() => RelayPage.execute(run.snapshotId, 1));
  });
  test('Focus handlers cannot make typing proceed on a disabled field', () => {
    const run = setup(); const input = fixture.querySelector('#query');
    input.addEventListener('focus', () => { input.disabled = true; });
    RelayPage.validate(run.snapshotId, `relay.type("${run.id('Search products')}", "x");`);
    rejects(() => RelayPage.execute(run.snapshotId, 0));
    assert(input.value === '', 'Typing proceeded after the focus handler disabled the field');
  });
  test('Expanded fill and ENTER submit the focused search form', () => {
    fixture.innerHTML = '<form><label>Search query<input type="search"></label><button>Go</button></form>';
    let submitted = false;
    fixture.querySelector('form').addEventListener('submit', (event) => { event.preventDefault(); submitted = true; });
    const run = RelayPage.capture(); const id = run.snapshotText.match(/\[(e\d+)\] searchbox/)[1];
    RelayPage.validate(run.snapshotId, `relay.fill("${id}", "headphones");relay.press("ENTER");`);
    RelayPage.execute(run.snapshotId, 0); RelayPage.execute(run.snapshotId, 1);
    assert(submitted && fixture.querySelector('input').value === 'headphones', 'Search did not submit');
  });
  test('Expanded clear, checkbox and dropdown commands update native controls', () => {
    fixture.innerHTML = '<input aria-label="Query" value="old"><label>Accept<input type="checkbox"></label><select aria-label="Color"><option>Red</option><option>Blue</option></select>';
    const run = RelayPage.capture();
    const id = (label) => run.snapshotText.split('\n').find((line) => line.includes(`"${label}"`)).match(/^\[(e\d+)\]/)[1];
    RelayPage.validate(run.snapshotId, `relay.clear("${id('Query')}");relay.check("${id('Accept')}");relay.selectOption("${id('Color')}", "Blue");`);
    for (let i = 0; i < 3; i++) RelayPage.execute(run.snapshotId, i);
    assert(fixture.querySelector('input').value === '' && fixture.querySelector('[type=checkbox]').checked && fixture.querySelector('select').value === 'Blue', 'Native fields were not updated');
  });
  test('New snapshot invalidates old IDs and scripts', () => {
    const run = setup(); RelayPage.capture(); rejects(() => RelayPage.validate(run.snapshotId, `relay.click("${run.id('Search')}");`));
  });
  test('URL changes invalidate a retained snapshot', () => {
    const run = setup(); const old = location.href;
    history.replaceState(null, '', '#changed');
    try { rejects(() => RelayPage.validate(run.snapshotId, `relay.click("${run.id('Search')}");`)); }
    finally { history.replaceState(null, '', old); }
  });
  test('Tab commands never execute through the page runtime', () => {
    const run = setup();
    rejects(() => RelayPage.validate(run.snapshotId, 'relay.switchTab("t2");'));
    rejects(() => RelayPage.validate(run.snapshotId, 'relay.openTab("https://example.com/");'));
    rejects(() => RelayPage.validate(run.snapshotId, 'relay.back();'));
  });
  test('Captured links retain provenance and reject changed, hidden or detached destinations', () => {
    for (const mutate of [node => { node.href = 'https://changed.test/'; }, node => { node.hidden = true; }, node => node.remove()]) {
      fixture.innerHTML = '<a href="https://destination.test/">Destination</a>';
      const run = RelayPage.capture();
      assert(run.navigationTargets.some(entry => entry.url === 'https://destination.test/'), 'Missing captured link');
      assert(RelayPage.validateNavigation(run.snapshotId, 'https://destination.test/').valid, 'Valid link rejected');
      mutate(fixture.querySelector('a'));
      rejects(() => RelayPage.validateNavigation(run.snapshotId, 'https://destination.test/'));
    }
  });
  const runRecovery = (script) => {
    const { snapshotId } = RelayPage.capture();
    RelayPage.validate(snapshotId, script);
    return RelayPage.execute(snapshotId, 0);
  };
  const recoveryTest = async (name, fn) => {
    try { await fn(); results.push({ name, pass: true }); }
    catch (error) { results.push({ name, pass: false, error: error.message }); }
  };
  await recoveryTest('Page waits report delayed results, settling and timeout', async () => {
    fixture.innerHTML = '<button>Search</button>';
    setTimeout(() => fixture.insertAdjacentHTML('beforeend', '<p role="status">Results loaded</p>'), 120);
    assert((await runRecovery('relay.waitForPage("changed", 1500);')).recoveryResult === 'Visible page context changed', 'Delayed status was missed');
    assert((await runRecovery('relay.waitForPage("settled", 1500);')).recoveryResult === 'Page settled', 'Stable page did not settle');
    assert((await runRecovery('relay.waitForPage("changed", 500);')).recoveryResult === 'Page wait timed out', 'Missing timeout result');
  });
  await recoveryTest('Overlay wait reports a closing modal and cancellation interrupts a page wait', async () => {
    fixture.innerHTML = '<dialog><button>Loading</button></dialog>';
    const modal = fixture.querySelector('dialog');
    modal.showModal();
    setTimeout(() => modal.close(), 120);
    assert((await runRecovery('relay.waitForPage("overlayGone", 1500);')).recoveryResult === 'Blocking overlay disappeared', 'Closing modal was missed');
    const waiting = runRecovery('relay.waitForPage("changed", 5000);');
    setTimeout(() => RelayPage.cancelWait(), 120);
    await waiting.then(() => { throw new Error('Wait completed after cancellation'); },
      (error) => assert(error.message === 'Wait cancelled.', 'Incorrect cancellation result'));
  });
  await recoveryTest('Overlay wait detects a full-screen mask without a dialog role', async () => {
    fixture.innerHTML = '<button>Retry</button><div aria-hidden="true" style="position:fixed;inset:0;background:#3338;z-index:9999"></div>';
    const mask = fixture.lastElementChild;
    assert(RelayPage.capture().blockingOverlay, 'Missing viewport-blocking mask');
    setTimeout(() => mask.remove(), 120);
    assert((await runRecovery('relay.waitForPage("overlayGone", 1500);')).recoveryResult === 'Blocking overlay disappeared', 'Closing mask was missed');
  });
  await recoveryTest('Find searches an active scroll area and observes a rerendered control without clicking it', async () => {
    fixture.innerHTML = '<dialog aria-label="Items" style="height:125px;overflow:auto"><input aria-label="Filter"><div style="height:135px"></div><button>Placeholder</button><div style="height:300px"></div></dialog>';
    const modal = fixture.querySelector('dialog');
    modal.showModal();
    const oldSnapshot = RelayPage.capture();
    assert(!oldSnapshot.snapshotText.includes('Load more'), 'The control must start outside the observation');
    let clicked = false;
    modal.addEventListener('scroll', () => {
      const old = modal.querySelector('button');
      old.outerHTML = '<button>Load more</button>';
      modal.querySelector('button').onclick = () => clicked = true;
    }, { once: true });
    assert((await runRecovery('relay.findControl("Load more", "button", 3);')).recoveryResult === 'Found Load more', 'Did not find the rerendered target');
    const fresh = RelayPage.capture();
    assert(fresh.snapshotId !== oldSnapshot.snapshotId && /\[e\d+\] button "Load more"/.test(fresh.snapshotText) && !clicked, 'Find must return to planning with a fresh reference and no activation');
    assert(scrollY === 0 && modal.scrollTop > 0, 'Find scrolled outside the active area');
    modal.close();
  });
  await recoveryTest('Find reports duplicate names and stops at the supplied scroll limit', async () => {
    fixture.innerHTML = '<button>Load more</button><button>Load more</button><div style="height:300vh"></div>';
    assert((await runRecovery('relay.findControl("Load more", "button", 3);')).recoveryResult === 'Multiple matches for Load more', 'Duplicates were not reported');
    assert(scrollY === 0, 'Find scrolled before inspecting the current viewport');
    assert((await runRecovery('relay.findControl("Missing", "button", 1);')).recoveryResult === 'Reached search limit for Missing', 'Exhausted search was not reported');
    assert(scrollY <= innerHeight, 'Find scrolled more than once');
    scrollTo(0, 0); fixture.replaceChildren();
  });
  const list = document.querySelector('#results'); list.replaceChildren();
  for (const result of results) { const item = document.createElement('li'); item.className = result.pass ? 'pass' : 'fail'; item.textContent = `${result.pass ? 'PASS' : 'FAIL'}: ${result.name}${result.error ? ': ' + result.error : ''}`; list.append(item); }
  document.querySelector('#summary').textContent = `${results.filter((item) => item.pass).length}/${results.length} action checks passed`;
});
