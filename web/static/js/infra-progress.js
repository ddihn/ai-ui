// Follows a GPU-VM creation: the AI-Infra request status plus each node's status while the CSP builds it.
// AI-Infra creates the infra and its nodes in "Creating" first, then moves each node to Running or Failed.
import { h, badge, fill } from './dom.js';
import { infra, enc } from './api.js';
import { nodeStatusBadge } from './data.js';

const POLL_MS = 4000;
const STORE_KEY = 'aiweb.creating';

/** saved returns the creation still being followed in this browser tab, if any. */
export function saved(ns) {
  try {
    const c = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    return c && c.ns === ns ? c : null;
  } catch { return null; }
}

function remember(c) {
  try { if (c) sessionStorage.setItem(STORE_KEY, JSON.stringify(c)); else sessionStorage.removeItem(STORE_KEY); } catch { /* storage may be blocked */ }
}

/**
 * watchCreation keeps box drawn until the creation settles. creation: {ns, name, reqId, startedAt}.
 * Returns a stop function; stopping only stops drawing, the creation goes on in AI-Infra.
 */
export function watchCreation(box, creation, onSettled) {
  remember(creation);
  let timer = null;
  let stopped = false;

  const tick = async () => {
    const [req, st] = await Promise.allSettled([
      infra('GET', `/request/${enc(creation.reqId)}`),
      infra('GET', `/ns/${enc(creation.ns)}/infra/${enc(creation.name)}`, { query: { option: 'status' } }),
    ]);
    if (stopped) return;
    const reqStatus = req.status === 'fulfilled' ? req.value.data.status : '';
    const infraStatus = st.status === 'fulfilled' ? st.value.data.status : null;
    draw(box, creation, reqStatus, infraStatus);

    const nodes = (infraStatus && infraStatus.node) || [];
    const requestEnded = reqStatus === 'Success' || reqStatus === 'Error';
    const nodesSettled = nodes.length > 0 && nodes.every((n) => !/^(creating|registering|reconciling|)$/i.test(n.status || ''));
    if (requestEnded && (nodesSettled || !infraStatus)) {
      remember(null);
      onSettled && onSettled({ reqStatus, infraStatus });
      return;
    }
    timer = setTimeout(tick, POLL_MS);
  };
  tick();
  return () => { stopped = true; clearTimeout(timer); };
}

function draw(box, c, reqStatus, s) {
  const elapsed = Math.round((Date.now() - c.startedAt) / 1000);
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');
  const cnt = (s && s.statusCount) || {};
  const total = cnt.countTotal || ((s && s.node) || []).length;
  const running = cnt.countRunning || 0;
  const failed = cnt.countFailed || 0;
  const reqBadge = reqStatus === 'Success' ? ['b-running', '요청 완료'] : reqStatus === 'Error' ? ['b-failed', '요청 실패'] : ['b-deploying', '처리 중'];

  const bar = h('div', { class: 'bar' }, h('div', { class: 'bar-f', style: { width: total ? Math.round((running / total) * 100) + '%' : '0%' } }));
  fill(box,
    h('div', { class: 'row-between' }, h('span', { class: 'cap', text: `인프라 ${c.name} · 경과 ${mm}:${ss}` }), badge(...reqBadge)),
    h('div', { class: 'row-between' }, h('span', { text: s ? `Running ${running}/${total}` + (failed ? ` · Failed ${failed}` : '') : 'CSP에 생성 요청 중…' }),
      h('span', { class: 'cap mono', text: s ? s.status : '' })),
    bar,
    ...((s && s.node) || []).map((n) => {
      const [cls, label] = nodeStatusBadge(n.status);
      return h('div', { class: 'stg' }, h('span'),
        h('div', { class: 'cell' }, h('span', { class: 'mono', text: n.id }),
          h('span', { class: 'cap', text: [n.publicIp, n.location && n.location.display].filter(Boolean).join(' · ') || ' ' }),
          /fail/i.test(n.status || '') && n.systemMessage ? h('span', { class: 'err', text: n.systemMessage }) : null),
        badge(cls, label));
    }),
    h('p', { class: 'cap', text: '이 화면을 떠나도 생성은 AI-Infra에서 계속됩니다. 다시 열면 이어서 보여줍니다.' }));
}
