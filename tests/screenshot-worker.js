importScripts('../screenshot.js');
self.onmessage = async ({ data }) => {
  try { self.postMessage({ jpeg: await RelayScreenshot.resize(data) }); }
  catch (error) { self.postMessage({ error: error.message }); }
};
