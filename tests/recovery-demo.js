let replacementTimer, stopTimer;
const pauseChanges = () => {
  clearInterval(replacementTimer); clearTimeout(stopTimer);
  document.querySelector('#updates').textContent = 'Changes paused. Finish button is stable.';
};
document.querySelector('#start').addEventListener('click', () => {
  clearInterval(replacementTimer); clearTimeout(stopTimer);
  document.querySelector('#updates').textContent = 'Button replacement is running.';
  replacementTimer = setInterval(() => {
    const button = document.querySelector('#finish');
    button.replaceWith(button.cloneNode(true));
  }, 100);
  stopTimer = setTimeout(pauseChanges, 5000);
});
document.querySelector('#pause').addEventListener('click', pauseChanges);
document.querySelector('#target').addEventListener('click', (event) => {
  if (event.target.closest('#finish')) document.querySelector('#result').textContent = 'Finished successfully.';
});
