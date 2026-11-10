document.querySelector('#run').addEventListener('click', () => {
  const fixture = document.querySelector('#fixture'), results = [];
  document.querySelector('header').inert = true;
  for (const id of ['summary', 'results', 'example']) document.getElementById(id).hidden = true;
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const test = (name, fn) => { try { fn(); results.push({ name, pass: true }); } catch (error) { results.push({ name, pass: false, error: error.message }); } };
  const mount = html => { fixture.innerHTML = html; };
  const read = snapshot => RelayRecovery.observe({ snapshotText: snapshot.text, stats: snapshot.stats, url: location.href }, 'synthetic-document');
  const rejection = (code, attempt = 1) => ({ code, message: 'Target was rejected before dispatch; earlier history is preserved.', action: 'relay.fill("e1", "Example");', attempt, dispatchState: 'not_dispatched' });
  let example;
  test('Detached elements receive fresh registry bindings and a first DOM-only recovery', () => {
    mount('<form aria-label="Recovered draft"><input aria-label="Name"><input aria-label="Email"></form>');
    const before = RelayDOM.capture(), oldNode = fixture.querySelector('input'); oldNode.replaceWith(oldNode.cloneNode(true));
    const after = RelayDOM.capture(), observation = RelayRecovery.compare(read(before), read(after));
    assert(before.getElement('e1') === null && after.getElement('e1') !== oldNode, 'Registry not refreshed');
    assert(RelayRecovery.mode(rejection('DETACHED_TARGET'), observation) === 'dom', 'Detached target unnecessarily required an image');
    example = { snapshotText: after.text, observation, recoveryContext: { ...rejection('DETACHED_TARGET'), inputMode: 'dom' } };
  });
  test('An actual newly opened native dialog upgrades a DOM recovery to visual', () => {
    mount('<button>Finish</button><dialog aria-label="Review changes"><p>Check the local preview.</p><button>Continue</button></dialog>');
    const before = RelayDOM.capture(), dialog = fixture.querySelector('dialog'); dialog.showModal();
    try {
      const observation = RelayRecovery.compare(read(before), read(RelayDOM.capture()));
      assert(observation.events.includes('dialogs_changed'), 'Dialog change missing');
      assert(RelayRecovery.mode(rejection('UNKNOWN_REFERENCE'), observation) === 'visual', 'Dialog did not upgrade recovery');
    } finally { dialog.close(); }
  });
  test('Real DOM occlusion increases diagnostics and upgrades a first DOM recovery', () => {
    mount('<button style="width:170px;height:45px">Finish</button><div id="cover" hidden style="position:absolute;left:16px;top:16px;width:190px;height:55px;background:white;z-index:10"></div>');
    const before = RelayDOM.capture(); fixture.querySelector('#cover').hidden = false;
    const observation = RelayRecovery.compare(read(before), read(RelayDOM.capture()));
    assert(observation.events.includes('occlusion_increased'), 'Occlusion increase missing');
    assert(RelayRecovery.mode(rejection('DETACHED_TARGET'), observation) === 'visual', 'Occlusion did not upgrade recovery');
  });
  test('Current validation errors and results replace earlier details in the summary', () => {
    mount('<input aria-label="Name"><p role="alert">A name is required.</p>'); const before = RelayDOM.capture();
    fixture.querySelector('p').setAttribute('role', 'status'); fixture.querySelector('p').textContent = 'Draft prepared locally.';
    const observation = RelayRecovery.compare(read(before), read(RelayDOM.capture()), 'dispatched');
    assert(observation.events.includes('validation_errors_changed') && observation.events.includes('status_messages_changed'), 'Result change missing');
    assert(observation.details.some(item => item.text === 'Draft prepared locally.') && !JSON.stringify(observation).includes('A name is required.'), 'Old details resent');
  });
  test('Filled-state observations do not transmit native or editable field contents', () => {
    mount('<form aria-label="Draft"><input aria-label="Name"><div contenteditable aria-label="Body" style="border:1px solid #ccc;min-height:25px"></div></form>');
    const before = RelayDOM.capture(); fixture.querySelector('input').value = 'NATIVE_PRIVATE_TEST'; fixture.querySelector('[contenteditable]').textContent = 'EDITOR_PRIVATE_TEST';
    const current = RelayDOM.capture(), observation = RelayRecovery.compare(read(before), read(current), 'edit_verified');
    assert(!JSON.stringify(observation).includes('PRIVATE_TEST') && !current.text.includes('PRIVATE_TEST'), 'Field value leaked');
    assert(observation.lastAction === 'edit_verified', 'Local verified-edit cue missing');
  });
  test('Second recovery is visual and visual failure codes never select DOM-only', () => {
    const observation = { events: ['no_filtered_change'], details: [], lastAction: 'none' };
    for (const code of RelayRecovery.codes) assert(RelayRecovery.mode(rejection(code, 2), observation) === 'visual', 'Second attempt was not visual');
    for (const code of ['TARGET_CHANGED', 'MODEL_BLOCKED', 'NO_PROGRESS']) assert(RelayRecovery.mode(rejection(code), observation) === 'visual', 'Visual failure downgraded');
  });
  test('Diagnostics contain counts, never screenshot payloads or observation contents', () => {
    const data = { snapshotText: example.snapshotText, history: [], observation: example.observation, screenshot: 'data:image/jpeg;base64,/9j/2Q==' };
    const metrics = RelayRecovery.metrics(data);
    assert(metrics.screenshotBytes === 4 && metrics.requestBytes > 0 && !JSON.stringify(metrics).includes('/9j'), 'Unsafe metrics');
    assert(RelayRecovery.validObservation(example.observation), 'Invalid observation shape');
  });
  test('The derived comparison reports no change when current emitted content is unchanged', () => {
    mount('<input aria-label="Name"><input aria-label="Email">'); const a = RelayDOM.capture(), b = RelayDOM.capture();
    const summary = RelayRecovery.compare(read(a), read(b));
    assert(summary.events.length === 1 && summary.events[0] === 'no_filtered_change', 'Identical content treated as changed');
  });
  fixture.replaceChildren(); document.querySelector('header').inert = false;
  for (const id of ['summary', 'results', 'example']) document.getElementById(id).hidden = false;
  const passed = results.filter(row => row.pass).length;
  document.querySelector('#summary').textContent = `${passed}/${results.length} adaptive recovery checks passed`;
  document.querySelector('#results').replaceChildren(...results.map(row => { const item = document.createElement('li'); item.className = row.pass ? 'pass' : 'fail'; item.textContent = `${row.pass ? 'PASS' : 'FAIL'}: ${row.name}${row.error ? ' — ' + row.error : ''}`; return item; }));
  document.querySelector('#example').textContent = JSON.stringify(example, null, 2);
  document.title = `${passed === results.length ? 'PASS' : 'FAIL'}: ClickFlow adaptive recovery`;
});
