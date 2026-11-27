// GPU-VM creation through AI-Infra: connection → recommended GPU spec → GPU image → review → create.
// In review mode AI-Web sends the creation body to infraDynamicReview, so nothing is created.
import { h, api, section, errorBox, toast, cspName, money, fill, add } from '../dom.js';
import { infra, enc } from '../api.js';
import { stepBar } from '../target.js';
import { watchCreation, saved } from '../infra-progress.js';

// AI-Infra keeps specs and images in the "system" namespace.
const CATALOG_NS = 'system';
const NAME = /^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/;
const SORTS = [['cost', '비용순'], ['performance', '성능순']];

export async function render(root, ctx) {
  const { data } = await infra('GET', '/connConfig');
  const conns = (data.connectionconfig || []).filter((c) => c.verified !== false);
  const st = { name: 'ai-svc-' + new Date().toISOString().slice(5, 10).replace('-', ''), conn: conns[0] || null, sort: 'cost', specs: [], spec: null, images: [], image: '', disk: 128, review: null, busy: false };

  const nameInput = h('input', { id: 'vm-name', class: 'inp mono', value: st.name, oninput: (e) => { st.name = e.target.value.trim(); st.review = null; drawChecks(); drawSummary(); } });
  const connBox = h('div');
  const sortBox = h('div', { class: 'row' });
  const specBox = h('div');
  const imageBox = h('div');
  const checkBox = h('div');
  const summaryBox = h('dl', { style: { margin: 0 } });
  const reviewBtn = h('button', { type: 'button', class: 'btn btn-block', text: '생성 전 검증' });
  const createBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', text: ctx.mode === 'review' ? 'GPU-VM 생성 (검증 모드)' : 'GPU-VM 생성' });
  const progressBox = h('div', {}, h('p', { class: 'note', text: '생성 전' }));

  const nameError = () => (NAME.test(st.name) ? '' : '인프라 이름은 소문자 · 숫자 · - 로 2~50자이며 -로 시작하거나 끝날 수 없습니다');
  const region = (c) => (c.regionDetail && c.regionDetail.regionName) || (c.regionZoneInfo && c.regionZoneInfo.assignedRegion) || '';

  function drawConns() {
    fill(connBox, conns.length ? h('div', { class: 'grid3' }, ...conns.map((c) => {
      const on = st.conn && st.conn.configName === c.configName;
      return h('button', { type: 'button', class: 'opt' + (on ? ' opt-on' : ''), 'aria-pressed': String(!!on), onclick: () => { st.conn = c; drawConns(); loadSpecs(); } },
        h('span', { class: 'csp csp-' + cspName(c.providerName) }, h('span', { class: 'dot' }), cspName(c.providerName)),
        h('span', { class: 'cap mono', text: `${region(c)} · ${c.configName}` }));
    })) : h('div', { class: 'msg m-warn', text: 'AI-Infra에 등록된 CSP 연결 정보가 없습니다. 자격 증명을 등록해야 GPU 스펙을 추천받을 수 있습니다.' }));
  }

  function drawSorts() {
    fill(sortBox, ...SORTS.map(([v, l]) => h('button', { type: 'button', class: 'chip' + (st.sort === v ? ' chip-on' : ''), 'aria-pressed': String(st.sort === v), text: l,
      onclick: () => { st.sort = v; drawSorts(); loadSpecs(); } })));
  }

  async function loadSpecs() {
    st.spec = null; st.images = []; st.image = ''; st.review = null;
    drawImages(); drawChecks(); drawSummary();
    if (!st.conn) { fill(specBox, ); return; }
    fill(specBox, h('p', { class: 'note', text: 'GPU 스펙을 추천받는 중…' }));
    try {
      const { data: specs } = await infra('POST', '/recommendSpec', { body: {
        filter: { policy: [
          { metric: 'acceleratorType', condition: [{ operand: 'gpu' }] },
          { metric: 'providerName', condition: [{ operand: st.conn.providerName }] },
          { metric: 'regionName', condition: [{ operand: region(st.conn) }] },
        ] },
        priority: { policy: [{ metric: st.sort }] },
        limit: 12,
      } });
      st.specs = Array.isArray(specs) ? specs : [];
      fill(specBox, st.specs.length ? h('div', { class: 'grid3' }, ...st.specs.map((s) => {
        const on = st.spec && st.spec.id === s.id;
        return h('button', { type: 'button', class: 'opt' + (on ? ' opt-on' : ''), 'aria-pressed': String(!!on), style: { gap: '6px' }, onclick: () => { st.spec = s; loadSpecs.pick(); } },
          h('span', { class: 'mono', style: { fontSize: '12.5px', fontWeight: 500 }, text: s.cspSpecName }),
          h('span', { class: 'row' }, h('span', { style: { fontSize: '22px', fontWeight: 700 }, text: `${s.acceleratorMemoryGB || '?'}GB` }), h('span', { class: 'cap', text: 'VRAM' })),
          h('span', { text: `${s.acceleratorModel || 'GPU'} ×${s.acceleratorCount || 1}` }),
          h('span', { class: 'cap', text: `${s.vCPU || '?'} vCPU · ${s.memoryGiB || '?'} GiB · ${money(s.costPerHour)}/시간` }));
      })) : h('p', { class: 'note', text: '이 연결에서 추천할 GPU 스펙이 없습니다.' }));
    } catch (err) { fill(specBox, errorBox(err)); }
  }
  loadSpecs.pick = () => { st.review = null; redrawSpecs(); loadImages(); };
  function redrawSpecs() {
    specBox.querySelectorAll('.opt').forEach((b, i) => {
      const on = st.spec && st.specs[i] && st.specs[i].id === st.spec.id;
      b.classList.toggle('opt-on', !!on);
      b.setAttribute('aria-pressed', String(!!on));
    });
  }

  async function loadImages() {
    fill(imageBox, h('p', { class: 'note', text: 'GPU 드라이버 포함 이미지를 찾는 중…' }));
    try {
      const { data } = await infra('POST', `/ns/${CATALOG_NS}/resources/searchImage`, { body: { matchedSpecId: st.spec.id, isGPUImage: true, maxResults: 10 } });
      st.images = data.imageList || [];
      st.image = (st.images.find((i) => i.isBasicGpuImage) || st.images[0] || {}).id || '';
      drawImages();
    } catch (err) { fill(imageBox, errorBox(err)); }
    drawChecks(); drawSummary();
  }

  function drawImages() {
    if (!st.spec) { fill(imageBox, h('p', { class: 'note', text: '스펙을 고르면 맞는 이미지를 찾습니다.' })); return; }
    fill(imageBox, st.images.length
      ? h('select', { class: 'inp inp-sel mono', 'aria-label': 'OS 이미지', onchange: (e) => { st.image = e.target.value; st.review = null; drawChecks(); drawSummary(); } },
        ...st.images.map((i) => h('option', { value: i.id, selected: i.id === st.image ? true : null, text: `${i.isBasicGpuImage ? '[GPU 드라이버 포함] ' : ''}${i.osDistribution || i.cspImageName || i.id}` })))
      : h('div', { class: 'msg m-warn', text: '이 스펙에 맞는 GPU 이미지가 없습니다.' }));
  }

  function body() {
    const g = { name: 'gpu', specId: st.spec.id, imageId: st.image, nodeGroupSize: 1, rootDiskSize: st.disk };
    if (st.spec.connectionName) g.connectionName = st.spec.connectionName;
    return { name: st.name, description: 'Created by AI-Web', nodeGroups: [g] };
  }
  const ready = () => !nameError() && st.spec && st.image;

  function drawChecks() {
    const r = st.review;
    const rows = [];
    if (nameError()) rows.push(['warn', nameError(), 'infraId']);
    if (r) {
      rows.push([r.creationViable ? 'ok' : 'warn', `${r.overallStatus}: ${r.overallMessage || ''}`, 'overallStatus']);
      if (r.estimatedCost) rows.push(['ok', `예상 비용 ${typeof r.estimatedCost === 'number' ? money(r.estimatedCost) : r.estimatedCost} / 시간 (디스크 · 트래픽 별도)`, 'estimatedCost']);
      for (const n of r.nodeReviews || []) {
        for (const e of n.errors || []) rows.push(['warn', `${n.nodeName}: ${e}`, 'errors']);
        for (const w of n.warnings || []) rows.push(['warn', `${n.nodeName}: ${w}`, 'warnings']);
      }
    }
    fill(checkBox, rows.length ? h('div', {}, ...rows.map(([k, t, src]) => h('div', { class: 'chk' },
      h('span', { class: 'ck ' + (k === 'ok' ? 'ck-ok' : 'ck-warn'), 'aria-hidden': 'true', text: k === 'ok' ? '✓' : '!' }), h('span', { text: t }), h('span', { class: 'cap mono', text: src }))))
      : h('p', { class: 'note', text: '「생성 전 검증」을 누르면 생성 가능 여부와 예상 비용을 확인합니다. 아무것도 만들지 않습니다.' }));
  }

  function drawSummary() {
    const kv = (k, v) => h('div', { class: 'kv' }, h('dt', { text: k }), h('dd', { class: 'mono', text: v || '—' }));
    fill(summaryBox, kv('nsId', ctx.ns), kv('infraId', st.name), kv('연결', st.conn && st.conn.configName),
      kv('스펙', st.spec && st.spec.cspSpecName), kv('GPU', st.spec && `${st.spec.acceleratorModel} ×${st.spec.acceleratorCount} · ${st.spec.acceleratorMemoryGB}GB`),
      kv('이미지', st.image), kv('루트 디스크', st.disk + ' GB'), kv('예상 비용', st.spec && `${money(st.spec.costPerHour)} / 시간`));
    reviewBtn.disabled = !ready() || st.busy;
    createBtn.disabled = !ready() || st.busy;
  }

  reviewBtn.addEventListener('click', async () => {
    st.busy = true; drawSummary();
    try {
      const { data: r } = await infra('POST', `/ns/${enc(ctx.ns)}/infraDynamicReview`, { body: body() });
      st.review = r;
    } catch (err) { toast('검증하지 못했습니다: ' + err.message, true); }
    st.busy = false; drawChecks(); drawSummary();
  });

  let stopWatch = null;
  const watch = (creation) => {
    stopWatch = watchCreation(progressBox, creation, ({ reqStatus, infraStatus }) => {
      stopWatch = null;
      const ok = reqStatus === 'Success' && infraStatus && (infraStatus.node || []).some((n) => /^running/i.test(n.status || ''));
      add(progressBox, ok
        ? h('div', { class: 'msg m-ok' }, `GPU-VM 생성 완료 · nsId ${creation.ns} · infraId ${creation.name} `, h('a', { href: '#/deploy-inference', text: '추론 서비스 배포로' }))
        : h('div', { class: 'msg m-warn', text: '생성이 끝났지만 실행 중인 노드가 없습니다. 노드 상태와 AI-Infra 메시지를 확인하세요.' }));
      st.busy = false; drawSummary();
    });
  };

  createBtn.addEventListener('click', async () => {
    st.busy = true; drawSummary();
    const creation = { ns: ctx.ns, name: st.name, reqId: 'aiweb-' + Date.now(), startedAt: Date.now() };
    const review = ctx.mode === 'review';
    fill(progressBox, h('p', { class: 'note', text: review ? '검증 요청을 보내는 중…' : '생성 요청을 보내는 중… (CSP에서 VM을 만드는 동안 수 분이 걸립니다)' }));
    if (!review) watch(creation);
    try {
      const { data: r, headers } = await infra('POST', `/ns/${enc(ctx.ns)}/infraDynamic`, { body: body(), headers: { 'X-Request-Id': creation.reqId } });
      if (headers.get('X-AIWeb-Infra-Create-Mode') === 'review') {
        st.review = r;
        drawChecks();
        fill(progressBox, h('div', { class: 'msg m-warn', text: '검증 모드라 생성하지 않고 검증 결과만 받았습니다 (AIWEB_INFRA_CREATE_MODE=review).' }));
        st.busy = false; drawSummary();
      } else {
        toast('GPU-VM 생성 요청이 끝났습니다');
      }
    } catch (err) {
      // The creation may still be running in AI-Infra (e.g. the browser call timed out); the watcher keeps showing it.
      toast('생성 요청이 실패했거나 응답이 끊겼습니다: ' + err.message, true);
      if (review || !stopWatch) { fill(progressBox, errorBox(err)); st.busy = false; drawSummary(); }
    }
  });

  fill(root,
    stepBar('deploy-vm'),
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: 'GPU-VM 생성' }), h('p', { text: 'AI-Infra로 GPU-VM 인프라를 만듭니다. 만든 노드에 다음 단계에서 추론 서비스와 AI 응용을 올립니다.' }))),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        section('인프라 이름 · 위치', 'AI-Infra · GET /connConfig',
          h('div', { class: 'fields' },
            h('div', { class: 'field' }, h('span', { class: 'lbl', text: '네임스페이스 (nsId)' }), h('div', { class: 'inp mono', style: { display: 'flex', alignItems: 'center' }, text: ctx.ns }), h('span', { class: 'cap', text: '상단 선택을 따릅니다.' })),
            h('div', { class: 'field' }, h('label', { class: 'lbl', for: 'vm-name', text: '인프라 이름 (infraId)' }), nameInput, h('span', { class: 'cap', text: '생성 요청의 name이 그대로 infraId가 됩니다.' }))),
          h('span', { class: 'lbl', text: 'CSP · 리전 (등록된 연결 정보)' }), connBox),
        section('GPU 스펙', 'AI-Infra · POST /recommendSpec', sortBox, specBox),
        section('OS 이미지', 'AI-Infra · POST /ns/system/resources/searchImage', imageBox,
          h('div', { class: 'info', text: '루트 디스크 128GB · VNet · 보안그룹 · SSH Key 자동 생성' })),
        section('생성 전 검증', 'AI-Infra · POST /ns/{nsId}/infraDynamicReview', checkBox)),
      h('aside', { class: 'col-side' },
        section('생성 요약', null, summaryBox, reviewBtn, createBtn, api('POST /ns/{nsId}/infraDynamic')),
        section('생성 진행', 'GET /request/{reqId} · GET /ns/{nsId}/infra/{infraId}?option=status', progressBox))));

  drawConns(); drawSorts(); drawImages(); drawChecks(); drawSummary(); loadSpecs();
  const running = saved(ctx.ns);
  if (running) {
    st.busy = true; drawSummary();
    watch(running);
  }
  return () => stopWatch && stopWatch();
}
