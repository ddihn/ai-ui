// Client-side paging for lists and card grids: a page-size select, the shown range and page buttons.
import { h, fill } from './dom.js';

/** pageNumbers returns the page indexes to show, with null for a gap: 0 … 4 5 6 … 12. */
function pageNumbers(cur, pages) {
  const out = [];
  for (let p = 0; p < pages; p++) {
    if (p === 0 || p === pages - 1 || Math.abs(p - cur) <= 1) out.push(p);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}

/**
 * createPager keeps the page state of one list. Call slice(items) when drawing the list: it returns the
 * items of the current page and redraws the pager. onChange runs when the user changes page or size.
 * The pager hides itself when everything fits on the smallest page.
 */
export function createPager({ sizes = [5, 10, 15], unit = '개', label = '목록', onChange = () => {} } = {}) {
  const st = { page: 0, size: sizes[0] };
  const el = h('div', { class: 'pager' });
  const go = (p) => { st.page = p; onChange(); };

  function draw(count, pages) {
    el.hidden = count <= sizes[0];
    if (el.hidden) return;
    const from = st.page * st.size + 1;
    const to = Math.min(count, (st.page + 1) * st.size);
    const select = h('select', { class: 'inp inp-sel pager-size', 'aria-label': `한 페이지에 보일 ${label} 수`,
      onchange: (e) => { st.size = Number(e.target.value); st.page = 0; onChange(); } },
    ...sizes.map((n) => h('option', { value: String(n), selected: n === st.size ? true : null, text: `${n}${unit}씩 보기` })));
    fill(el,
      h('div', { class: 'row' }, select, h('span', { class: 'cap', text: `${count}${unit} 중 ${from}–${to}` })),
      pages > 1 ? h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-sm', text: '이전', disabled: st.page === 0, onclick: () => go(st.page - 1) }),
        ...pageNumbers(st.page, pages).map((p) => (p === null ? h('span', { class: 'cap', text: '…' })
          : h('button', { type: 'button', class: 'chip' + (p === st.page ? ' chip-on' : ''), 'aria-current': p === st.page ? 'page' : null, text: String(p + 1), onclick: () => go(p) }))),
        h('button', { type: 'button', class: 'btn btn-sm', text: '다음', disabled: st.page >= pages - 1, onclick: () => go(st.page + 1) })) : null);
  }

  return {
    el,
    /** slice returns the current page of items and redraws the pager. */
    slice(items) {
      const pages = Math.max(1, Math.ceil(items.length / st.size));
      st.page = Math.min(st.page, pages - 1);
      draw(items.length, pages);
      return items.slice(st.page * st.size, (st.page + 1) * st.size);
    },
    /** reset goes back to the first page, e.g. after the filter changed. */
    reset() { st.page = 0; },
    /** showPageOf moves to the page holding index i (to keep a selected item in view). */
    showPageOf(i) { if (i >= 0) st.page = Math.floor(i / st.size); },
  };
}
