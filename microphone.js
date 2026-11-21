const allow = document.getElementById('allow');
const done = document.getElementById('done');
const status = document.getElementById('status');
allow.addEventListener('click', async event => {
  if (!event.isTrusted) return;
  allow.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    status.textContent = 'Microphone enabled. Return to the bot and click its mic to record.';
    allow.hidden = true;
    done.hidden = false;
    done.focus();
  } catch {
    status.textContent = 'Chrome could not access the microphone. Check microphone permissions and try again.';
  } finally { allow.disabled = false; }
});
done.addEventListener('click', async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id != null) await chrome.tabs.remove(tab.id);
});
