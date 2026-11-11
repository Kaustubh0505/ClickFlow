/* Geometry is in viewport CSS pixels. x/y are the robot's center, independent of card size. */
(() => {
  function layout({ x, y, width, height, cardHeight, left = 0, top = 0 }) {
    const margin = 8, robot = Math.min(96, width - 16, height - 16);
    const cardWidth = Math.min(220, width - margin * 2);
    const cx = Math.max(left + margin + robot / 2, Math.min(x, left + width - margin - robot / 2));
    const cy = Math.max(top + margin + robot / 2, Math.min(y, top + height - margin - robot / 2));
    const below = top + height - margin - cy - robot / 2 - 8;
    const above = cy - robot / 2 - top - margin - 8;
    const direction = below >= Math.min(cardHeight, 240) || below >= above ? 'below' : 'above';
    const available = Math.max(0, direction === 'below' ? below : above);
    const h = Math.min(cardHeight, available);
    const cardLeft = Math.max(left + margin, Math.min(cx - cardWidth / 2, left + width - cardWidth - margin));
    const cardTop = direction === 'below' ? cy + robot / 2 + 8 : cy - robot / 2 - 8 - h;
    const hostLeft = Math.min(cardLeft, cx - robot / 2), hostTop = Math.min(cardTop, cy - robot / 2);
    return { x: cx, y: cy, left: hostLeft, top: hostTop,
      width: Math.max(cardLeft + cardWidth, cx + robot / 2) - hostLeft,
      height: Math.max(cardTop + h, cy + robot / 2) - hostTop,
      robotLeft: cx - robot / 2 - hostLeft, robotTop: cy - robot / 2 - hostTop,
      cardLeft: cardLeft - hostLeft, cardTop: cardTop - hostTop, cardWidth, cardHeight: h, direction };
  }
  globalThis.ClickFlowLayout = Object.freeze({ layout });
})();
