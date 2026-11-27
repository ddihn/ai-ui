// Shared pieces of the deploy screens: step bar and target node picker.
import { h, cspTag, fill, badge, emptyState, goButton } from './dom.js';
import { loadNodes, loadEndpoints, nodeStatusBadge, isRunning } from './data.js';

const STEPS = [
  { route: 'deploy-vm', label: 'GPU-VM 생성', status: (n) => `GPU-VM ${n.running}대 실행 중` + (n.total > n.running ? ` · 전체 ${n.total}대` : '') },
  { route: 'deploy-inference', label: '추론 서비스 배포', status: (n) => `추론 서비스 ${n.inference}개 서빙 중` },
  { route: 'deploy-app', label: 'AI 응용 배포', status: (n) => `AI 응용 ${n.app}개 활성` },
];

/**
 * stepBar spans the page with the three deploy screens and what each step has now in the namespace
 * (GPU-VMs, inference services, applications). The counts fill in once they are read.
 */
export function stepBar(current, ns) {
  const subs = STEPS.map(() => h('span', { class: 'cap', text: '확인 중…' }));
  const items = [];
  STEPS.forEach((st, i) => {
    const on = st.route === current;
    if (i) items.push(h('span', { class: 'step-arrow', 'aria-hidden': 'true', text: '›' }));
    items.push(h('a', { href: '#/' + st.route, class: 'step' + (on ? ' step-on' : ''), 'aria-current': on ? 'step' : null },
      h('span', { class: 'num', text: String(i + 1) }),
      h('span', { class: 'cell' }, h('span', { class: 'step-t', text: st.label }), subs[i])));
  });
  Promise.all([loadNodes(ns), loadEndpoints(ns)]).then(([nodes, byNode]) => {
    const eps = Object.values(byNode);
    const counts = {
      total: nodes.length,
      running: nodes.filter((n) => /^running/i.test(n.status)).length,
      inference: eps.flatMap((e) => e.inference).filter((e) => e.available).length,
      app: eps.flatMap((e) => e.app).filter((e) => e.available).length,
    };
    STEPS.forEach((st, i) => { subs[i].textContent = st.status(counts); });
  }).catch(() => subs.forEach((el) => { el.textContent = '현황을 읽지 못했습니다'; }));
  return h('nav', { class: 'steps', 'aria-label': '배포 단계' }, ...items);
}

/** targetPicker lists the namespace's nodes as cards, a page at a time; onPick(node) runs on a click. */
export function targetPicker(nodes, byNode, selected, onPick, pager) {
  if (!nodes.length) {
    return emptyState('배포할 GPU-VM이 없습니다.', goButton('GPU-VM 생성', '#/deploy-vm', true));
  }
  const grid = h('div', { class: 'grid3', role: 'group', 'aria-label': '대상 노드' }, ...pager.slice(nodes).map((n) => {
    const ep = byNode[n.key] || { inference: [], app: [] };
    const current = [ep.inference.map((e) => `${e.runtimeId} · ${e.modelId}`).join(', '), ep.app.map((e) => e.name).join(', ')].filter(Boolean).join(' / ');
    const on = selected && selected.key === n.key;
    const [cls, label] = nodeStatusBadge(n.status);
    return h('button', { type: 'button', class: 'opt' + (on ? ' opt-on' : ''), 'aria-pressed': String(!!on), onclick: () => onPick(n) },
      h('span', { class: 'row-between', style: { width: '100%' } }, cspTag(n.csp, `${n.infraId} · ${n.region}`), badge(cls, label)),
      h('span', { class: 'mono', style: { fontWeight: 600 }, text: n.id }),
      h('span', { class: 'cap', text: n.gpu }),
      h('span', { class: 'cap mono', text: current ? '현재: ' + current : '배포된 서비스 없음' }));
  }));
  return h('div', { class: 'cell', style: { gap: '10px' } }, grid, pager.el);
}

/** targetBlocker says why a node cannot take a deployment now, or '' when it can. */
export const targetBlocker = (n) => (!n ? '대상 GPU-VM을 고르세요' : isRunning(n) ? '' : `${n.id}가 실행 중이 아닙니다 (${n.status}). 실행 중인 GPU-VM에만 배포할 수 있습니다.`);

/** targetOf builds the AI-App deployment target for a node. */
export const targetOf = (ns, n) => ({ kind: 'node', nsId: ns, infraId: n.infraId, nodeId: n.id });

/**
 * actionBar keeps a screen's action buttons at the bottom of the window while the page scrolls.
 * It is sticky, not fixed: it takes its own space at the end of the page, so it never covers content.
 * Returns {el, setText(title, detail)}.
 */
export function actionBar(label, ...buttons) {
  const text = h('div', { class: 'action-text' });
  const el = h('div', { class: 'action-bar', role: 'region', 'aria-label': label }, text, h('div', { class: 'row' }, ...buttons));
  return { el, setText: (title, detail) => fill(text, h('b', { text: title }), h('span', { class: 'cap', text: detail })) };
}
