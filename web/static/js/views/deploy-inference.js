// Inference service deployment: target node → runtime → model (with artifact) → POST /deployments.
import { h, badge, api, section, errorBox, toast, fill, add } from '../dom.js';
import { aiapp, enc } from '../api.js';
import { loadNodes, loadEndpoints, fitOf } from '../data.js';
import { stepBar, targetPicker, targetOf } from '../target.js';
import { follow } from '../progress.js';

const TASKS = [['', '전체'], ['chat', 'chat'], ['vision-chat', 'vision-chat'], ['embedding', 'embedding']];

export async function render(root, ctx) {
  const [nodes, byNode, rtResp] = await Promise.all([loadNodes(ctx.ns), loadEndpoints(ctx.ns), aiapp('GET', '/runtimes')]);
  const runtimes = rtResp.data.runtimes || [];
  const st = { node: nodes[0] || null, runtime: runtimes[0] ? runtimes[0].id : '', task: '', model: null, artifact: null, models: [] };
  let stopFollow = null;

  const targetBox = h('div');
  const runtimeBox = h('div', { class: 'grid3' });
  const taskBox = h('div', { class: 'row' });
  const modelBox = h('div', { class: 'cell', style: { gap: '8px' } });
  const composeBox = h('div');
  const summaryBox = h('dl', { style: { margin: 0 } });
  const fitBox = h('div');
  const deployBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', text: '추론 서비스 배포' });
  const progressBox = h('div', {}, h('p', { class: 'note', text: '배포 전' }));

  const drawTargets = () => fill(targetBox, targetPicker(nodes, byNode, st.node, (n) => { st.node = n; drawTargets(); drawModels(); drawSummary(); }),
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
    fill(modelBox, h('p', { class: 'note', text: '모델 목록을 불러오는 중…' }));
    try {
      const { data } = await aiapp('GET', '/models', { query: { deployable: 'true', runtimeId: st.runtime, task: st.task, limit: 100 } });
      st.models = (data.models || []).map((m) => ({ m, a: (m.artifacts || []).find((a) => (a.runtimes || []).some((r) => r.runtimeId === st.runtime)) })).filter((x) => x.a);
      st.total = data.total;
      if (!st.models.some((x) => st.model && x.m.id === st.model.id)) { st.model = null; st.artifact = null; }
      drawModels();
    } catch (err) { fill(modelBox, errorBox(err)); }
    drawSummary();
  }

  function drawModels() {
    const vram = st.node ? st.node.vram : 0;
    fill(modelBox,
      h('div', { class: 'info' }, `대상 노드 GPU ${st.node ? st.node.gpu : '—'} · Runtime ${st.runtime} 에서 쓸 수 있는 모델 ${st.models.length}개 (전체 ${st.total ?? '—'}개 중)`),
      h('div', { class: 'scroll' }, h('div', { role: 'radiogroup', 'aria-label': '모델', class: 'cell', style: { minWidth: '700px', gap: '8px' } },
        h('div', { class: 'mrow-h', 'aria-hidden': 'true' }, ...['', '모델 · 제공', '작업', '파라미터', '아티팩트', '크기', '적합도'].map((t) => h('span', { text: t }))),
        ...st.models.map(({ m, a }) => {
          const [fcls, flabel] = fitOf(a.sizeGiB, vram);
          const on = st.model && st.model.id === m.id;
          return h('button', {
            type: 'button', role: 'radio', class: 'mrow' + (on ? ' mrow-on' : ''), 'aria-checked': String(!!on), disabled: fcls === 'b-no',
            onclick: () => { st.model = m; st.artifact = a; drawModels(); drawSummary(); fill(composeBox, ); },
          }, h('span', { class: 'radio', 'aria-hidden': 'true' }),
            h('span', { class: 'cell' }, h('b', { text: m.name || m.id }), h('span', { class: 'cap', text: [m.publisher, m.license, m.contextLength ? `컨텍스트 ${m.contextLength}` : ''].filter(Boolean).join(' · ') })),
            h('span', { text: (m.tasks || []).join(', ') }), h('span', { class: 'mono-sm', text: m.parameters || '—' }),
            h('span', { class: 'mono-sm', text: a.id }), h('span', { class: 'mono-sm', text: a.sizeGiB ? a.sizeGiB + ' GiB' : '모름' }),
            h('span', {}, badge(fcls, flabel)));
        }))),
      st.models.length ? null : h('p', { class: 'note', text: '조건에 맞는 배포 가능 모델이 없습니다.' }));
  }

  async function showCompose() {
    if (!st.model) return;
    fill(composeBox, h('p', { class: 'note', text: 'compose 파일을 읽는 중…' }));
    try {
      const { data } = await aiapp('GET', `/models/${enc(st.model.id)}/artifacts/${enc(st.artifact.id)}/compose`, { query: {} });
      fill(composeBox, api('GET /aiapp/models/{modelId}/artifacts/{artifactId}/compose'), h('pre', { class: 'term', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }));
    } catch (err) { fill(composeBox, errorBox(err)); }
  }

  function drawSummary() {
    const kv = (k, v) => h('div', { class: 'kv' }, h('dt', { text: k }), h('dd', { text: v || '—' }));
    fill(summaryBox,
      kv('대상', st.node ? `${ctx.ns} / ${st.node.infraId} / ${st.node.id}` : ''), kv('GPU', st.node && st.node.gpu),
      kv('Runtime', (runtimes.find((r) => r.id === st.runtime) || {}).image), kv('Model', st.model ? `${st.model.name || st.model.id} · ${st.artifact.id}` : ''));
    const [fcls, flabel] = st.artifact && st.node ? fitOf(st.artifact.sizeGiB, st.node.vram) : ['b-unknown', ''];
    fill(fitBox, st.model ? h('div', { class: 'msg ' + (fcls === 'b-ok' ? 'm-ok' : 'm-warn'),
      text: fcls === 'b-ok' ? 'GPU 메모리에 여유가 있습니다.' : fcls === 'b-tight' ? 'GPU 메모리가 빠듯합니다. 컨텍스트 길이 · 동시 요청을 줄이거나 큰 GPU를 권장합니다.' : `GPU 메모리 적합도: ${flabel || '모름'}` }) : null);
    deployBtn.disabled = !(st.node && st.model) || !!stopFollow;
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
          ? h('div', { class: 'msg m-ok' }, '추론 서비스 실행 중 · ', h('span', { class: 'mono', text: node.serviceUrl || '' }), ' ', h('a', { href: '#/deploy-app', text: 'AI 응용 배포로' }))
          : null);
        drawSummary();
      });
    } catch (err) {
      toast('배포를 요청하지 못했습니다: ' + err.message, true);
      deployBtn.disabled = false;
    }
  });

  fill(root,
    stepBar('deploy-inference'),
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: '추론 서비스 배포' }), h('p', { text: '이미 있는 GPU-VM에 Runtime과 Model을 함께 올립니다. 배포는 비동기로 진행되고 진행 상태를 따로 확인합니다.' }))),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        section('대상 GPU-VM', 'AI-Infra · GET /ns/{nsId}/infra', targetBox),
        section('Runtime', 'AI-App · GET /aiapp/runtimes', runtimeBox),
        section('Model', 'AI-App · GET /aiapp/models?deployable=true', h('div', { class: 'row-between' }, taskBox,
          h('button', { type: 'button', class: 'btn btn-sm', disabled: true, title: 'AI-App 추천 API 준비 중 (현재 501)' }, '요구사항으로 추천 ', badge('b-soon', '준비 중'))),
          modelBox, h('div', { class: 'row-between' }, h('span', { class: 'cap', text: '적합도는 아티팩트 크기와 GPU 메모리로 추정합니다.' }),
            h('button', { type: 'button', class: 'btn btn-sm', text: 'compose 미리 보기', onclick: showCompose })), composeBox)),
      h('aside', { class: 'col-side' },
        section('배포 요약', null, summaryBox, fitBox, deployBtn, api('POST /aiapp/deployments · type: inference')),
        section('배포 진행', 'GET /aiapp/deployments/{id}/progress', progressBox))));

  drawTargets(); drawRuntimes(); drawTasks(); drawSummary(); loadModels();
  return () => stopFollow && stopFollow();
}
