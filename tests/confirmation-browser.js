document.querySelector('#run').addEventListener('click', () => {
  const fixture = document.querySelector('#fixture'), results = [];
  document.querySelector('header').inert = true;
  document.querySelector('#results').hidden = true; document.querySelector('#summary').hidden = true;
  const assert = (value, message) => { if (!value) throw Error(message); };
  const test = (name, fn) => { try { fn(); results.push({ name, pass: true }); } catch (error) { results.push({ name, pass: false, error: error.message }); } };
  const errorOf = (fn) => { try { fn(); } catch (error) { return error; } throw Error('Expected rejection'); };
  function setup(label = 'Send', extra = '') {
    fixture.innerHTML = `<form><label>Recipient<input type="email" value="private@example.test"></label><textarea aria-label="Message">Private message body</textarea>${extra}<button>${label}</button></form>`;
    let count = 0;
    fixture.querySelector('form').addEventListener('submit', event => { event.preventDefault(); count++; });
    const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.split('\n').find(line => line.includes(`button ${JSON.stringify(label)}`))?.match(/^\[(e\d+)\]/)[1];
    return { snapshot, ref, script: `relay.click("${ref}");`, button: fixture.querySelector('button'), get count() { return count; } };
  }
  for (const [label, category] of [['Send', 'send'], ['Delete draft', 'delete'], ['Publish post', 'publish'], ['Buy now', 'purchase']]) test(`${label} requires one approval and dispatches only once`, () => {
    const run = setup(label), validated = RelayPage.validate(run.snapshot.snapshotId, run.script);
    assert(validated.confirmationRequired, 'Runtime did not require confirmation');
    assert(errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0)).code === 'CONFIRMATION_REQUIRED' && run.count === 0, 'Unapproved action ran');
    const review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    assert(review.category === category && !JSON.stringify(review).includes('Private message') && !JSON.stringify(review).includes('private@example'), 'Review exposed private state or wrong category');
    assert(RelayPage.confirmationStatus(run.snapshot.snapshotId, review.token).valid, 'Checkpoint invalid');
    RelayPage.execute(run.snapshot.snapshotId, 0, review.token);
    assert(run.count === 1, 'Approved action not dispatched exactly once');
    errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 1, 'Approval replayed');
  });
  test('Model-requested approval gates an otherwise ordinary action', () => {
    fixture.innerHTML = '<button type="button">Continue</button>'; let count = 0;
    fixture.firstElementChild.addEventListener('click', () => count++);
    const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] button "Continue"/m)[1], script = `relay.click("${ref}");`;
    const validated = RelayPage.validate(snapshot.snapshotId, script, { confirmationRequested: true });
    assert(validated.confirmationRequired, 'Model request ignored');
    errorOf(() => RelayPage.execute(snapshot.snapshotId, 0)); assert(count === 0, 'Action ran without approval');
    const review = RelayPage.prepareConfirmation(snapshot.snapshotId); RelayPage.execute(snapshot.snapshotId, 0, review.token); assert(count === 1, 'Approved action not dispatched');
  });
  test('Ordinary clicks and search submissions remain automatic', () => {
    for (const markup of ['<form role="search"><input type="search" aria-label="Search"><button>Search</button></form>', '<form><input type="text" aria-label="Query"><button>Search</button></form>']) {
    fixture.innerHTML = markup;
    let count = 0; fixture.querySelector('form').addEventListener('submit', event => { event.preventDefault(); count++; });
    let snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] button "Search"/m)[1];
    assert(!RelayPage.validate(snapshot.snapshotId, `relay.click("${ref}");`).confirmationRequired, 'Search unnecessarily gated'); RelayPage.execute(snapshot.snapshotId, 0);
    fixture.querySelector('input').focus(); snapshot = RelayPage.capture();
    assert(!RelayPage.validate(snapshot.snapshotId, 'relay.press("ENTER");').confirmationRequired, 'Search Enter gated'); RelayPage.execute(snapshot.snapshotId, 0);
    assert(count === 2, 'Search submissions failed');
    }
  });
  test('Enter on non-search form submission is gated before keyboard handlers run', () => {
    const run = setup('Submit'); fixture.querySelector('input').focus(); const snapshot = RelayPage.capture();
    let keyEvents = 0; fixture.addEventListener('keydown', () => keyEvents++, { once: true });
    assert(RelayPage.validate(snapshot.snapshotId, 'relay.press("ENTER");').confirmationRequired, 'Enter submission not gated');
    errorOf(() => RelayPage.execute(snapshot.snapshotId, 0)); assert(keyEvents === 0 && run.count === 0, 'Keyboard event ran before approval');
    const review = RelayPage.prepareConfirmation(snapshot.snapshotId); RelayPage.execute(snapshot.snapshotId, 0, review.token); assert(run.count === 1, 'Approved Enter failed');
  });
  test('Consequential double-clicks fail without any event', () => {
    const run = setup('Send'); const error = errorOf(() => RelayPage.validate(run.snapshot.snapshotId, `relay.doubleClick("${run.ref}");`));
    assert(error.code === 'CONFIRMATION_UNSUPPORTED' && run.count === 0, 'Double-click not rejected');
  });
  test('Form value, selection, check-state and editable-text changes invalidate approval privately', () => {
    for (const mutate of [() => fixture.querySelector('input').value = 'different@example.test', () => fixture.querySelector('textarea').value = 'Changed private body', () => fixture.querySelector('[type=checkbox]').checked = true, () => fixture.querySelector('select').value = 'B', () => fixture.querySelector('[contenteditable]').textContent = 'Changed rich text']) {
      const run = setup('Send', '<input type="checkbox" aria-label="Copy"><select aria-label="Folder"><option>A</option><option>B</option></select><div contenteditable aria-label="Editor">Private editor</div>');
      RelayPage.validate(run.snapshot.snapshotId, run.script); const review = RelayPage.prepareConfirmation(run.snapshot.snapshotId); mutate();
      const error = errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token));
      assert(error.code === 'CONFIRMATION_CHANGED' && error.dispatched === false && run.count === 0 && !error.message.includes('private'), 'Changed details executed or leaked');
    }
  });
  test('Detached/replaced, hidden and disabled targets cannot inherit an approval', () => {
    for (const mutate of [run => run.button.outerHTML = '<button>Send</button>', run => run.button.hidden = true, run => run.button.disabled = true]) {
      const run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); const review = RelayPage.prepareConfirmation(run.snapshot.snapshotId); mutate(run);
      const error = errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(error.dispatched === false && run.count === 0, 'Changed target ran');
    }
  });
  test('Forged and cross-snapshot approval identifiers cannot authorize execution', () => {
    let run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); const first = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, 'forged')); assert(run.count === 0, 'Forged token ran');
    run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, first.token)); assert(run.count === 0, 'Cross-snapshot token ran'); RelayPage.clearConfirmation(run.snapshot.snapshotId);
  });
  test('Cancel/clear, expiration and navigation discard the checkpoint without dispatch', () => {
    let run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); let review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    RelayPage.clearConfirmation(run.snapshot.snapshotId); errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Cleared approval ran');
    run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    const original = Date.now; Date.now = () => original() + 300001;
    try { errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Expired approval ran'); } finally { Date.now = original; }
    run = setup(); RelayPage.validate(run.snapshot.snapshotId, run.script); review = RelayPage.prepareConfirmation(run.snapshot.snapshotId);
    const href = location.href; history.replaceState(null, '', '#changed');
    try { errorOf(() => RelayPage.execute(run.snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Navigated approval ran'); } finally { history.replaceState(null, '', href); RelayPage.clearConfirmation(); }
  });
  test('Default document scope and open-shadow fields participate in checkpoint comparison', () => {
    fixture.innerHTML = '<div id="host"></div><button type="button">Publish</button>';
    const root = fixture.querySelector('#host').attachShadow({ mode: 'open' }); root.innerHTML = '<input aria-label="Shadow value" value="Before">';
    const snapshot = RelayPage.capture(), ref = snapshot.snapshotText.match(/^\[(e\d+)\] button "Publish"/m)[1];
    RelayPage.validate(snapshot.snapshotId, `relay.click("${ref}");`); const review = RelayPage.prepareConfirmation(snapshot.snapshotId);
    root.querySelector('input').value = 'After'; assert(errorOf(() => RelayPage.confirmationStatus(snapshot.snapshotId, review.token)).code === 'CONFIRMATION_CHANGED', 'Shadow field change ignored');
  });
  test('Events after approval consume the command and cannot be retried on an error', () => {
    const run = setup('Submit'); const input = fixture.querySelector('input'); input.focus(); const snapshot = RelayPage.capture();
    input.addEventListener('keydown', () => fixture.querySelector('textarea').value = 'Changed by handler', { once: true });
    RelayPage.validate(snapshot.snapshotId, 'relay.press("ENTER");'); const review = RelayPage.prepareConfirmation(snapshot.snapshotId);
    const error = errorOf(() => RelayPage.execute(snapshot.snapshotId, 0, review.token));
    assert(error.dispatched === true && run.count === 0, 'Started command was replayable or submitted changed details');
    errorOf(() => RelayPage.execute(snapshot.snapshotId, 0, review.token)); assert(run.count === 0, 'Consumed approval replayed');
  });
  RelayPage.clearConfirmation(); fixture.replaceChildren(); document.querySelector('header').inert = false;
  document.querySelector('#results').hidden = false; document.querySelector('#summary').hidden = false;
  const passed = results.filter(item => item.pass).length;
  document.querySelector('#summary').textContent = `${passed}/${results.length} confirmation checks passed`;
  document.querySelector('#results').replaceChildren(...results.map(item => { const row = document.createElement('li'); row.className = item.pass ? 'pass' : 'fail'; row.textContent = `${item.pass ? 'PASS' : 'FAIL'}: ${item.name}${item.error ? ' — ' + item.error : ''}`; return row; }));
  document.title = `${passed === results.length ? 'PASS' : 'FAIL'}: ClickFlow confirmation checks`;
});
