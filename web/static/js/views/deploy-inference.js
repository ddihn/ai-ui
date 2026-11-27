// Inference service deployment: target node → runtime → model (with artifact) → POST /deployments.
import { h, badge, section, errorBox, toast, fill, add, openDialog, moreButton, doneMessage, goButton } from '../dom.js';
import { aiapp, enc } from '../api.js';
import { loadNodes, loadEndpoints, fitOf } from '../data.js';
import { stepBar, targetPicker, targetOf, targetBlocker, actionBar } from '../target.js';
import { showRuntime, showModel } from '../details.js';
import { follow } from '../progress.js';
import { createPager } from '../pager.js';

const TASKS = [['', '전체'], ['chat', 'chat'], ['vision-chat', 'vision-chat'], ['embedding', 'embedding']];
export async function render(root, ctx) {
  const [nodes, byNode, rtResp] = await Promise.all([loadNodes(ctx.ns), loadEndpoints(ctx.ns), aiapp('GET', '/runtimes')]);
  const runtimes = rtResp.data.runtimes || [];
  const st = { node: nodes[0] || null, runtime: runtimes[0] ? runtimes[0].id : '', task: '', model: null, artifact: null, models: [], q: '' };
  let stopFollow = null;
  let modelToken = 0; // a model list answer for an earlier runtime or task is dropped

  const targetBox = h('div');
  const runtimeBox = h('div', { class: 'grid3' });
  const taskBox = h('div', { class: 'row' });
  const modelBox = h('div', { class: 'cell', style: { gap: '8px' } });
  const summaryBox = h('dl', { style: { margin: 0 } });
  const fitBox = h('div');
  const deployBtn = h('button', { type: 'button', class: 'btn btn-primary', text: '추론 서비스 배포' });
  const composeBtn = h('button', { type: 'button', class: 'btn', text: '실행 설정 미리 보기', title: '모델을 고르면 볼 수 있습니다' });
  const bar = actionBar('배포 실행', composeBtn, deployBtn);
  const progressBox = h('div', {}, h('p', { class: 'note', text: '배포 전' }));

  const targetPager = createPager({ sizes: [6, 9, 12], unit: '대', label: 'GPU-VM', onChange: () => drawTargets() });
  const drawTargets = () => fill(targetBox, targetPicker(nodes, byNode, st.node, (n) => { st.node = n; drawTargets(); drawModels(); drawSummary(); }, targetPager),
    replaceNote());
  const replaceNote = () => {
    const ep = st.node && byNode[st.node.key];
    const same = ep && ep.inference.find((e) => e.runtimeId === st.runtime);
    return same ? h('div', { class: 'msg m-warn', text: `이 노드에는 이미 ${same.runtimeId} 추론 서비스(${same.modelId})가 있습니다. 배포하면 같은 Runtime 자리의 기존 배포를 바꿉니다. 받아 둔 가중치는 노드 볼륨에 남습니다.` }) : null;
  };
  const drawRuntimes = () => fill(runtimeBox, ...runtimes.map((r) => h('button', {
    type: 'button', class: 'opt' + (r.id === st.runtime ? ' opt-on' : ''), 'aria-pressed': String(r.id === st.runtime),
    onclick: () => { st.runtime = r.id; drawRuntimes(); drawTargets(); loadModels(); },
  }, h('span', { class: 'row' }, h('b', { text: r.id }), h('span', { class: 'cap mono', text: ':' + r.port })),
    h('span', { class: 'cap mono', text: r.image }), h('span', { class: 'cap', text: '형식 ' + (r.formats || []).join(', ') + (r.id === 'vllm' ? ' · API 키 자동 발급' : '') }))));
  const drawTasks = () => fill(taskBox, ...TASKS.map(([v, l]) => h('button', {
    type: 'button', class: 'chip' + (v === st.task ? ' chip-on' : ''), 'aria-pressed': String(v === st.task), text: l,
    onclick: () => { st.task = v; drawTasks(); loadModels(); },
  })));

  async function loadModels() {
    const token = ++modelToken;
    fill(modelBox, h('p', { class: 'note', text: '모델 목록을 불러오는 중…' }));
    try {
      const { data } = await aiapp('GET', '/models', { query: { deployable: 'true', runtimeId: st.runtime, task: st.task, limit: 1000 } });
      if (token !== modelToken) return;
      st.models = (data.models || []).map((m) => ({ m, a: (m.artifacts || []).find((a) => (a.runtimes || []).some((r) => r.runtimeId === st.runtime)) })).filter((x) => x.a);
      modelPager.reset();
      if (!st.models.some((x) => st.model && x.m.id === st.model.id)) { st.model = null; st.artifact = null; }
      drawModels();
    } catch (err) { if (token === modelToken) fill(modelBox, errorBox(err)); }
    if (token === modelToken) drawSummary();
  }

  // The model list is paged on the client, so search covers every deployable model, not just one page.
  const searchInput = h('input', { type: 'search', class: 'inp', placeholder: '모델 이름 · 제공자 · 작업으로 찾기', 'aria-label': '모델 검색',
    oninput: (e) => { st.q = e.target.value.trim().toLowerCase(); modelPager.reset(); drawModelRows(); } });
  const infoLine = h('div', { class: 'info' });
  const modelList = h('div', { class: 'model-list', role: 'radiogroup', 'aria-label': '모델' });
  const modelPager = createPager({ label: '모델', onChange: () => drawModelRows() });

  function drawModels() {
    fill(modelBox, infoLine, searchInput, modelList, modelPager.el);
    drawModelRows();
  }

  function drawModelRows() {
    const vram = st.node ? st.node.vram : 0;
    const q = st.q || '';
    const visible = st.models.filter(({ m }) => !q || [m.name, m.id, m.publisher, ...(m.tasks || [])].join(' ').toLowerCase().includes(q));
    const shown = modelPager.slice(visible);
    infoLine.textContent = `대상 노드 GPU ${st.node ? st.node.gpu : '—'} · Runtime ${st.runtime} · 배포 가능한 모델 ${st.models.length}개` + (q ? ` 중 ${visible.length}개 검색됨` : '');
    fill(modelList,
      h('div', { class: 'mrow-h', 'aria-hidden': 'true' }, ...['', '모델 · 제공', '작업', '파라미터', '아티팩트', '크기', '적합도'].map((t) => h('span', { text: t }))),
      ...shown.map(({ m, a }) => {
        const [fcls, flabel] = fitOf(a.sizeGiB, vram);
        const on = st.model && st.model.id === m.id;
        return h('button', {
          type: 'button', role: 'radio', class: 'mrow' + (on ? ' mrow-on' : ''), 'aria-checked': String(!!on), disabled: fcls === 'b-no',
          onclick: () => { st.model = m; st.artifact = a; drawModelRows(); drawSummary(); },
        }, h('span', { class: 'radio', 'aria-hidden': 'true' }),
          h('span', { class: 'cell' }, h('b', { text: m.name || m.id }), h('span', { class: 'cap', text: [m.publisher, m.license, m.contextLength ? `컨텍스트 ${m.contextLength}` : ''].filter(Boolean).join(' · ') })),
          h('span', { text: (m.tasks || []).join(', ') }), h('span', { class: 'mono-sm', text: m.parameters || '—' }),
          h('span', { class: 'mono-sm', text: a.id }), h('span', { class: 'mono-sm', text: a.sizeGiB ? a.sizeGiB + ' GiB' : '모름' }),
          h('span', {}, badge(fcls, flabel)));
      }),
      visible.length ? null : h('p', { class: 'note', text: st.models.length ? '검색어에 맞는 모델이 없습니다.' : '조건에 맞는 배포 가능 모델이 없습니다.' }));
  }

  // Shows the docker-compose file AI-App would place on the node for the chosen model and runtime.
  async function showCompose() {
    if (!st.model) return;
    const body = h('div', {}, h('p', { class: 'note', text: '실행 설정을 읽는 중…' }));
    openDialog(`실행 설정 미리 보기 · ${st.model.name || st.model.id}`,
      h('p', { class: 'cap', text: `노드에서 이 설정으로 실행됩니다 (Runtime ${st.runtime} · 아티팩트 ${st.artifact.id}).` }), body);
    try {
      const { data } = await aiapp('GET', `/models/${enc(st.model.id)}/artifacts/${enc(st.artifact.id)}/compose`);
      fill(body, h('pre', { class: 'term', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }));
    } catch (err) { fill(body, errorBox(err)); }
  }

  function drawSummary() {
    const kv = (k, v) => h('div', { class: 'kv' }, h('dt', { text: k }), h('dd', { text: v || '—' }));
    fill(summaryBox,
      kv('대상', st.node ? `${ctx.ns} / ${st.node.infraId} / ${st.node.id}` : ''), kv('GPU', st.node && st.node.gpu),
      kv('Runtime', (runtimes.find((r) => r.id === st.runtime) || {}).image), kv('Model', st.model ? `${st.model.name || st.model.id} · ${st.artifact.id}` : ''),
      h('div', { class: 'row', style: { paddingTop: '8px' } },
        st.runtime ? moreButton('Runtime 상세', () => showRuntime(st.runtime)) : null,
        st.model ? moreButton('모델 상세', () => showModel(st.model.id)) : null));
    const blocker = targetBlocker(st.node);
    const [fcls, flabel] = st.artifact && st.node ? fitOf(st.artifact.sizeGiB, st.node.vram) : ['b-unknown', ''];
    fill(fitBox, blocker && st.node ? h('div', { class: 'msg m-warn', text: blocker }) : null, st.model ? h('div', { class: 'msg ' + (fcls === 'b-ok' ? 'm-ok' : 'm-warn'),
      text: fcls === 'b-ok' ? 'GPU 메모리에 여유가 있습니다.' : fcls === 'b-tight' ? 'GPU 메모리가 빠듯합니다.' : `GPU 메모리 적합도: ${flabel || '모름'}` }) : null);
    deployBtn.disabled = !!blocker || !st.model || !!stopFollow;
    composeBtn.disabled = !st.model;
    bar.setText(st.model ? (st.model.name || st.model.id) : '모델을 고르세요',
      [st.node ? st.node.id : '대상 GPU-VM 없음', st.runtime, st.artifact ? st.artifact.id : ''].filter(Boolean).join(' · '));
  }

  deployBtn.addEventListener('click', async () => {
    deployBtn.disabled = true;
    try {
      const { data } = await aiapp('POST', '/deployments', { body: {
        type: 'inference', targets: [targetOf(ctx.ns, st.node)],
        inference: { modelId: st.model.id, artifactId: st.artifact.id, runtimeId: st.runtime },
      } });
      toast('배포 요청을 접수했습니다');
      stopFollow = follow(progressBox, data.id, (p) => {
        stopFollow = null;
        const node = (p.nodes || [])[0] || {};
        add(progressBox, p.running
          ? doneMessage([h('b', { text: '추론 서비스 실행 중' }), h('span', { class: 'mono', style: { overflowWrap: 'anywhere' }, text: node.serviceUrl || '' })], goButton('AI 응용 배포', '#/deploy-app', true))
          : null);
        drawSummary();
      });
    } catch (err) {
      toast('배포를 요청하지 못했습니다: ' + err.message, true);
      deployBtn.disabled = false;
    }
  });

  composeBtn.addEventListener('click', showCompose);

  fill(root,
    stepBar('deploy-inference', ctx.ns),
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: '추론 서비스 배포' }))),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        section('대상 GPU-VM', targetBox),
        section('Runtime', runtimeBox),
        section('Model', h('div', { class: 'row-between' }, taskBox,
          h('button', { type: 'button', class: 'btn btn-sm', disabled: true, title: 'AI-App 추천 API 준비 중 (현재 501)' }, '요구사항으로 추천 ', badge('b-soon', '준비 중'))),
          modelBox)),
      h('aside', { class: 'col-side' },
        section('배포 요약', summaryBox, fitBox),
        section('배포 진행', progressBox))),
    bar.el);

  drawTargets(); drawRuntimes(); drawTasks(); drawSummary(); loadModels();
  return () => stopFollow && stopFollow();
}
