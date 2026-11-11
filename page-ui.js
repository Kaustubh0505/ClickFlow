(() => {
  if (globalThis.ClickFlowUIRegistry) return;
  const surfaces = new Map();
  globalThis.ClickFlowUIRegistry = Object.freeze({ register(name, surface) { surfaces.set(name, surface); } });
  globalThis.ClickFlowPageUI = Object.freeze({
    owns: node => [...surfaces.values()].some(s => s.owns?.(node)),
    activeElement: () => surfaces.get('launcher')?.activeElement?.() || document.activeElement,
    restoreFocus: () => surfaces.get('launcher')?.restoreFocus?.(),
    show: () => surfaces.get('launcher')?.show?.(),
    dismiss: () => surfaces.get('launcher')?.dismiss?.(),
    setHidden: value => { for (const s of surfaces.values()) s.setHidden?.(value); },
    concealed: () => [...surfaces.values()].every(s => s.concealed?.() !== false),
    captureWithoutUI(capture) {
      const entries = [...surfaces.values()];
      function next(index) { return index === entries.length ? capture() : entries[index].captureWithoutUI(() => next(index + 1)); }
      return next(0);
    },
  });
})();
