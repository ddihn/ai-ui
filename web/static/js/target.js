// Shared pieces of the deploy screens: step bar and target node picker.
import { h, api, cspTag } from './dom.js';

const STEPS = [['deploy-vm', 'GPU-VM 생성', 'AI-Infra'], ['deploy-inference', '추론 서비스 배포', 'AI-App'], ['deploy-app', 'AI 응용 배포', 'AI-App']];

/** stepBar shows the three deploy screens with the current one highlighted. */
export function stepBar(current) {
  const items = [];
  STEPS.forEach(([route, label, fw], i) => {
    const on = route === current;
    if (i) items.push(h('span', { 'aria-hidden': 'true', class: 'cap', text: '→' }));
    items.push(h('a', { href: '#/' + route, class: 'row', style: { textDecoration: 'none', color: on ? '#111827' : '#5B6474', fontWeight: on ? 600 : 500 } },
      h('span', { class: 'num', style: { background: on ? '#1D4ED8' : '#9AA4B2' }, text: String(i + 1) }), label, api(fw)));
  });
  return h('div', { class: 'card row', style: { padding: '12px 18px', gap: '10px 14px' } }, ...items,
    h('span', { class: 'cap', style: { marginLeft: 'auto' }, text: '단계마다 따로 실행 · 비동기로 진행 상태 확인' }));
}

/** targetPicker lists the namespace's nodes as cards; onPick(node) runs on a click. */
export function targetPicker(nodes, byNode, selected, onPick) {
  if (!nodes.length) {
    return h('div', { class: 'empty' }, '배포할 GPU-VM이 없습니다. ', h('a', { href: '#/deploy-vm', text: 'GPU-VM 생성' }), '부터 진행하세요.');
  }
  return h('div', { class: 'grid3', role: 'group', 'aria-label': '대상 노드' }, ...nodes.map((n) => {
    const ep = byNode[n.key] || { inference: [], app: [] };
    const current = [ep.inference.map((e) => `${e.runtimeId} · ${e.modelId}`).join(', '), ep.app.map((e) => e.name).join(', ')].filter(Boolean).join(' / ');
    const on = selected && selected.key === n.key;
    return h('button', { type: 'button', class: 'opt' + (on ? ' opt-on' : ''), 'aria-pressed': String(!!on), onclick: () => onPick(n) },
      cspTag(n.csp, `${n.infraId} · ${n.region}`),
      h('span', { class: 'mono', style: { fontWeight: 600 }, text: n.id }),
      h('span', { class: 'cap', text: n.gpu }),
      h('span', { class: 'cap mono', text: current ? '현재: ' + current : '배포된 서비스 없음' }));
  }));
}

/** targetOf builds the AI-App deployment target for a node. */
export const targetOf = (ns, n) => ({ kind: 'node', nsId: ns, infraId: n.infraId, nodeId: n.id });
