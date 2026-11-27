// AI-Web console shell: menu, namespace picker, loading splash and hash routing.
import { h, icon, ICONS, badge, errorBox, fill, add } from './dom.js';
import { call, infra } from './api.js';
import * as dashboard from './views/dashboard.js';
import * as deployVm from './views/deploy-vm.js';
import * as deployInference from './views/deploy-inference.js';
import * as deployApp from './views/deploy-app.js';
import * as service from './views/service.js';
import * as later from './views/later.js';

const ROUTES = {
  dashboard: { view: dashboard, crumb: ['대시보드'] },
  'deploy-vm': { view: deployVm, crumb: ['AI 서비스 배포', 'GPU-VM 생성'] },
  'deploy-inference': { view: deployInference, crumb: ['AI 서비스 배포', '추론 서비스 배포'] },
  'deploy-app': { view: deployApp, crumb: ['AI 서비스 배포', 'AI 응용 배포'] },
  service: { view: service, crumb: ['서비스 운영'] },
  catalog: { view: later.catalog, crumb: ['모델 · 응용 카탈로그'] },
  automation: { view: later.automation, crumb: ['자동화 · 에이전트'] },
};
const NS_KEY = 'aiweb.ns';
const DEFAULT_NS = 'gpu-vm';

const ctx = { ns: '', nsList: [], mode: 'review', go, params: new URLSearchParams() };
let cleanup = null;

function go(route, params) {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  location.hash = '#/' + route + q;
}

function parseHash() {
  const [path, q] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: ROUTES[path] ? path : 'dashboard', params: new URLSearchParams(q || '') };
}

function drawMenu(active) {
  const link = (name, label, ic, sub) => h('a', {
    class: 'nav' + (name === active ? ' nav-on' : '') + (sub ? ' nav-sub' : ''), href: '#/' + name,
    'aria-current': name === active ? 'page' : null,
  }, ic ? icon(ic) : null, label);
  document.getElementById('side').replaceChildren(
    h('div', { class: 'brand' }, h('div', { class: 'mcmp-logo', role: 'img', 'aria-label': 'AI-MCMP 로고' }),
      h('div', {}, h('b', { text: 'AI-MCMP' }), h('small', { text: 'Web Portal' }))),
    h('div', { class: 'menu' },
      h('span', { class: 'menu-h', text: 'AI 서비스 인프라' }),
      link('dashboard', '대시보드', ICONS.dashboard),
      h('span', { class: 'nav' + (active.startsWith('deploy') ? ' nav-on' : '') }, icon(ICONS.deploy), 'AI 서비스 배포'),
      link('deploy-vm', 'GPU-VM 생성', null, true),
      link('deploy-inference', '추론 서비스 배포', null, true),
      link('deploy-app', 'AI 응용 배포', null, true),
      link('service', '서비스 운영', ICONS.service),
      h('span', { class: 'menu-h', text: '관리' }),
      link('catalog', '모델 · 응용 카탈로그', ICONS.catalog),
      link('automation', '자동화 · 에이전트', ICONS.automation)));
}

function nsPicker() {
  const wrap = h('div', { class: 'dd' });
  const menu = h('div', { class: 'dd-menu', role: 'listbox', 'aria-label': '네임스페이스', hidden: true });
  const chevron = icon(ICONS.chevron, 16);
  chevron.classList.add('dd-ch');
  const btn = h('button', { type: 'button', class: 'dd-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' },
    h('span', { class: 'dd-k', text: '네임스페이스' }), h('span', { class: 'dd-v mono', text: ctx.ns || '—' }), chevron);
  const close = () => { menu.hidden = true; wrap.classList.remove('dd-on'); btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    wrap.classList.toggle('dd-on', open);
    btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  menu.append(h('div', { class: 'dd-h' }, h('span', { text: '네임스페이스' }), h('span', { class: 'mono', text: 'GET /ns' })),
    ...ctx.nsList.map((ns) => h('button', {
      type: 'button', role: 'option', class: 'dd-o' + (ns.id === ctx.ns ? ' dd-o-on' : ''), 'aria-selected': String(ns.id === ctx.ns),
      onclick: () => { close(); setNs(ns.id); },
    }, h('span', { class: 'dd-l' }, h('b', { class: 'mono', text: ns.id }), h('span', { text: ns.description || '' })),
      h('span', { class: 'dd-c' }), h('span', { class: 'dd-ck' }, ns.id === ctx.ns ? icon(ICONS.check, 16) : null))),
    h('div', { class: 'dd-f' }, h('span', { text: '+ 네임스페이스 추가' }), badge('b-soon', '준비 중')));
  wrap.append(btn, menu);
  return wrap;
}

function setNs(ns) {
  ctx.ns = ns;
  try { localStorage.setItem(NS_KEY, ns); } catch { /* storage may be blocked */ }
  route();
}

function topbar(crumb) {
  return h('div', { class: 'topbar' },
    h('div', { class: 'crumb' }, 'AI-MCMP', ...crumb.map((c, i) => [' / ', i === crumb.length - 1 ? h('b', { text: c }) : c])),
    h('div', { class: 'topbar-r' },
      ctx.mode === 'review' ? h('span', { class: 'mode-review', title: 'AIWEB_INFRA_CREATE_MODE=review: GPU-VM 생성은 검증만 하고 만들지 않습니다' }, 'GPU-VM 생성: 검증 모드') : null,
      nsPicker()));
}

async function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  const { name, params } = parseHash();
  ctx.params = params;
  const r = ROUTES[name];
  drawMenu(name);
  const main = document.getElementById('main');
  const body = h('div', { class: 'cols-wrap' });
  fill(main, topbar(r.crumb), body);
  try {
    cleanup = (await r.view.render(body, ctx)) || null;
  } catch (err) {
    fill(body, errorBox(err));
  }
  window.scrollTo(0, 0);
}

/* Loading splash: shown while the console reads its first state, at least long enough to read. */
function splash() {
  const el = document.getElementById('splash');
  const shownAt = Date.now();
  el.hidden = false;
  el.classList.add('is-in');
  el.focus({ preventScroll: true });
  const close = () => {
    if (el.hidden || el.classList.contains('is-closing')) return;
    el.classList.add('is-closing');
    setTimeout(() => { el.hidden = true; el.classList.remove('is-closing'); }, 350);
  };
  el.addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return () => setTimeout(close, Math.max(0, 2500 - (Date.now() - shownAt)));
}

async function boot() {
  const done = splash();
  try {
    const [status, nsResp] = await Promise.all([call('GET', '/status'), infra('GET', '/ns')]);
    ctx.mode = status.data.infraCreateMode;
    ctx.nsList = nsResp.data.ns || [];
    let saved = '';
    try { saved = localStorage.getItem(NS_KEY) || ''; } catch { /* storage may be blocked */ }
    const ids = ctx.nsList.map((n) => n.id);
    ctx.ns = ids.includes(saved) ? saved : (ids.includes(DEFAULT_NS) ? DEFAULT_NS : (ids[0] || ''));
  } catch (err) {
    document.getElementById('main').replaceChildren(h('div', { class: 'err', text: 'AI-Infra 연결을 확인하지 못했습니다: ' + err.message }));
  }
  done();
  window.addEventListener('hashchange', route);
  await route();
}

boot();
