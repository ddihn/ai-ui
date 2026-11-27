// GPU-VM creation through AI-Infra, in this order:
//   connection → recommended GPU spec → GPU image → spec·image check (+ failure risk)
//   → review of the whole request → create.
// Each step needs the one before it, and a late answer for an earlier selection is dropped.
// In review mode AI-Web sends the creation body to infraDynamicReview, so nothing is created.
import { h, badge, section, errorBox, toast, cspName, money, fill, add, icon, ICONS, doneMessage, goButton } from '../dom.js';
import { infra, enc } from '../api.js';
import { stepBar, actionBar } from '../target.js';
import { watchCreation, saved } from '../infra-progress.js';
import { createPager } from '../pager.js';
import { showConnection, kvRows } from '../details.js';

// AI-Infra keeps specs and images in the "system" namespace.
const CATALOG_NS = 'system';
const NAME = /^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/;
const SORT_LABELS = { cost: '비용순', performance: '성능순' };
const RISK = { high: ['b-failed', '실패 위험 높음'], medium: ['b-tight', '실패 위험 보통'], low: ['b-ok', '실패 위험 낮음'], error: ['b-unknown', '실패 이력 확인 못 함'] };

/** latest guards one kind of request: take() starts one, isLatest(token) says it is still the newest. */
function latest() {
  let n = 0;
  return { take: () => ++n, isLatest: (t) => t === n };
}

export async function render(root, ctx) {
  const [connResp, nsResp, optResp] = await Promise.allSettled([
    infra('GET', '/connConfig'), infra('GET', `/ns/${enc(ctx.ns)}`), infra('GET', '/recommendSpecOptions')]);
  if (connResp.status === 'rejected') throw connResp.reason;
  const conns = (connResp.value.data.connectionconfig || []).filter((c) => c.verified !== false);
  const nsInfo = nsResp.status === 'fulfilled' ? nsResp.value.data : null;
  const opts = optResp.status === 'fulfilled' ? optResp.value.data : null;
  const sorts = ((opts && opts.priority && opts.priority.availableMetrics) || Object.keys(SORT_LABELS)).filter((m) => SORT_LABELS[m]);
  const archs = (opts && opts.filter && opts.filter.availableValues && opts.filter.availableValues.architecture) || [];

  const st = {
    name: 'ai-svc-' + new Date().toISOString().slice(5, 10).replace('-', ''), conn: conns[0] || null,
    sort: sorts[0] || 'cost', arch: '', specs: [], spec: null, images: [], image: '', disk: 128,
    pair: null, risk: null, pairBusy: false, alt: null, review: null, busy: false,
  };
  const specReq = latest();
  const imageReq = latest();
  const pairReq = latest();
  const altReq = latest();
  const reviewReq = latest();

  const nameInput = h('input', { id: 'vm-name', class: 'inp mono', value: st.name, oninput: (e) => { st.name = e.target.value.trim(); st.review = null; reviewReq.take(); drawChecks(); drawSummary(); } });
  const connBox = h('div');
  const sortBox = h('div', { class: 'row' });
  const specBox = h('div');
  const imageBox = h('div');
  const pairBox = h('div', { class: 'cell', style: { gap: '10px' } });
  const altBox = h('div', { class: 'cell', style: { gap: '10px' } });
  const checkBox = h('div');
  const orderBox = h('div', { class: 'order', 'aria-label': '생성 순서' });
  const summaryBox = h('dl', { style: { margin: 0 } });
  const reviewBtn = h('button', { type: 'button', class: 'btn', text: '생성 전 검증' });
  const createBtn = h('button', { type: 'button', class: 'btn btn-primary', text: ctx.mode === 'review' ? 'GPU-VM 생성 (검증 모드)' : 'GPU-VM 생성' });
  const bar = actionBar('생성 실행', reviewBtn, createBtn);
  const progressBox = h('div', {}, h('p', { class: 'note', text: '생성 전' }));

  const nameError = () => (NAME.test(st.name) ? '' : '인프라 이름은 소문자 · 숫자 · - 로 2~50자이며 -로 시작하거나 끝날 수 없습니다');
  const region = (c) => (c.regionDetail && c.regionDetail.regionName) || (c.regionZoneInfo && c.regionZoneInfo.assignedRegion) || '';
  const imageObj = () => st.images.find((i) => i.id === st.image) || null;
  const pairOk = () => !!st.pair && st.pair.isValid !== false;
  const ready = () => !!nsInfo && !nameError() && !!st.spec && !!st.image && !!st.pair && !st.pairBusy;
  const reviewed = () => !!st.review && st.review.creationViable;

  // Changing a step clears every step after it and drops answers still on the way for them.
  // 1: connection or sort changed, 2: spec changed, 3: image changed.
  function clearFrom(step) {
    if (step <= 1) { st.spec = null; st.specs = []; specReq.take(); }
    if (step <= 2) { st.images = []; st.image = ''; imageReq.take(); }
    st.pair = null; st.risk = null; st.pairBusy = false; st.alt = null; pairReq.take(); altReq.take();
    st.review = null; reviewReq.take();
  }

  function drawConns() {
    fill(connBox, conns.length ? h('div', { class: 'grid3' }, ...conns.map((c) => {
      const on = st.conn && st.conn.configName === c.configName;
      // The detail button sits on the card's corner as a sibling of the card button (a button cannot hold one).
      return h('div', { class: 'opt-wrap' },
        h('button', { type: 'button', class: 'opt' + (on ? ' opt-on' : ''), 'aria-pressed': String(!!on), style: { width: '100%' }, onclick: () => { st.conn = c; drawConns(); loadSpecs(); } },
          h('span', { class: 'csp csp-' + cspName(c.providerName) }, h('span', { class: 'dot' }), cspName(c.providerName)),
          h('span', { class: 'cap mono', text: `${region(c)} · ${c.configName}` })),
        h('button', { type: 'button', class: 'opt-info', title: `${c.configName} 연결 상세`, 'aria-label': `${c.configName} 연결 상세`, onclick: () => showConnection(c.configName) }, icon(ICONS.info, 16)));
    })) : h('div', { class: 'msg m-warn', text: '등록된 CSP 연결 정보가 없습니다.' }));
  }

  function drawSorts() {
    const chip = (on, text, onclick) => h('button', { type: 'button', class: 'chip' + (on ? ' chip-on' : ''), 'aria-pressed': String(on), text, onclick });
    const archChoices = archs.length ? [['', '전체'], ...archs.map((a) => [a, a])] : [];
    fill(sortBox,
      ...sorts.map((v) => chip(st.sort === v, SORT_LABELS[v], () => { st.sort = v; drawSorts(); loadSpecs(); })),
      archChoices.length ? h('span', { class: 'cap', style: { marginLeft: '8px' }, text: '아키텍처' }) : null,
      ...archChoices.map(([v, l]) => chip(st.arch === v, l, () => { st.arch = v; drawSorts(); loadSpecs(); })));
  }

  const specPager = createPager({ sizes: [6, 9, 12], label: 'GPU 스펙', onChange: () => drawSpecs() });

  async function loadSpecs() {
    clearFrom(1);
    specPager.reset();
    drawImages(); drawPair(); drawChecks(); drawSummary();
    if (!st.conn) { fill(specBox); return; }
    const token = specReq.take();
    fill(specBox, h('p', { class: 'note', text: 'GPU 스펙을 추천받는 중…' }));
    const policy = [
      { metric: 'acceleratorType', condition: [{ operand: 'gpu' }] },
      { metric: 'providerName', condition: [{ operand: st.conn.providerName }] },
      { metric: 'regionName', condition: [{ operand: region(st.conn) }] },
    ];
    if (st.arch) policy.push({ metric: 'architecture', condition: [{ operand: st.arch }] });
    try {
      const { data: specs } = await infra('POST', '/recommendSpec', { body: { filter: { policy }, priority: { policy: [{ metric: st.sort }] }, limit: 100 } });
      if (!specReq.isLatest(token)) return;
      st.specs = Array.isArray(specs) ? specs : [];
      drawSpecs();
    } catch (err) { if (specReq.isLatest(token)) fill(specBox, errorBox(err)); }
  }

  function drawSpecs() {
    if (!st.specs.length) { fill(specBox, h('p', { class: 'note', text: '이 연결에서 추천할 GPU 스펙이 없습니다.' })); return; }
    fill(specBox, h('div', { class: 'grid3' }, ...specPager.slice(st.specs).map((s) => {
      const on = st.spec && st.spec.id === s.id;
      return h('button', { type: 'button', class: 'opt' + (on ? ' opt-on' : ''), 'aria-pressed': String(!!on), style: { gap: '6px' }, onclick: () => pickSpec(s) },
        h('span', { class: 'mono', style: { fontSize: '12.5px', fontWeight: 500 }, text: s.cspSpecName }),
        h('span', { class: 'row' }, h('span', { style: { fontSize: '22px', fontWeight: 700 }, text: `${s.acceleratorMemoryGB || '?'}GB` }), h('span', { class: 'cap', text: 'VRAM' })),
        h('span', { text: `${s.acceleratorModel || 'GPU'} ×${s.acceleratorCount || 1}` }),
        h('span', { class: 'cap', text: `${s.vCPU || '?'} vCPU · ${s.memoryGiB || '?'} GiB · ${money(s.costPerHour)}/시간` }));
    })), specPager.el);
  }

  function pickSpec(s) {
    clearFrom(2);
    st.spec = s;
    drawSpecs(); loadImages();
  }

  async function loadImages() {
    const token = imageReq.take();
    drawPair(); drawChecks(); drawSummary();
    fill(imageBox, h('p', { class: 'note', text: 'GPU 드라이버 포함 이미지를 찾는 중…' }));
    try {
      const { data } = await infra('POST', `/ns/${CATALOG_NS}/resources/searchImage`, { body: { matchedSpecId: st.spec.id, isGPUImage: true, maxResults: 10 } });
      if (!imageReq.isLatest(token)) return;
      st.images = data.imageList || [];
      st.image = (st.images.find((i) => i.isBasicGpuImage) || st.images[0] || {}).id || '';
      drawImages();
      checkPair();
    } catch (err) { if (imageReq.isLatest(token)) fill(imageBox, errorBox(err)); }
  }

  function drawImages() {
    if (!st.spec) { fill(imageBox, h('p', { class: 'note', text: 'GPU 스펙을 먼저 고르세요.' })); return; }
    fill(imageBox, st.images.length
      ? h('select', { class: 'inp inp-sel mono', 'aria-label': 'OS 이미지', onchange: (e) => { clearFrom(3); st.image = e.target.value; checkPair(); } },
        ...st.images.map((i) => h('option', { value: i.id, selected: i.id === st.image ? true : null, text: `${i.isBasicGpuImage ? '[GPU 드라이버 포함] ' : ''}${i.osDistribution || i.cspImageName || i.id}` })))
      : h('div', { class: 'msg m-warn', text: '이 스펙에 맞는 GPU 이미지가 없습니다.' }));
  }

  // Spec·image check: CSP stock per zone, image availability and cost, plus the failure history of the pair.
  async function checkPair() {
    if (!st.spec || !st.image) { drawPair(); drawChecks(); drawSummary(); return; }
    const token = pairReq.take();
    st.pairBusy = true;
    drawPair(); drawChecks(); drawSummary();
    const img = imageObj();
    const [pair, risk] = await Promise.allSettled([
      infra('POST', '/specImagePairReview', { body: { specId: st.spec.id, imageId: st.image } }),
      infra('GET', `/provisioning/risk/${enc(st.spec.id)}`, { query: { cspImageName: (img && img.cspImageName) || st.image } }),
    ]);
    if (!pairReq.isLatest(token)) return;
    st.pairBusy = false;
    st.pair = pair.status === 'fulfilled' ? pair.value.data : { isValid: false, status: 'Error', message: pair.reason.message };
    st.risk = risk.status === 'fulfilled' ? risk.value.data : { riskLevel: 'error', riskMessage: '실패 이력을 확인하지 못했습니다: ' + risk.reason.message };
    drawPair(); drawChecks(); drawSummary();
  }

  function drawPair() {
    if (!st.spec || !st.image) { fill(pairBox, h('p', { class: 'note', text: '스펙과 이미지를 고르면 점검합니다.' })); fill(altBox); return; }
    if (st.pairBusy || !st.pair) { fill(pairBox, h('p', { class: 'note', text: '스펙 · 이미지 조합을 점검하는 중…' })); fill(altBox); return; }
    const p = st.pair;
    const av = p.availability || null;
    const [rcls, rlabel] = (st.risk && RISK[st.risk.riskLevel]) || ['b-unknown', '실패 이력 없음'];
    const recs = (st.risk && st.risk.analysis && st.risk.analysis.recommendations) || [];
    const warn = p.status === 'Warning';
    fill(pairBox,
      h('div', { class: 'row' }, badge(!pairOk() ? 'b-failed' : warn ? 'b-tight' : 'b-ok', !pairOk() ? '생성 불가' : warn ? '주의' : '생성 가능'),
        badge(rcls, rlabel), p.message ? h('span', { class: 'cap', text: p.message }) : null),
      kvRows([
        ['스펙', p.specValidation ? `${p.specValidation.status || ''} ${p.specValidation.message || ''}`.trim() : ''],
        ['이미지', p.imageValidation ? `${p.imageValidation.status || ''} ${p.imageValidation.message || ''}`.trim() : ''],
        ['예상 비용', p.estimatedCost],
        ['재고', av ? (av.available ? '있음' : '없음' + (av.reason ? ` · ${av.reason}` : '')) : ''],
        ['존별 재고', ((av && av.zones) || []).map((z) => `${z.zoneId} ${z.available ? '○' : '×'}`).join('  ')],
        ['생성할 존', p.suggestedZone], ['실패 이력', st.risk ? st.risk.riskMessage : '']]),
      ...(p.errors || []).map((e) => h('div', { class: 'err', text: e })),
      ...(p.warnings || []).map((w) => h('div', { class: 'msg m-warn', text: w })),
      ...recs.map((r) => h('div', { class: 'info', text: r })));
    drawAlt();
  }

  // Alternative spec and image, offered when this pair cannot be created, failed before, or did not pass review.
  const needAlt = () => !!st.pair && (!pairOk() || (st.risk && ['high', 'medium'].includes(st.risk.riskLevel)) || (st.review && !st.review.creationViable));

  function drawAlt() {
    if (!st.alt) {
      fill(altBox, needAlt() ? h('div', { class: 'row-between' }, h('span', { class: 'cap', text: '이 조합 대신 비슷한 스펙 · 이미지를 찾을 수 있습니다.' }),
        h('button', { type: 'button', class: 'btn btn-sm', text: '대체 스펙 찾기', onclick: () => findAlt(region(st.conn)) })) : null);
      return;
    }
    const a = st.alt;
    const regionSelect = a.regions ? h('select', { class: 'inp inp-sel mono', 'aria-label': '대체 스펙을 찾을 리전', style: { maxWidth: '320px' }, onchange: (e) => findAlt(e.target.value) },
      h('option', { value: '', selected: a.region === '' ? true : null, text: '모든 리전' }),
      ...a.regions.map((r) => h('option', { value: r.regionName, selected: r.regionName === a.region ? true : null, text: `${r.regionName} · ${r.description || ''}` }))) : null;
    fill(altBox,
      h('div', { class: 'row-between' }, h('b', { text: '대체 스펙' }), regionSelect),
      a.busy ? h('p', { class: 'note', text: '비슷한 스펙을 찾는 중…' }) : null,
      a.error ? errorBox(a.error) : null,
      !a.busy && !a.error && !a.list.length ? h('p', { class: 'note', text: '대체할 스펙이 없습니다.' }) : null,
      ...(a.busy ? [] : a.list.map((c) => {
        const s = c.spec;
        const img = c.primaryImage || null;
        const conn = conns.find((x) => x.configName === s.connectionName);
        const diff = (c.specDiff || {}).costPerHourDiff;
        return h('div', { class: 'card', style: { padding: '12px 14px', display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'space-between', alignItems: 'center' } },
          h('div', { class: 'cell', style: { minWidth: 0 } },
            h('span', { class: 'row' }, h('b', { class: 'mono', text: s.cspSpecName || s.id }), badge('b-info', `유사도 ${Math.round(c.similarityScore || 0)}`)),
            h('span', { class: 'cap', text: [`${s.acceleratorModel || 'GPU'} ×${s.acceleratorCount || 1} · ${s.acceleratorMemoryGB || '?'}GB`, s.regionName,
              `${money(s.costPerHour)}/시간` + (typeof diff === 'number' && diff ? ` (${diff > 0 ? '+' : ''}${diff.toFixed(2)})` : '')].filter(Boolean).join(' · ') }),
            h('span', { class: 'cap mono', text: img ? (img.osDistribution || img.cspImageName || img.id) : '맞는 이미지 없음' })),
          h('button', { type: 'button', class: 'btn btn-sm', disabled: !img || !conn, title: conn ? null : '이 리전에 등록된 연결 정보가 없습니다',
            text: conn ? '이 조합으로' : '연결 정보 없음', onclick: () => useAlt(c, conn) }));
      })));
  }

  async function findAlt(regionName) {
    const token = altReq.take();
    const regions = st.alt ? st.alt.regions : null;
    st.alt = { busy: true, list: [], error: null, region: regionName, regions };
    drawAlt();
    const img = imageObj();
    const [cand, regionResp] = await Promise.allSettled([
      infra('POST', '/recommendAlternativeNodeConfig', { body: {
        sourceSpecId: st.spec.id, sourceImageId: (img && img.cspImageName) || st.image, targetProviderName: st.conn.providerName,
        ...(regionName ? { targetRegionName: regionName } : {}), specCandidateLimit: 6, imageAlternativeLimit: 2 } }),
      regions ? Promise.resolve(null) : infra('GET', `/provider/${enc(st.conn.providerName)}/region`),
    ]);
    if (!altReq.isLatest(token)) return;
    st.alt.busy = false;
    if (regionResp.status === 'fulfilled' && regionResp.value) st.alt.regions = regionResp.value.data.regions || [];
    if (cand.status === 'fulfilled') st.alt.list = (cand.value.data.candidates || []).filter((c) => c.spec && c.spec.id !== st.spec.id);
    else st.alt.error = cand.reason;
    drawAlt();
  }

  function useAlt(c, conn) {
    clearFrom(1);
    st.conn = conn;
    st.spec = c.spec;
    st.images = [c.primaryImage, ...(c.alternativeImages || [])].filter(Boolean);
    st.image = c.primaryImage.id;
    drawConns();
    fill(specBox, h('div', { class: 'info', text: `대체 스펙 ${c.spec.cspSpecName}을(를) 골랐습니다. 추천 목록으로 돌아가려면 연결이나 정렬을 다시 고르세요.` }));
    drawImages(); checkPair();
    toast('대체 스펙으로 바꿨습니다. 점검 결과를 확인하세요');
  }

  function body() {
    const g = { name: 'gpu', specId: st.spec.id, imageId: st.image, nodeGroupSize: 1, rootDiskSize: st.disk };
    if (st.spec.connectionName) g.connectionName = st.spec.connectionName;
    if (st.pair && st.pair.suggestedZone) g.zone = st.pair.suggestedZone;
    return { name: st.name, description: 'Created by AI-Web', nodeGroups: [g] };
  }

  function drawChecks() {
    const r = st.review;
    const rows = [];
    if (!nsInfo) rows.push(['warn', `네임스페이스 ${ctx.ns}를 읽지 못했습니다. 네임스페이스를 다시 고르세요.`, 'nsId']);
    if (nameError()) rows.push(['warn', nameError(), 'infraId']);
    if (r) {
      rows.push([r.creationViable ? 'ok' : 'warn', `${r.overallStatus}: ${r.overallMessage || ''}`, 'overallStatus']);
      if (r.estimatedCost) rows.push(['ok', `예상 비용 ${typeof r.estimatedCost === 'number' ? money(r.estimatedCost) + ' / 시간' : r.estimatedCost} (디스크 · 트래픽 별도)`, 'estimatedCost']);
      for (const n of r.nodeReviews || []) {
        for (const e of n.errors || []) rows.push(['warn', `${n.nodeName}: ${e}`, 'errors']);
        for (const w of n.warnings || []) rows.push(['warn', `${n.nodeName}: ${w}`, 'warnings']);
      }
    }
    fill(checkBox, rows.length ? h('div', {}, ...rows.map(([k, t, src]) => h('div', { class: 'chk' },
      h('span', { class: 'ck ' + (k === 'ok' ? 'ck-ok' : 'ck-warn'), 'aria-hidden': 'true', text: k === 'ok' ? '✓' : '!' }), h('span', { text: t }), h('span', { class: 'cap mono', text: src }))))
      : h('p', { class: 'note', text: '검증 전' }));
  }

  function drawOrder() {
    const steps = [['연결', !!st.conn], ['스펙', !!st.spec], ['이미지', !!st.image], ['조합 점검', !!st.pair && !st.pairBusy], ['생성 전 검증', reviewed()], ['생성', false]];
    fill(orderBox, ...steps.map(([l, done]) => h('span', { class: done ? 'done' : '', text: l })));
  }

  function drawSummary() {
    const kv = (k, v) => h('div', { class: 'kv' }, h('dt', { text: k }), h('dd', { class: 'mono', text: v || '—' }));
    fill(summaryBox, kv('nsId', ctx.ns), kv('infraId', st.name), kv('연결', st.conn && st.conn.configName),
      kv('스펙', st.spec && st.spec.cspSpecName), kv('GPU', st.spec && `${st.spec.acceleratorModel} ×${st.spec.acceleratorCount} · ${st.spec.acceleratorMemoryGB}GB`),
      kv('이미지', st.image), kv('존', st.pair && st.pair.suggestedZone), kv('루트 디스크', st.disk + ' GB'), kv('예상 비용', st.spec && `${money(st.spec.costPerHour)} / 시간`));
    drawOrder();
    reviewBtn.disabled = !ready() || st.busy;
    // Creation follows a review of this exact selection that says it can be created.
    createBtn.disabled = !ready() || st.busy || !reviewed();
    createBtn.title = reviewed() ? '' : '생성 전 검증을 먼저 통과해야 합니다';
    const next = !st.conn ? 'CSP 연결 정보가 없습니다' : !st.spec ? 'GPU 스펙을 고르세요' : !st.image ? 'OS 이미지를 고르세요'
      : st.pairBusy || !st.pair ? '조합을 점검하는 중' : !st.review ? '생성 전 검증을 실행하세요' : !reviewed() ? '검증을 통과하지 못했습니다' : `${st.name} · ${st.spec.cspSpecName}`;
    bar.setText(next, st.spec ? `${st.spec.acceleratorModel} ×${st.spec.acceleratorCount} · ${st.spec.acceleratorMemoryGB}GB · ${money(st.spec.costPerHour)}/시간 · 네임스페이스 ${ctx.ns}` : `네임스페이스 ${ctx.ns}`);
  }

  reviewBtn.addEventListener('click', async () => {
    const token = reviewReq.take();
    st.busy = true; drawSummary();
    try {
      const { data: r } = await infra('POST', `/ns/${enc(ctx.ns)}/infraDynamicReview`, { body: body() });
      if (reviewReq.isLatest(token)) st.review = r;
    } catch (err) { if (reviewReq.isLatest(token)) toast('검증하지 못했습니다: ' + err.message, true); }
    st.busy = false; drawChecks(); drawAlt(); drawSummary();
  });

  let stopWatch = null;
  const watch = (creation) => {
    stopWatch = watchCreation(progressBox, creation, ({ reqStatus, infraStatus }) => {
      stopWatch = null;
      const ok = reqStatus === 'Success' && infraStatus && (infraStatus.node || []).some((n) => /^running/i.test(n.status || ''));
      add(progressBox, ok
        ? doneMessage([h('b', { text: 'GPU-VM 생성 완료' }), h('span', { class: 'mono', text: `${creation.ns} / ${creation.name}` })], goButton('추론 서비스 배포', '#/deploy-inference', true))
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
        fill(progressBox, h('div', { class: 'msg m-warn', text: '검증 모드라 생성하지 않고 검증 결과만 받았습니다.' }));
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
    stepBar('deploy-vm', ctx.ns),
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: 'GPU-VM 생성' }))),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        section('인프라 이름 · 위치',
          h('div', { class: 'fields' },
            h('div', { class: 'field' }, h('span', { class: 'lbl', text: '네임스페이스 (nsId)' }),
              h('div', { class: 'inp mono', style: { display: 'flex', alignItems: 'center' }, text: ctx.ns }),
              nsInfo && nsInfo.description ? h('span', { class: 'cap', text: nsInfo.description }) : null),
            h('div', { class: 'field' }, h('label', { class: 'lbl', for: 'vm-name', text: '인프라 이름 (infraId)' }), nameInput)),
          h('span', { class: 'lbl', text: 'CSP · 리전 (등록된 연결 정보)' }), connBox),
        section('GPU 스펙', sortBox, specBox),
        section('OS 이미지', imageBox,
          h('div', { class: 'info', text: '루트 디스크 128GB · VNet · 보안그룹 · SSH Key 자동 생성' })),
        section('스펙 · 이미지 점검', pairBox, altBox),
        section('생성 전 검증', checkBox)),
      h('aside', { class: 'col-side' },
        section('생성 순서', orderBox),
        section('생성 요약', summaryBox),
        section('생성 진행', progressBox))),
    bar.el);

  drawConns(); drawSorts(); drawImages(); drawPair(); drawChecks(); drawSummary(); loadSpecs();
  const running = saved(ctx.ns);
  if (running) {
    st.busy = true; drawSummary();
    watch(running);
  }
  return () => stopWatch && stopWatch();
}
