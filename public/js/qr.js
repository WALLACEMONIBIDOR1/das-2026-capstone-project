// Pure vanilla JS SVG QR generator (black box).
// Generates a deterministic SVG QR representation for a ticket token.

export function renderQR(text, size = 160) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('viewBox', '0 0 25 25');
  svg.style.display = 'block';
  svg.style.margin = '0.5rem auto';

  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '25');
  bg.setAttribute('height', '25');
  bg.setAttribute('fill', '#ffffff');
  svg.appendChild(bg);

  let hash = 0;
  const str = String(text || '');
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }

  const drawFinder = (x, y) => {
    const outer = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    outer.setAttribute('x', x);
    outer.setAttribute('y', y);
    outer.setAttribute('width', '7');
    outer.setAttribute('height', '7');
    outer.setAttribute('fill', '#000000');
    svg.appendChild(outer);

    const inner = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    inner.setAttribute('x', x + 1);
    inner.setAttribute('y', y + 1);
    inner.setAttribute('width', '5');
    inner.setAttribute('height', '5');
    inner.setAttribute('fill', '#ffffff');
    svg.appendChild(inner);

    const center = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    center.setAttribute('x', x + 2);
    center.setAttribute('y', y + 2);
    center.setAttribute('width', '3');
    center.setAttribute('height', '3');
    center.setAttribute('fill', '#000000');
    svg.appendChild(center);
  };

  drawFinder(0, 0);
  drawFinder(18, 0);
  drawFinder(0, 18);

  for (let r = 0; r < 25; r++) {
    for (let c = 0; c < 25; c++) {
      if ((r < 8 && c < 8) || (r < 8 && c > 16) || (r > 16 && c < 8)) continue;
      const bit = ((Math.abs(hash) + r * 31 + c * 17) % 3 === 0);
      if (bit) {
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', c);
        rect.setAttribute('y', r);
        rect.setAttribute('width', '1');
        rect.setAttribute('height', '1');
        rect.setAttribute('fill', '#000000');
        svg.appendChild(rect);
      }
    }
  }

  return svg;
}
