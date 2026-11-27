// Small DOM helpers. All text goes through textContent, so API values never become markup.

/** h('div', {class: 'card', onclick: fn}, 'text', child) builds an element. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, kids);
  return el;
}

/** fill replaces el's children; null and false children are skipped (replaceChildren would print "null"). */
export function fill(el, ...kids) {
  el.replaceChildren();
  append(el, kids);
  return el;
}

/** add appends children, skipping null and false. */
export function add(el, ...kids) {
  append(el, kids);
  return el;
}

function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** icon(['M12 5v14', ...]) draws a 24x24 stroke icon from fixed path data. */
export function icon(paths, size = 18) {
  const s = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}

export const ICONS = {
  dashboard: ['M3 3h7v9H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 16h7v5H3z'],
  deploy: ['M12 17V9', 'M8.5 12.5 12 9l3.5 3.5', 'M7 18H6.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.6 8.5 4.5 4.5 0 0 1 17.5 18H17'],
  service: ['M12 3v8', 'M6.4 6.4a8 8 0 1 0 11.2 0'],
  catalog: ['M12 3 3 7.5l9 4.5 9-4.5z', 'm3 12 9 4.5 9-4.5', 'm3 16.5 9 4.5 9-4.5'],
  automation: ['M13 2 4 14h7l-1 8 9-12h-7z'],
  plus: ['M12 5v14', 'M5 12h14'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  chevron: ['m6 9 6 6 6-6'],
  refresh: ['M21 12a9 9 0 1 1-3-6.7', 'M21 3v6h-6'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h.01'],
  arrow: ['M5 12h14', 'm13 6 6 6-6 6'],
};

/** goButton is a button-styled link to the next screen. */
export const goButton = (label, href, primary = false) => h('a', { class: 'btn btn-sm btn-next' + (primary ? ' btn-primary' : ''), href }, label, icon(ICONS.arrow, 15));

/** emptyState shows a message with the actions that fill it, on their own line. */
export const emptyState = (text, ...actions) => h('div', { class: 'empty' }, h('p', { class: 'empty-t', text }), actions.length ? h('div', { class: 'empty-a' }, ...actions) : null);

/** doneMessage is a success box: what happened on the left, where to go next on the right. */
export const doneMessage = (kids, action) => h('div', { class: 'msg m-ok msg-act' }, h('div', { class: 'cell', style: { minWidth: 0 } }, ...[kids].flat()), action || null);

/** facts lays out label/value pairs as a grid of small labelled cells; empty values are skipped. */
export const facts = (pairs) => h('dl', { class: 'facts' }, ...pairs.filter(([, v]) => v !== '' && v != null)
  .map(([k, v, mono]) => h('div', { class: 'fact' }, h('dt', { text: k }), h('dd', { class: mono ? 'mono' : '', text: String(v) }))));

/** moreButton is the small "상세" button that opens a detail dialog. */
export const moreButton = (label, onclick, title) => h('button', { type: 'button', class: 'more-btn', title: title || label, 'aria-label': title || label, onclick }, icon(ICONS.info, 14), label);

export const badge = (cls, text) => h('span', { class: 'badge ' + cls, text });
export const cspTag = (csp, extra) => h('span', { class: 'csp csp-' + cspName(csp) }, h('span', { class: 'dot' }), cspName(csp), extra ? ' · ' + extra : '');

/** cspName turns a provider name ("aws") into its label ("AWS"). */
export function cspName(p) {
  const v = String(p || '').toLowerCase();
  return { aws: 'AWS', azure: 'Azure', gcp: 'GCP', alibaba: 'Alibaba', ncp: 'NCP', nhn: 'NHN', kt: 'KT', ibm: 'IBM', tencent: 'Tencent', openstack: 'OpenStack' }[v] || (p || '—');
}

export const money = (v) => (typeof v === 'number' && v > 0 ? '$' + v.toFixed(2) : '—');
export function shortTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
export const mask = (key) => (key ? key.slice(0, 4) + '••••••••' + key.slice(-4) : '');

let toastTimer = null;
/** toast shows a short message at the bottom right. */
export function toast(message, bad = false) {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status' });
    document.body.append(el);
  }
  el.className = 'toast' + (bad ? ' bad' : '');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

/** confirmButton needs two clicks: the first arms it, the second runs action. */
export function confirmButton(label, armedLabel, cls, action) {
  let armed = false;
  const b = h('button', { type: 'button', class: 'btn btn-sm ' + cls, text: label });
  b.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      b.textContent = armedLabel;
      setTimeout(() => { armed = false; if (!b.disabled) b.textContent = label; }, 4000);
      return;
    }
    b.disabled = true;
    try { await action(); } finally { b.disabled = false; armed = false; b.textContent = label; }
  });
  return b;
}

/** section builds a titled card. */
export function section(title, ...body) {
  return h('section', { class: 'card panel' }, h('h2', { class: 'h2', text: title }), ...body);
}

/** errorBox shows an API failure in place of content. */
export const errorBox = (err) => h('div', { class: 'err', text: err && err.message ? err.message : String(err) });

/** openDialog shows a modal card; it closes on the close button, Esc or a click outside. */
export function openDialog(title, ...body) {
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const closeBtn = h('button', { type: 'button', class: 'btn btn-sm', text: '닫기', onclick: close });
  const overlay = h('div', { class: 'dialog-overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'card dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'row-between' }, h('h2', { class: 'h2', text: title }), closeBtn), ...body));
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  closeBtn.focus();
  return { overlay, close };
}
