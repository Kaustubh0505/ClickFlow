chrome.action.onClicked.addListener((tab) => {
  if (tab.id != null) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
    chrome.runtime.sendMessage({ type: 'clickflow:page-access', tabId: tab.id, windowId: tab.windowId }).catch(() => {});
  }
});
