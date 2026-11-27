// AI application deployment: target node → uploaded app → inference connection → POST /deployments.
import { h, section, errorBox, toast, mask, fill, add } from '../dom.js';
import { aiapp } from '../api.js';
import { loadNodes, loadEndpoints } from '../data.js';
import { stepBar, targetPicker, targetOf, actionBar } from '../target.js';
import { follow } from '../progress.js';
import { createPager } from '../pager.js';

// Environment variables the example applications read for their model connection.
const APP_ENV = {
  'open-webui': { baseUrlEnv: 'OLLAMA_BASE_URL' },
  langflow: { baseUrlEnv: 'MODEL_BASE_URL', apiKeyEnv: 'MODEL_API_KEY' },
};
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

export async function render(root, ctx) {
  const [nodes, byNode, appsResp] = await Promise.all([loadNodes(ctx.ns), loadEndpoints(ctx.ns), aiapp('GET', '/apps', { query: { limit: 1000 } })]);
  const apps = (appsResp.data.apps || []).map((a) => ({ name: a.name, latest: (a.versions || []).reduce((x, v) => (!x || v.version > x.version ? v : x), null) })).filter((a) => a.latest);
  const inferences = Object.values(byNode).flatMap((v) => v.inference).filter((e) => e.available);
  const st = { node: nodes[0] || null, app: apps[0] || null, inf: null, bind: true, env: [] };
  let stopFollow = null;

  const targetBox = h('div');
  const appBox = h('div');
  const infBox = h('div', { class: 'cell', style: { gap: '8px' } });
  const envBox = h('div', { class: 'cell', style: { gap: '8px' } });
  const summaryBox = h('dl', { style: { margin: 0 } });
  const deployBtn = h('button', { type: 'button', class: 'btn btn-primary', text: 'AI 응용 배포' });
  const bar = actionBar('배포 실행', deployBtn);
  const progressBox = h('div', {}, h('p', { class: 'note', text: '배포 전' }));

  const sameNode = () => st.inf && st.node && st.inf.infraId === st.node.infraId && st.inf.nodeId === st.node.id;
  const preset = () => (st.app && APP_ENV[st.app.name]) || {};

  function pickDefaultInference() {
    st.inf = inferences.find((e) => st.node && e.infraId === st.node.infraId && e.nodeId === st.node.id) || inferences[0] || null;
  }

  const targetPager = createPager({ sizes: [6, 9, 12], unit: '대', label: 'GPU-VM', onChange: () => drawTargets() });
  const appPager = createPager({ sizes: [6, 9, 12], label: 'AI 응용', onChange: () => drawApps() });
  const infPager = createPager({ sizes: [5, 10, 15], label: '추론 서비스', onChange: () => drawInferences() });
  const drawTargets = () => fill(targetBox, targetPicker(nodes, byNode, st.node, (n) => { st.node = n; pickDefaultInference(); redraw(); }, targetPager));
  function drawApps() {
    fill(appBox, apps.length ? h('div', { class: 'grid3' }, ...appPager.slice(apps).map((a) => {
      const on = st.app && st.app.name === a.name;
      return h('button', { type: 'button', class: 'opt' + (on ? ' opt-on' : ''), 'aria-pressed': String(!!on), onclick: () => { st.app = a; redraw(); } },
        h('span', { class: 'row' }, h('b', { text: a.name }), h('span', { class: 'cap mono', text: 'v' + a.latest.version })),
        h('span', { class: 'cap mono', text: '포트 ' + ((a.latest.ports || []).join(', ') || '없음') }));
    })) : h('p', { class: 'note', text: '올라온 AI 응용이 없습니다.' }), appPager.el);
  }
  function drawInferences() {
    fill(infBox,
      inferences.length ? h('div', { class: 'cell', role: 'radiogroup', 'aria-label': '연결할 추론 서비스', style: { gap: '8px' } }, ...infPager.slice(inferences).map((e) => {
        const on = st.inf && st.inf.deploymentId === e.deploymentId;
        const here = st.node && e.infraId === st.node.infraId && e.nodeId === st.node.id;
        return h('button', { type: 'button', role: 'radio', class: 'opt' + (on ? ' opt-on' : ''), 'aria-checked': String(!!on), style: { flexDirection: 'row', justifyContent: 'space-between', width: '100%' },
          onclick: () => { st.inf = e; redraw(); } },
        h('span', { class: 'cell' }, h('b', { text: `${e.runtimeId} · ${e.modelId}` }), h('span', { class: 'cap mono', text: e.url || '' })),
        h('span', { class: 'cap', text: e.nodeId + (here ? ' (같은 노드)' : '') }));
      })) : h('p', { class: 'note', text: '사용 가능한 추론 서비스가 없습니다.' }),
      infPager.el,
      h('label', { class: 'tgl' }, h('input', { type: 'checkbox', checked: st.bind, onchange: (ev) => { st.bind = ev.target.checked; redraw(); } }),
        '고른 추론 서비스의 주소 · API 키를 응용 환경 변수로 자동 연결'));
  }

  /** connectionEnv returns the variables that carry the chosen inference service to the app. */
  function connectionEnv() {
    const p = preset();
    if (!st.bind || !st.inf || !p.baseUrlEnv || sameNode()) return {};
    const env = { [p.baseUrlEnv]: st.inf.runtimeId === 'ollama' ? st.inf.url.replace(/\/v1$/, '') : st.inf.url };
    if (p.apiKeyEnv && st.inf.apiKey) env[p.apiKeyEnv] = st.inf.apiKey;
    return env;
  }

  function drawEnv() {
    const p = preset();
    const auto = connectionEnv();
    const rows = Object.entries(auto).map(([k, v]) => h('div', { class: 'kv-env' },
      h('div', { class: 'inp mono', style: { display: 'flex', alignItems: 'center', fontSize: '13px' }, text: k }),
      h('div', { class: 'inp mono', style: { display: 'flex', alignItems: 'center', fontSize: '13px', color: '#5B6474' }, text: '자동 · ' + (k === p.apiKeyEnv ? mask(v) : v) }), h('span')));
    const userRows = st.env.map((row, i) => h('div', { class: 'kv-env' },
      h('input', { class: 'inp mono', placeholder: 'NAME', value: row.k, 'aria-label': '변수 이름', oninput: (ev) => { row.k = ev.target.value.trim(); drawSummary(); } }),
      h('input', { class: 'inp mono', placeholder: '값', value: row.v, 'aria-label': '변수 값', oninput: (ev) => { row.v = ev.target.value; drawSummary(); } }),
      h('button', { type: 'button', class: 'btn btn-sm', text: '삭제', onclick: () => { st.env.splice(i, 1); drawEnv(); drawSummary(); } })));
    fill(envBox,
      ...rows, ...userRows,
      h('button', { type: 'button', class: 'btn btn-sm', style: { alignSelf: 'flex-start' }, text: '+ 환경 변수', onclick: () => { st.env.push({ k: '', v: '' }); drawEnv(); } }));
  }

  function envError() {
    for (const { k, v } of st.env) {
      if (!k && !v) continue;
      if (!ENV_NAME.test(k)) return `변수 이름 ${k || '(빈 칸)'}은(는) 대문자 · 숫자 · _ 만 쓸 수 있습니다`;
      if (/[\n']/.test(v)) return `${k} 값에는 줄바꿈과 작은따옴표를 쓸 수 없습니다`;
    }
    return '';
  }

  function drawSummary() {
    const kv = (k, v) => h('div', { class: 'kv' }, h('dt', { text: k }), h('dd', { text: v || '—' }));
    const err = envError();
    fill(summaryBox,
      kv('대상', st.node ? `${ctx.ns} / ${st.node.infraId} / ${st.node.id}` : ''),
      kv('AI 응용', st.app ? `${st.app.name} v${st.app.latest.version}` : ''),
      kv('포트', st.app ? (st.app.latest.ports || []).join(', ') : ''),
      kv('추론 연결', st.inf && st.bind ? `${st.inf.runtimeId} · ${st.inf.modelId} (${st.inf.nodeId})` : '연결 안 함'),
      err ? h('div', { class: 'err', text: err }) : null);
    deployBtn.disabled = !(st.node && st.app) || !!err || !!stopFollow;
    bar.setText(st.app ? `${st.app.name} v${st.app.latest.version}` : 'AI 응용을 고르세요',
      [st.node ? st.node.id : '대상 GPU-VM 없음', st.inf && st.bind ? `추론 연결 ${st.inf.runtimeId} · ${st.inf.modelId}` : '추론 연결 안 함'].join(' · '));
  }

  function redraw() { drawTargets(); drawApps(); drawInferences(); drawEnv(); drawSummary(); }

  deployBtn.addEventListener('click', async () => {
    deployBtn.disabled = true;
    const env = { ...connectionEnv() };
    for (const { k, v } of st.env) if (k) env[k] = v;
    const p = preset();
    const app = { name: st.app.name, version: st.app.latest.version };
    if (Object.keys(env).length) app.env = env;
    if (st.bind && sameNode() && p.baseUrlEnv) {
      app.inferenceBinding = { deploymentId: st.inf.deploymentId, baseUrlEnv: p.baseUrlEnv, ...(p.apiKeyEnv ? { apiKeyEnv: p.apiKeyEnv } : {}), native: st.inf.runtimeId === 'ollama' };
    }
    try {
      const { data } = await aiapp('POST', '/deployments', { body: { type: 'app', targets: [targetOf(ctx.ns, st.node)], app } });
      toast('배포 요청을 접수했습니다');
      stopFollow = follow(progressBox, data.id, (pr) => {
        stopFollow = null;
        if (pr.running) add(progressBox, h('div', { class: 'msg m-ok' }, 'AI 응용 실행 중 · ', h('a', { href: '#/service?node=' + encodeURIComponent(st.node.key), text: '서비스 운영에서 주소 보기' })));
        drawSummary();
      });
    } catch (err) {
      toast('배포를 요청하지 못했습니다: ' + err.message, true);
      deployBtn.disabled = false;
    }
  });

  fill(root,
    stepBar('deploy-app', ctx.ns),
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: 'AI 응용 배포' }))),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        section('대상 GPU-VM', targetBox),
        section('AI 응용', appBox),
        section('추론 서비스 연결', infBox),
        section('응용 환경 변수 (env)', envBox)),
      h('aside', { class: 'col-side' },
        section('배포 요약', summaryBox),
        section('배포 진행', progressBox))),
    bar.el);

  pickDefaultInference();
  redraw();
  return () => stopFollow && stopFollow();
}
