// Kleine SVG-Diagramme: gestapelte Flächen, Linien, gestapelte und gruppierte Balken.
const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
const num = v => v.toLocaleString('de-DE', { maximumFractionDigits: 2 });

function niceMax(v) {
  if (!(v > 0)) return { max: 1, step: 0.5 };
  const raw = v / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find(m => m * mag >= raw - 1e-9) * mag;
  return { max: Math.ceil(v / step - 1e-9) * step, step };
}

/** Balken mit runder Datenkante und gerader Grundlinie. */
function bar(x, y, w, h, round) {
  const r = round ? Math.min(3, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * @param o.kind   'area' | 'line' | 'stack' | 'group'
 * @param o.series [{name, color, values: (number|null)[]}]
 * @param o.ticks  [{i, text}] Beschriftungen der Zeitachse
 * @param o.label  i => Titel im Tooltip
 */
export function chart(host, o) {
  host.replaceChildren();
  host.classList.add('chart');
  const W = Math.max(280, host.clientWidth), H = o.height ?? 210;
  const L = 42, R = 6, T = 20, B = 22, n = o.count, pw = W - L - R, ph = H - T - B;
  const stacked = o.kind === 'area' || o.kind === 'stack', bars = o.kind === 'stack' || o.kind === 'group';
  let top = 0;
  for (let i = 0; i < n; i++) {
    const v = o.series.map(x => x.values[i] ?? 0);
    top = Math.max(top, stacked ? v.reduce((a, b) => a + b, 0) : Math.max(...v));
  }
  const { max, step } = o.max ? { max: o.max, step: o.max / 4 } : niceMax(top);
  const y = v => T + ph - v / max * ph;
  const slot = pw / n;
  const x = i => bars ? L + slot * (i + 0.5) : L + pw * i / Math.max(1, n - 1);

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', tabindex: 0, 'aria-label': o.title });
  const text = (tx, ty, str, anchor) => {
    const t = s('text', { x: tx, y: ty, 'text-anchor': anchor });
    t.textContent = str;
    return t;
  };
  for (let v = 0; v <= max + 1e-9; v += step) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v ? 'grid' : 'base' }),
      text(L - 6, y(v) + 4, num(v), 'end'));
  }
  svg.append(text(L - 6, 10, o.unit, 'end'));
  for (const t of o.ticks) {
    const tx = x(t.i);
    svg.append(text(tx, H - 5, t.text, tx > W - 20 ? 'end' : tx < L + 8 && !bars ? 'start' : 'middle'));
  }

  if (bars) {
    const inner = Math.min(o.kind === 'group' ? 30 : 22, slot * 0.72);
    for (let i = 0; i < n; i++) {
      if (o.kind === 'stack') {
        let base = 0;
        const last = o.series.findLastIndex(q => q.values[i] > 0);
        o.series.forEach((q, k) => {
          const v = q.values[i];
          if (!(v > 0)) return;
          const h = v / max * ph, gap = base > 0 && h > 3 ? (inner > 8 ? 2 : 1) : 0;
          svg.append(s('path', { d: bar(x(i) - inner / 2, y(base + v), inner, h - gap, k === last), fill: q.color }));
          base += v;
        });
      } else {
        const gap = inner > 10 ? 2 : 1, w = (inner - gap * (o.series.length - 1)) / o.series.length;
        o.series.forEach((q, k) => {
          const v = q.values[i];
          if (v > 0) svg.append(s('path', { d: bar(x(i) - inner / 2 + k * (w + gap), y(v), w, v / max * ph, true), fill: q.color }));
        });
      }
    }
  } else {
    // Lücken (null) unterbrechen die Kurve, statt sie auf null fallen zu lassen.
    const runs = [];
    for (let i = 0, run = null; i < n; i++) {
      if (o.series.every(q => q.values[i] == null)) run = null;
      else { if (!run) runs.push(run = []); run.push(i); }
    }
    for (const run of runs) {
      const base = Object.fromEntries(run.map(i => [i, 0]));
      for (const q of o.series) {
        const up = run.map(i => `${x(i).toFixed(1)},${y((stacked ? base[i] : 0) + (q.values[i] ?? 0)).toFixed(1)}`);
        if (stacked) {
          const down = run.map(i => `${x(i).toFixed(1)},${y(base[i]).toFixed(1)}`).reverse();
          svg.append(s('path', { d: `M${up.join('L')}L${down.join('L')}Z`, fill: q.color, class: 'area' }));
          run.forEach(i => { base[i] += q.values[i] ?? 0; });
        } else {
          svg.append(s('path', { d: `M${up.join('L')}`, stroke: q.color, class: 'line' }));
        }
      }
    }
  }

  const cross = s('rect', { y: T, height: ph, width: bars ? slot : 1, class: bars ? 'band' : 'cross', visibility: 'hidden' });
  bars ? svg.prepend(cross) : svg.append(cross);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  let cur = -1;
  const show = i => {
    cur = i = Math.max(0, Math.min(n - 1, i));
    cross.setAttribute('x', bars ? x(i) - slot / 2 : x(i));
    cross.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const head = document.createElement('div');
    head.className = 'tip-head';
    head.textContent = o.label(i);
    tip.append(head);
    for (const q of o.series) {
      const row = document.createElement('div'), key = document.createElement('i'),
        val = document.createElement('b'), name = document.createElement('span');
      key.style.background = q.color;
      val.textContent = q.values[i] == null ? '–' : `${num(q.values[i])} ${o.unit}`;
      name.textContent = q.name;
      row.append(key, val, name);
      tip.append(row);
    }
    tip.hidden = false;
    const w = tip.offsetWidth, px = x(i);
    tip.style.left = `${px > W / 2 ? Math.max(0, px - w - 12) : Math.min(W - w, px + 12)}px`;
  };
  const hide = () => { cur = -1; tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  const at = e => {
    const px = (e.clientX - svg.getBoundingClientRect().left) * W / svg.getBoundingClientRect().width;
    show(bars ? Math.floor((px - L) / slot) : Math.round((px - L) / pw * (n - 1)));
  };
  svg.addEventListener('pointermove', at);
  svg.addEventListener('pointerdown', at);
  svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', e => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); show(cur < 0 ? 0 : cur + d); }
  });
  host.append(svg, tip);
}

/** Ring für die Aufteilung einer Summe; die Werte stehen zusätzlich in der Liste darunter. */
export function ring(parts, title) {
  const total = parts.reduce((a, p) => a + p.value, 0), r = 80, C = 2 * Math.PI * r;
  const svg = s('svg', { viewBox: '0 0 200 200', class: 'ring', role: 'img', 'aria-label': title });
  svg.append(s('circle', { cx: 100, cy: 100, r, class: 'ring-track' }));
  const shown = parts.filter(p => total > 0 && p.value / total > 0.004);
  let off = 0;
  for (const p of shown) {
    const len = p.value / total * C, gap = shown.length > 1 ? 3 : 0;
    svg.append(s('circle', { cx: 100, cy: 100, r, class: 'ring-part', stroke: p.color,
      'stroke-dasharray': `${Math.max(1, len - gap)} ${C}`, 'stroke-dashoffset': -off, transform: 'rotate(-90 100 100)' }));
    off += len;
  }
  return svg;
}
