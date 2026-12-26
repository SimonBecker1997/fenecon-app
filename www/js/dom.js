/** Kurzform für DOM-Elemente: h('div.card_empty', {id: 'x'}, 'Text') → <div class="card empty" id="x">. */
export function h(tag, attrs, ...kids) {
  const [name, cls] = tag.split('.');
  const e = document.createElement(name);
  if (cls) e.className = cls.replaceAll('_', ' ');
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.filter(x => x != null));
  return e;
}
