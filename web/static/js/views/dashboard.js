// Dashboard: GPU-VMs of the namespace, what serves on them, recent deployments and platform status.
import { h, icon, ICONS, badge, cspTag, cspName, money, shortTime, confirmButton, section, errorBox, toast, fill, emptyState, goButton } from '../dom.js';
import { call, infra, aiapp, enc } from '../api.js';
import { loadNodes, loadEndpoints, nodeStatusBadge, deploymentBadge } from '../data.js';
import { showNode } from '../details.js';
import { createPager } from '../pager.js';

export async function render(root, ctx) {
  fill(root, h('p', { class: 'note', text: '불러오는 중…' }));
  const [nodes, eps, deps, status, appStatus] = await Promise.allSettled([
    loadNodes(ctx.ns), loadEndpoints(ctx.ns),
    aiapp('GET', '/deployments', { query: { nsId: ctx.ns, limit: 8 } }),
    call('GET', '/status'), aiapp('GET', '/status'),
  ]);
  const nodeList = nodes.status === 'fulfilled' ? nodes.value : [];
  const byNode = eps.status === 'fulfilled' ? eps.value : {};

  fill(root,
    h('div', { class: 'head' },
      h('div', {}, h('h1', { text: '대시보드' })),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: () => render(root, ctx) }, icon(ICONS.refresh, 16), '새로고침'),
        h('a', { class: 'btn btn-primary', href: '#/deploy-vm' }, icon(ICONS.plus, 16), '새 AI 서비스 배포'))),
    kpis(nodeList, byNode),
    nodes.status === 'rejected' ? errorBox(nodes.reason) : nodeCards(nodeList, byNode),
    nodeTable(root, ctx, nodeList, byNode),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' }, recentDeployments(deps)),
      h('div', { class: 'col-side' }, platformStatus(status, appStatus))));
}

function kpis(nodes, byNode) {
  const running = nodes.filter((n) => n.status.toLowerCase().startsWith('running'));
  const by = (c) => nodes.filter((n) => cspName(n.csp) === c).length;
  const all = Object.values(byNode);
  const inf = all.flatMap((v) => v.inference).filter((e) => e.available);
  const apps = all.flatMap((v) => v.app).filter((e) => e.available);
  const kpi = (label, value, unit, cap) => h('div', { class: 'card kpi' },
    h('span', { class: 'kpi-l', text: label }),
    h('span', { class: 'kpi-v' }, value, h('span', { class: 'kpi-u', text: unit })), h('span', { class: 'cap', text: cap }));
  return h('div', { class: 'kpis' },
    kpi('GPU-VM', running.length, ` / ${nodes.length}대 실행 중`, `AWS ${by('AWS')} · Azure ${by('Azure')} · GCP ${by('GCP')}`),
    kpi('추론 서비스', inf.length, ' 서빙 중', [...new Set(inf.map((e) => e.runtimeId))].join(' · ') || '없음'),
    kpi('AI 응용', apps.length, ' 활성', apps.map((e) => e.name).join(' · ') || '없음'),
    kpi('시간당 비용', money(running.reduce((a, n) => a + n.cost, 0)), ' / 시간', 'USD'));
}

function nodeCards(nodes, byNode) {
  if (!nodes.length) {
    return h('section', { class: 'card' }, emptyState('GPU-VM이 없습니다.', goButton('GPU-VM 생성', '#/deploy-vm', true)));
  }
  const grid = h('section', { class: 'cards', 'aria-label': 'GPU-VM별 AI 서비스 스택' });
  const pager = createPager({ sizes: [3, 6, 9], unit: '대', label: 'GPU-VM', onChange: () => draw() });
  const card = (n) => {
    const ep = byNode[n.key] || { inference: [], app: [] };
    const inf = ep.inference[0];
    const app = ep.app[0];
    const [cls, label] = nodeStatusBadge(n.status);
    const step = (l, v) => h('div', { class: 'pipe-row' + (v ? '' : ' pr-wait') },
      h('span', { class: 'pipe-ic', 'aria-hidden': 'true' }, icon(ICONS.check, 12)), h('span', { class: 'pipe-l', text: l }), h('span', { class: 'pipe-v mono', text: v || '미배포' }));
    const appUrl = app && app.urls && app.urls[0] ? app.urls[0].url : '';
    return h('div', { class: 'card node-card' },
      h('div', { class: 'row-between' },
        h('div', { class: 'cell' }, cspTag(n.csp, n.region), h('span', { class: 'mono', style: { fontSize: '16px', fontWeight: 600 }, text: n.id }),
          h('span', { class: 'cap', text: `${n.infraId} · ${n.spec} · ${n.gpu}` })),
        badge(cls, label)),
      h('div', { class: 'pipe' },
        step('GPU-VM', `${n.spec} · ${n.gpu}`),
        step('Runtime', inf ? inf.runtimeId : ''),
        step('Model', inf ? `${inf.modelId} (${inf.artifactId})` : ''),
        step('AI 응용', app ? `${app.name} v${app.version}` : '')),
      h('div', { class: 'row-between', style: { borderTop: '1px solid #EEF1F5', paddingTop: '12px', marginTop: 'auto' } },
        h('div', { class: 'cell' }, h('span', { class: 'cap', text: `AI 응용 주소 · ${money(n.cost)}/시간` }),
          h('span', { class: 'mono-sm trunc', text: appUrl || (app ? '노드가 실행 중일 때 표시' : '배포된 응용 없음') })),
        h('a', { class: 'btn btn-sm', href: '#/service?node=' + encodeURIComponent(n.key), text: '운영' })));
  };
  const draw = () => fill(grid, ...pager.slice(nodes).map(card));
  draw();
  return h('div', { class: 'cell', style: { gap: '10px' } }, grid, pager.el);
}

function nodeTable(root, ctx, nodes, byNode) {
  const infras = [...new Set(nodes.map((n) => n.infraId))];
  const header = h('div', { class: 'tbl tbl-h tbl-node', role: 'row' },
    ...['GPU-VM', '스펙 / GPU', '상태', '추론 서비스 · AI 응용', '공인 IP', '$/시간', ''].map((t) => h('span', { role: 'columnheader', text: t })));
  // An infra with services on it is deleted only after they are taken down, so AI-App keeps no records of vanished nodes.
  const servicesOn = (inf) => nodes.filter((n) => n.infraId === inf).reduce((c, n) => {
    const ep = byNode[n.key];
    return c + (ep ? ep.inference.length + ep.app.length : 0);
  }, 0);
  const disabledDel = (title) => h('button', { type: 'button', class: 'btn btn-sm btn-danger', disabled: true, title, text: '인프라 삭제' });
  const delButton = (inf) => (ctx.mode === 'review' ? disabledDel('검증 모드에서는 삭제할 수 없습니다')
    : servicesOn(inf) ? h('span', { class: 'row' }, h('span', { class: 'cap', text: `서비스 ${servicesOn(inf)}개를 먼저 내리세요` }), disabledDel('서비스 운영에서 추론 서비스 · AI 응용을 먼저 내리세요'))
      : confirmButton('인프라 삭제', '정말 삭제 (VM · 서비스 모두)', 'btn-danger', async () => {
        try {
          await infra('DELETE', `/ns/${enc(ctx.ns)}/infra/${enc(inf)}`);
          toast(`인프라 ${inf}를 삭제했습니다`);
          render(root, ctx);
        } catch (err) { toast('삭제하지 못했습니다: ' + err.message, true); }
      }));
  const row = (n) => {
    const ep = byNode[n.key] || { inference: [], app: [] };
    const [cls, label] = nodeStatusBadge(n.status);
    return h('div', { class: 'tbl tbl-node', role: 'row' },
      h('div', { class: 'cell' }, h('span', { class: 'mono', text: n.id }), h('span', { class: 'row' }, cspTag(n.csp), h('span', { class: 'cap', text: n.zone || n.region }))),
      h('div', { class: 'cell' }, h('span', { class: 'mono', text: n.spec }), h('span', { class: 'cap', text: [n.gpu, n.cpu].filter(Boolean).join(' · ') })),
      h('div', {}, badge(cls, label)),
      h('div', { class: 'cell' },
        h('span', { text: ep.inference.map((e) => `${e.runtimeId} · ${e.modelId}`).join(', ') || '추론 서비스 없음' }),
        h('span', { class: 'cap', text: ep.app.map((e) => `${e.name} v${e.version}`).join(', ') || '응용 없음' })),
      h('div', { class: 'mono', text: n.ip || '—' }),
      h('div', { class: 'mono', text: money(n.cost) }),
      h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
        h('button', { type: 'button', class: 'btn btn-sm', text: '정보', onclick: () => showNode(ctx.ns, n.infraId, n.id) }),
        h('a', { class: 'btn btn-sm', href: '#/service?node=' + encodeURIComponent(n.key), text: '운영' })));
  };
  // Rows of the current page, with an infra header wherever the infra changes.
  const rows = h('div');
  const pager = createPager({ unit: '대', label: 'GPU-VM', onChange: () => draw() });
  const draw = () => {
    const out = [];
    let last = '';
    for (const n of pager.slice(nodes)) {
      if (n.infraId !== last) {
        last = n.infraId;
        out.push(h('div', { class: 'tbl tbl-group', role: 'row' },
          h('span', { class: 'cap' }, '인프라 ', h('b', { class: 'mono', text: n.infraId }), ` · 노드 ${nodes.filter((x) => x.infraId === n.infraId).length}`),
          h('span', { class: 'row' }, delButton(n.infraId))));
      }
      out.push(row(n));
    }
    fill(rows, ...out);
  };
  draw();
  return h('section', { class: 'card', style: { overflow: 'hidden' } },
    h('div', { class: 'row-between', style: { padding: '16px 20px' } },
      h('div', { class: 'row' }, h('h2', { class: 'h2', text: 'GPU-VM 목록' }),
        h('span', { class: 'cap', text: `네임스페이스 ${ctx.ns} · 인프라 ${infras.length}개 · 노드 ${nodes.length}대` }))),
    h('div', { class: 'scroll' }, h('div', { role: 'table', 'aria-label': 'GPU-VM 목록', style: { minWidth: '1000px' } }, header, rows,
      nodes.length ? null : h('div', { class: 'empty', text: 'GPU-VM이 없습니다.' }))),
    h('div', { style: { padding: '0 20px 14px' } }, pager.el));
}

function recentDeployments(deps) {
  if (deps.status === 'rejected') return section('최근 배포 이력', errorBox(deps.reason));
  const list = deps.value.data.deployments || [];
  return section('최근 배포 이력',
    list.length ? list.map((d) => {
      const t = ((d.nodes || [])[0] || {}).target || {};
      const req = d.request || {};
      const what = d.type === 'app' ? `${(req.app || {}).name || ''} v${(req.app || {}).version || ''}` : `${(req.inference || {}).runtimeId || ''} · ${(req.inference || {}).modelId || ''}`;
      const [cls, label] = deploymentBadge(d.status);
      return h('div', { class: 'ev' }, h('span', { class: 'mono cap', text: shortTime(d.createdAt) }),
        badge(d.type === 'app' ? 'b-info' : 'b-pending', d.type === 'app' ? '응용' : '추론'),
        h('span', { class: 'trunc' }, h('b', { class: 'mono', text: t.nodeId || '' }), ' · ' + what), badge(cls, label));
    }) : h('p', { class: 'note', text: '배포 기록이 없습니다.' }));
}

function platformStatus(status, appStatus) {
  const rows = [];
  if (status.status === 'fulfilled') {
    for (const d of status.value.data.dependencies) rows.push([d.name, `${d.url} · ${d.latencyMs}ms`, d.message === 'Ready' ? ['b-running', '준비됨'] : ['b-failed', d.message]]);
  }
  if (appStatus.status === 'fulfilled') {
    const s = appStatus.value.data;
    if (s.semaphore) rows.push(['배포 실행기', `Semaphore ${s.semaphore.version || ''}`, s.semaphore.reachable ? ['b-running', '연결됨'] : ['b-failed', '연결 안 됨']]);
    if (s.stage) rows.push(['작업 폴더', s.stage.path || '', s.stage.writable ? ['b-running', '쓰기 가능'] : ['b-failed', '쓰기 불가']]);
    rows.push(['AI-App 배포 모드', `dryRun: ${!!s.dryRun}`, s.dryRun ? ['b-tight', '시험 모드'] : ['b-info', '실배포']]);
  }
  return section('플랫폼 연결 상태',
    rows.map(([n, d, [cls, label]]) => h('div', { class: 'conn' }, h('span', { text: n }), h('span', { class: 'cap mono trunc', text: d }), badge(cls, label))),
    status.status === 'rejected' ? errorBox(status.reason) : null);
}
