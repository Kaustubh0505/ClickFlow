(async () => {
  const results = document.querySelector('#results');
  const check = (ok, message) => { if (!ok) throw new Error(message); const row = document.createElement('li'); row.textContent = `PASS: ${message}`; results.append(row); };
  const ref = (snapshot, name) => snapshot.snapshotText.split('\n').find((line) => line.includes(name))?.match(/^\[(e\d+)\]/)?.[1];
  try {
    const first = RelayPage.capture(1), search = ref(first, 'searchbox'), oldButton = ref(first, 'button "Search"');
    RelayPage.validate(first.snapshotId, `relay.type("${search}", "headphones");`); RelayPage.execute(first.snapshotId, 0);
    await RelayPage.settle();
    const second = RelayPage.capture(2), newButton = ref(second, 'button "Search"');
    check(oldButton !== newButton, 'Typing rerenders the Search button and shifts its ClickFlow reference');
    check(first.snapshotId !== second.snapshotId, 'Each step receives a new snapshot');
    let staleRejected = false;
    try { RelayPage.validate(first.snapshotId, `relay.click("${oldButton}");`); } catch { staleRejected = true; }
    check(staleRejected, 'Previous snapshot cannot execute another action');
    RelayPage.validate(second.snapshotId, `relay.click("${newButton}");`); RelayPage.execute(second.snapshotId, 0);
    check(document.querySelector('#result').textContent === 'Searched for: headphones', 'Fresh reference clicks Search and submits the typed query');
    const delayed = document.createElement('p'); document.body.append(delayed);
    const start = performance.now();
    setTimeout(() => { delayed.textContent = 'Delayed page update'; }, 450);
    await RelayPage.settle();
    check(performance.now() - start >= 740 && delayed.textContent === 'Delayed page update', 'Settling waits for delayed mutations and a quiet interval');
    const churn = setInterval(() => { delayed.textContent = String(performance.now()); }, 50);
    const busyStart = performance.now(); await RelayPage.settle(); clearInterval(churn);
    check(performance.now() - busyStart >= 1900 && performance.now() - busyStart < 3000, 'Continuously changing pages settle within the bounded two-second wait');
    document.title = 'PASS: ClickFlow fresh DOM checks';
  } catch (error) { const row = document.createElement('li'); row.textContent = `FAIL: ${error.message}`; results.append(row); document.title = 'FAIL: ClickFlow fresh DOM checks'; }
})();
