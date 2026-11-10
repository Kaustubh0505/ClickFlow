fetch('/index.html').then(response => response.text()).then(html => {
  document.querySelector('iframe').srcdoc = html.replace('<head>', '<head><base href="/">').replace('src="ui-client.js"', 'src="tests/confirmation-panel-mock.js"');
});
addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== document.querySelector('iframe').contentWindow) return;
  if (event.data === 'mock-approved') document.querySelector('#result').textContent = 'Mock dispatch count: 1. Single action approved.';
  if (event.data === 'mock-cancelled') document.querySelector('#result').textContent = 'Mock dispatch count: 0. Cancelled before dispatch.';
});
