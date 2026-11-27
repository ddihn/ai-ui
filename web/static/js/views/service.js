// Service operation: one node's deployments (logs, take down, redeploy), VM control, endpoints, remote command.
import { h, badge, api, section, errorBox, toast, mask, cspTag, money, confirmButton, fill } from '../dom.js';
import { infra, aiapp, enc } from '../api.js';
import { loadNodes, loadEndpoints, nodeStatusBadge, deploymentBadge } from '../data.js';
import { follow } from '../progress.js';

const ACTIVE = new Set(['running', 'pending', 'deploying', 'partial', 'failed', 'interrupted', 'removing', 'remove-failed']);

export async function render(root, ctx) {
  const [nodes, byNode, depResp] = await Promise.all([loadNodes(ctx.ns), loadEndpoints(ctx.ns), aiapp('GET', '/deployments', { query: { nsId: ctx.ns, limit: 1000 } })]);
  if (!nodes.length) {
    fill(root, h('section', { class: 'card empty' }, '이 네임스페이스에는 GPU-VM이 없습니다. ', h('a', { href: '#/deploy-vm', text: 'GPU-VM 생성' }), '에서 만들 수 있습니다.'));
    return null;
  }
  const deployments = depResp.data.deployments || [];
  const wanted = ctx.params.get('node');
  const node = nodes.find((n) => n.key === wanted) || nodes[0];
  const mine = deployments.filter((d) => (d.nodes || []).some((x) => x.target && x.target.infraId === node.infraId && x.target.nodeId === node.id) && ACTIVE.has(d.status));
  const ep = byNode[node.key] || { inference: [], app: [] };
  const stops = [];

  const tabs = h('div', { class: 'row', role: 'group', 'aria-label': 'GPU-VM 선택', style: { gap: '12px' } }, ...nodes.map((n) => {
    const [cls, label] = nodeStatusBadge(n.status);
    const e = byNode[n.key] || { inference: [], app: [] };
    return h('button', { type: 'button', class: 'tab' + (n.key === node.key ? ' tab-on' : ''), 'aria-pressed': String(n.key === node.key),
      onclick: () => ctx.go('service', { node: n.key }) },
    h('span', { class: 'row-between', style: { width: '100%' } }, cspTag(n.csp), badge(cls, label)),
    h('span', { class: 'mono', style: { fontSize: '15px', fontWeight: 600 }, text: n.id }),
    h('span', { class: 'cap', text: [n.infraId, e.inference.map((x) => x.modelId).join(', ') || '추론 없음', e.app.map((x) => x.name).join(', ') || '응용 없음'].join(' · ') }));
  }));

  const logBox = h('div', {}, h('p', { class: 'note', text: '배포의 「로그」를 누르면 단계별 로그가 나옵니다.' }));
  const opBox = h('div');

  async function showLogs(d) {
    fill(logBox, h('p', { class: 'note', text: '로그를 읽는 중…' }));
    try {
      const { data } = await aiapp('GET', `/deployments/${enc(d.id)}/logs`);
      const steps = ((data.nodes || [])[0] || {}).steps || [];
      fill(logBox, ...steps.map((s) => h('div', { class: 'cell' },
        h('div', { class: 'row-between' }, h('span', { class: 'mono-sm', text: `${s.playbook} · 작업 #${s.taskId ?? '—'}` }), badge(s.status === 'success' ? 'b-success' : 'b-pending', s.status || '—')),
        h('pre', { class: 'term', text: (s.output || []).slice(-30).join('\n') || '(로그 없음)' }))), steps.length ? null : h('p', { class: 'note', text: '기록된 단계가 없습니다(시험 모드 배포는 노드에서 실행되지 않습니다).' }));
    } catch (err) { fill(logBox, errorBox(err)); }
  }

  function track(id, label) {
    const box = h('div');
    fill(opBox, h('p', { class: 'cap', text: label }), box);
    stops.push(follow(box, id, () => setTimeout(() => render(root, ctx), 800)));
  }

  async function takeDown(d) {
    try {
      const { data } = await aiapp('DELETE', `/deployments/${enc(d.id)}`);
      toast('내리기를 요청했습니다');
      if (data.status === 'removing') track(d.id, '내리는 중');
      else render(root, ctx);
    } catch (err) { toast('내리지 못했습니다: ' + err.message, true); }
  }

  async function heal(d) {
    try {
      await aiapp('POST', '/engine/workflows/heal', { query: { ns: ctx.ns }, body: { deploymentId: d.id } });
      toast('다시 배포를 마쳤습니다');
      render(root, ctx);
    } catch (err) { toast('다시 배포하지 못했습니다: ' + err.message, true); }
  }

  const depRows = mine.map((d) => {
    const req = d.request || {};
    const isApp = d.type === 'app';
    const [cls, label] = deploymentBadge(d.status);
    const failed = ['failed', 'partial', 'interrupted'].includes(d.status);
    return h('div', { class: 'tbl tbl-dep', role: 'row' },
      h('div', {}, badge(isApp ? 'b-info' : 'b-pending', isApp ? '응용' : '추론')),
      h('div', { class: 'cell' }, h('b', { text: isApp ? `${(req.app || {}).name} v${(req.app || {}).version || ''}` : `${(req.inference || {}).runtimeId} · ${(req.inference || {}).modelId}` }),
        h('span', { class: 'cap mono', text: d.id })),
      h('div', { class: 'mono', text: (((d.nodes || [])[0] || {}).ports || []).join(', ') || '—' }),
      h('div', {}, badge(cls, label)),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-sm', text: '로그', onclick: () => showLogs(d) }),
        d.status === 'running' || d.status === 'remove-failed' ? confirmButton('내리기', '정말 내리기', '', () => takeDown(d)) : null,
        failed ? h('button', { type: 'button', class: 'btn btn-sm btn-go', text: '다시 배포', onclick: () => heal(d) }) : null));
  });

  // VM control goes through a deployment of the node (AI-App calls AI-Infra for it).
  const ctlDep = mine.find((d) => d.status === 'running') || mine[0];
  const control = async (action) => {
    try {
      await aiapp('POST', `/deployments/${enc(ctlDep.id)}/control`, { body: { action } });
      toast(`${action} 요청을 보냈습니다`);
      setTimeout(() => render(root, ctx), 1500);
    } catch (err) { toast('요청하지 못했습니다: ' + err.message, true); }
  };
  const ctlBtn = (action, label, cls) => h('button', { type: 'button', class: 'btn btn-sm ' + (cls || ''), text: label, disabled: !ctlDep, onclick: () => control(action) });
  const [vcls, vlabel] = nodeStatusBadge(node.status);

  const endpoints = [...ep.app.map((e) => [`AI 응용 · ${e.name}`, e.available ? ((e.urls || [])[0] || {}).url : '', e]),
    ...ep.inference.map((e) => [`추론 서비스 · ${e.runtimeId} (OpenAI 호환)`, e.available ? e.url : '', e])];
  const keyed = ep.inference.find((e) => e.apiKey);

  const cmdInput = h('input', { class: 'inp mono', value: 'nvidia-smi', 'aria-label': '원격 명령' });
  const cmdOut = h('pre', { class: 'term', text: ctx.mode === 'review' ? '검증 모드에서는 원격 명령을 실행하지 않습니다 (AIWEB_INFRA_CREATE_MODE=create에서 사용).' : '명령을 실행하면 결과가 여기에 나옵니다.' });
  const runCmd = async () => {
    cmdOut.textContent = '실행 중…';
    try {
      const { data } = await infra('POST', `/ns/${enc(ctx.ns)}/cmd/infra/${enc(node.infraId)}`, { query: { nodeId: node.id }, body: { command: [cmdInput.value] } });
      const r = (data.results || [])[0] || {};
      cmdOut.textContent = [...Object.values(r.stdout || {}), ...Object.values(r.stderr || {})].join('\n') || JSON.stringify(data, null, 2);
    } catch (err) { cmdOut.textContent = '실행하지 못했습니다: ' + err.message; }
  };

  fill(root,
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: '서비스 운영' }), h('p', { text: 'GPU-VM을 제어하고, 그 위의 추론 서비스 · AI 응용을 내리거나 다시 배포합니다.' }))),
    tabs,
    h('section', { class: 'card panel', style: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' } },
      h('div', { class: 'cell' },
        h('div', { class: 'row' }, h('h2', { class: 'h2 mono', text: node.id }), badge(vcls, vlabel)),
        h('div', { class: 'row cap', text: `${node.infraId} · ${node.csp} ${node.zone || node.region} · ${node.spec} · ${node.gpu} · 공인 IP ${node.ip || '—'} · ${money(node.cost)}/시간` })),
      h('div', { class: 'cell', style: { alignItems: 'flex-end' } },
        h('div', { class: 'row' }, ctlBtn('suspend', '정지'), ctlBtn('resume', '재개', 'btn-go'), ctlBtn('reboot', '재부팅'),
          ctlDep ? confirmButton('종료', '정말 종료 (VM 삭제)', 'btn-danger', () => control('terminate')) : h('button', { type: 'button', class: 'btn btn-sm btn-danger', disabled: true, text: '종료' })),
        ctlDep ? api('POST /aiapp/deployments/{id}/control') : h('span', { class: 'cap', text: '배포가 없는 VM은 대시보드의 「인프라 삭제」로 정리합니다.' }))),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        h('section', { class: 'card', style: { overflow: 'hidden' } },
          h('div', { class: 'row-between', style: { padding: '16px 20px' } }, h('h2', { class: 'h2', text: '배포된 서비스' }), api('GET /aiapp/deployments · DELETE /aiapp/deployments/{id}')),
          h('div', { class: 'scroll' }, h('div', { role: 'table', style: { minWidth: '720px' } },
            h('div', { class: 'tbl tbl-h tbl-dep', role: 'row' }, ...['유형', '구성', '포트', '상태', '작업'].map((t) => h('span', { text: t }))),
            ...depRows, depRows.length ? null : h('div', { class: 'empty' }, '이 GPU-VM에는 배포된 서비스가 없습니다. ', h('a', { href: '#/deploy-inference', text: '추론 서비스 배포' }), '에서 올릴 수 있습니다.'))),
          h('div', { class: 'row-between', style: { padding: '12px 20px', borderTop: '1px solid #EEF1F5' } },
            h('span', { class: 'cap', text: '실패 · 일부 실패한 배포는 같은 요청으로 다시 만들어 복구합니다 (POST /aiapp/engine/workflows/heal)' }),
            h('span', { class: 'cap', text: '내리기는 컨테이너만 내리고 모델 가중치와 연 포트는 남깁니다.' })), opBox),
        section('배포 로그', 'GET /aiapp/deployments/{id}/logs', logBox),
        section('원격 명령', 'AI-Infra · POST /ns/{nsId}/cmd/infra/{infraId}',
          h('div', { class: 'row' }, h('div', { style: { flex: '1 1 260px' } }, cmdInput),
            h('button', { type: 'button', class: 'btn', text: '실행', disabled: ctx.mode === 'review', onclick: runCmd })), cmdOut)),
      h('aside', { class: 'col-side' },
        section('접속 주소', 'GET /aiapp/endpoints',
          endpoints.length ? endpoints.map(([label, url, e]) => h('div', { class: 'ep' }, h('span', { class: 'cap', text: label }),
            h('div', { class: 'ep-v' }, h('span', { class: 'mono', style: { overflowWrap: 'anywhere' }, text: url || '—' }), badge(e.available ? 'b-running' : 'b-removed', e.available ? '사용 가능' : (e.nodeStatus || '사용 불가'))))) : h('p', { class: 'note', text: '떠 있는 서비스가 없습니다.' }),
          h('div', { class: 'ep' }, h('span', { class: 'cap', text: '추론 서비스 API 키' }),
            h('div', { class: 'ep-v' }, h('span', { class: 'mono', text: keyed ? mask(keyed.apiKey) : (ep.inference.length ? 'Ollama · 인증 없음' : '—') }),
              keyed ? h('button', { type: 'button', class: 'btn btn-sm', text: '복사', onclick: async (ev) => {
                try { await navigator.clipboard.writeText(keyed.apiKey); ev.target.textContent = '복사됨'; } catch { toast('복사하지 못했습니다', true); }
              } }) : null)),
          h('p', { class: 'cap', text: '노드가 실행 중일 때만 주소가 나옵니다. 정지 후 재개로 IP가 바뀌어도 다시 배포할 필요가 없습니다.' })),
        section('GPU 모니터링', 'AI-O11y · POST /aio11y/query',
          h('div', { class: 'msg m-soon' }, 'AI-O11y가 통합 환경에 연결되면 GPU 사용률 · 메모리 · 전력을 보여줍니다. ', badge('b-soon', '준비 중'))))));

  return () => stops.forEach((s) => s());
}
