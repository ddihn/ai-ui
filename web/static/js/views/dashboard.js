// Dashboard: GPU-VMs of the namespace, what serves on them, recent deployments and platform status.
import { h, icon, ICONS, badge, api, cspTag, cspName, money, shortTime, confirmButton, section, errorBox, toast, fill } from '../dom.js';
import { call, infra, aiapp, enc } from '../api.js';
import { loadNodes, loadEndpoints, nodeStatusBadge, deploymentBadge } from '../data.js';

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
      h('div', {}, h('h1', { text: 'AI-MCMP 운영 현황' }), h('p', { text: '멀티클라우드 GPU-VM과 그 위의 추론 서비스(Runtime · Model) · AI 응용 현황' })),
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
  const kpi = (label, src, value, unit, cap) => h('div', { class: 'card kpi' },
    h('span', { class: 'kpi-l' }, label, api(src)),
    h('span', { class: 'kpi-v' }, value, h('span', { class: 'kpi-u', text: unit })), h('span', { class: 'cap', text: cap }));
  return h('div', { class: 'kpis' },
    kpi('GPU-VM', 'AI-Infra', running.length, ` / ${nodes.length}대 실행 중`, `AWS ${by('AWS')} · Azure ${by('Azure')} · GCP ${by('GCP')}`),
    kpi('추론 서비스', 'AI-App', inf.length, ' 서빙 중', [...new Set(inf.map((e) => e.runtimeId))].join(' · ') || '없음'),
    kpi('AI 응용', 'AI-App', apps.length, ' 활성', apps.map((e) => e.name).join(' · ') || '없음'),
    kpi('시간당 비용', 'AI-Infra', money(running.reduce((a, n) => a + n.cost, 0)), ' / 시간', '실행 중인 GPU-VM 스펙 단가 합계 (USD)'));
}

function nodeCards(nodes, byNode) {
  if (!nodes.length) {
    return h('section', { class: 'card empty' }, '이 네임스페이스에는 GPU-VM이 없습니다. ', h('a', { href: '#/deploy-vm', text: 'GPU-VM 생성' }), '에서 만들 수 있습니다.');
  }
  return h('section', { class: 'cards', 'aria-label': 'GPU-VM별 AI 서비스 스택' }, ...nodes.map((n) => {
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
  }));
}

function nodeTable(root, ctx, nodes, byNode) {
  const infras = [...new Set(nodes.map((n) => n.infraId))];
  const header = h('div', { class: 'tbl tbl-h tbl-node', role: 'row' },
    ...['GPU-VM', '스펙 / GPU', '상태', '추론 서비스 · AI 응용', '공인 IP', '$/시간', ''].map((t) => h('span', { role: 'columnheader', text: t })));
  const groups = infras.map((inf) => {
    const mine = nodes.filter((n) => n.infraId === inf);
    const del = ctx.mode === 'review'
      ? h('button', { type: 'button', class: 'btn btn-sm btn-danger', disabled: true, title: '검증 모드에서는 삭제할 수 없습니다', text: '인프라 삭제' })
      : confirmButton('인프라 삭제', '정말 삭제 (VM · 서비스 모두)', 'btn-danger', async () => {
        try {
          await infra('DELETE', `/ns/${enc(ctx.ns)}/infra/${enc(inf)}`);
          toast(`인프라 ${inf}를 삭제했습니다`);
          render(root, ctx);
        } catch (err) { toast('삭제하지 못했습니다: ' + err.message, true); }
      });
    return [
      h('div', { class: 'tbl tbl-group', role: 'row' },
        h('span', { class: 'cap' }, '인프라 ', h('b', { class: 'mono', text: inf }), ` · 노드 ${mine.length}`),
        h('span', { class: 'row' }, api('DELETE /ns/{nsId}/infra/{infraId}'), del)),
      ...mine.map((n) => {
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
          h('div', {}, h('a', { class: 'btn btn-sm', href: '#/service?node=' + encodeURIComponent(n.key), text: '상세' })));
      }),
    ];
  });
  return h('section', { class: 'card', style: { overflow: 'hidden' } },
    h('div', { class: 'row-between', style: { padding: '16px 20px' } },
      h('div', { class: 'row' }, h('h2', { class: 'h2', text: 'GPU-VM 목록' }),
        h('span', { class: 'cap', text: `네임스페이스 ${ctx.ns} · 인프라 ${infras.length}개 · 노드 ${nodes.length}대` })),
      api('GET /ns/{nsId}/infra')),
    h('div', { class: 'scroll' }, h('div', { role: 'table', 'aria-label': 'GPU-VM 목록', style: { minWidth: '1000px' } }, header, ...groups.flat(),
      nodes.length ? null : h('div', { class: 'empty', text: 'GPU-VM이 없습니다.' }))));
}

function recentDeployments(deps) {
  if (deps.status === 'rejected') return section('최근 배포 이력', 'GET /aiapp/deployments', errorBox(deps.reason));
  const list = deps.value.data.deployments || [];
  return section('최근 배포 이력', 'GET /aiapp/deployments',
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
  return section('플랫폼 연결 상태', 'GET /aiweb/api/status · /aiapp/status',
    rows.map(([n, d, [cls, label]]) => h('div', { class: 'conn' }, h('span', { text: n }), h('span', { class: 'cap mono trunc', text: d }), badge(cls, label))),
    status.status === 'rejected' ? errorBox(status.reason) : null);
}
