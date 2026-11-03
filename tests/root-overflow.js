(() => {
  const results = document.querySelector('#results');
  const check = (value, message) => { if (!value) throw new Error(message); const row = document.createElement('li'); row.textContent = `PASS: ${message}`; results.append(row); };
  try {
    check(document.body.clientHeight === 0 && getComputedStyle(document.documentElement).overflowY === 'visible', 'Fixture has a zero-height body with viewport-propagated overflow');
    const snapshot = RelayDOM.capture();
    check(snapshot.text.includes('"Search products"') && snapshot.text.includes('button "Search"'), 'Visible input and Search button survive document-root clipping');
    check(!snapshot.text.includes('Actually clipped') && !snapshot.text.includes('Offscreen') && !snapshot.text.includes('"Hidden"'), 'Real clipping, offscreen and hidden controls remain excluded');
    const rejected = snapshot.stats.rejections;
    check(rejected.hidden >= 1 && rejected.offscreen >= 1 && rejected.ancestorClipped >= 1, 'Diagnostics distinguish suppression, offscreen and ancestor clipping');
    check(RelayDOM.capture({ maxElements: 1 }).stats.rejections.budget >= 1, 'Diagnostics report controls omitted by budget');
    const run = RelayPage.capture();
    let code;
    try { RelayPage.validate(run.snapshotId, 'relay.click("e999");'); } catch (error) { code = error.code; }
    check(code === 'UNKNOWN_REFERENCE', 'Invented references have an explicit unknown-reference error');
    const ref = run.snapshotText.split('\n').find((line) => line.includes('button "Search"')).match(/^\[(e\d+)\]/)[1];
    RelayPage.validate(run.snapshotId, `relay.click("${ref}");`);
    document.querySelector('#search').remove();
    let detached;
    try { RelayPage.execute(run.snapshotId, 0); } catch (error) { detached = error; }
    check(detached?.code === 'DETACHED_TARGET' && detached.dispatched === false, 'Detached target is distinguished and confirmed not dispatched');
    document.querySelector('#stats').textContent = JSON.stringify(snapshot.stats, null, 2);
    document.title = 'PASS: Root overflow regression';
  } catch (error) { results.append(`FAIL: ${error.message}`); document.title = 'FAIL: Root overflow regression'; }
})();
