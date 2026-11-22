import { animate, inView, hover, press } from 'motion';

const preference = matchMedia('(prefers-reduced-motion: reduce)');
const hoverDevice = matchMedia('(hover: hover) and (pointer: fine)');
const animations = new Map();
const cleanups = [];
const cursor = document.querySelector('.cursor');
const demoElements = [cursor, document.querySelector('#mail'), document.querySelector('#decisions'), document.querySelector('.float img')];

function applyFinal(element, values) {
  for (const [property, value] of Object.entries(values)) {
    element.style[property] = Array.isArray(value) ? value.at(-1) : value;
  }
}

function stop(element) {
  animations.get(element)?.controls.stop();
  animations.delete(element);
}

function play(element, values, options = {}) {
  if (!element) return;
  stop(element);
  if (preference.matches) {
    applyFinal(element, values);
    return;
  }
  try {
    const controls = animate(element, values, { duration: 0.4, ease: [0.22, 1, 0.36, 1], ...options });
    animations.set(element, { controls, values });
  } catch {
    applyFinal(element, values);
  }
}

function reveal(element, delay = 0, distance = 12) {
  play(element, { opacity: [0, 1], transform: [`translateY(${distance}px)`, 'translateY(0px)'] }, { delay });
}

function cancelDemo() {
  for (const element of demoElements) {
    const entry = animations.get(element);
    if (!entry) continue;
    stop(element);
    applyFinal(element, entry.values);
  }
  if (cursor) cursor.style.opacity = '0';
}

function finishAll() {
  for (const [element, entry] of animations) {
    entry.controls.stop();
    applyFinal(element, entry.values);
  }
  animations.clear();
}

window.ClickFlowSiteMotion = {
  moveCursor(transform, visible) {
    play(cursor, { transform, opacity: visible ? 1 : 0 }, { duration: 0.3 });
  },
  hideCursor() {
    stop(cursor);
    cursor.style.opacity = '0';
  },
  enter: reveal,
  complete() {
    play(document.querySelector('.float img'), {
      transform: ['translateY(0px)', 'translateY(-6px)', 'translateY(0px)']
    }, { duration: 0.45 });
  },
  cancelDemo
};

try {
  document.querySelectorAll('.pitch > *').forEach((element, index) => reveal(element, index * 0.06, 14));
  reveal(document.querySelector('.stage'), 0.16, 16);

  const groups = document.querySelectorAll(
    '.section-heading, .workflow, .voice-section .split-section > div, .voice-illustration, ' +
    '.product .cards article, .product h2, .steps-grid article, .provider-section .split-section > div, ' +
    '.data-note, .faq-section > div, .setup > div'
  );
  groups.forEach(element => {
    cleanups.push(inView(element, () => {
      const siblings = element.parentElement;
      const index = siblings.matches('.workflow-grid, .steps-grid, .cards')
        ? [...siblings.children].indexOf(element)
        : 0;
      reveal(element, index * 0.06);
      if (element.matches('.voice-illustration')) {
        play(element.querySelector('.transcript'), { opacity: [0, 1] }, { delay: 0.18 });
      }
    }, { amount: 0.15 }));
  });

  const buttons = document.querySelectorAll('.primary, .secondary, .navcta');
  cleanups.push(hover(buttons, element => {
    if (hoverDevice.matches) play(element, { transform: 'translateY(-2px)' }, { duration: 0.16 });
    return () => play(element, { transform: 'translateY(0px)' }, { duration: 0.16 });
  }));
  cleanups.push(press(buttons, element => {
    play(element, { transform: 'translateY(1px) scale(0.98)' }, { duration: 0.1 });
    return () => play(element, { transform: 'translateY(0px) scale(1)' }, { duration: 0.16 });
  }));

  for (const details of document.querySelectorAll('.faq-list details')) {
    const onToggle = () => {
      const answer = details.querySelector('p');
      if (details.open) play(answer, { opacity: [0, 1] }, { duration: 0.18 });
      else {
        stop(answer);
        answer.style.opacity = '1';
      }
    };
    details.addEventListener('toggle', onToggle);
    cleanups.push(() => details.removeEventListener('toggle', onToggle));
  }
} catch {
  finishAll();
}

function onPreferenceChange() {
  if (preference.matches) finishAll();
}
preference.addEventListener('change', onPreferenceChange);
function cleanup() {
  finishAll();
  cleanups.splice(0).forEach(dispose => dispose());
  preference.removeEventListener('change', onPreferenceChange);
  cancelDemo();
}
window.addEventListener('pagehide', event => {
  if (event.persisted) {
    finishAll();
    cancelDemo();
  } else {
    cleanup();
  }
});
