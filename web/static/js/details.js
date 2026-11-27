// Detail dialogs: one read of an AI-Infra or AI-App object, shown as label/value rows.
// Only the listed fields are shown; secrets (API keys, env values, compose files) are left out or masked.
import { h, badge, fill, errorBox, openDialog, cspName, money, shortTime, mask } from './dom.js';
import { infra, aiapp, enc } from './api.js';
import { nodeStatusBadge, deploymentBadge } from './data.js';

const join = (list, sep = ', ') => (list || []).filter((x) => x !== '' && x != null).join(sep);

/** kvRows draws label/value pairs, skipping empty values. */
export function kvRows(pairs) {
  return h('dl', { class: 'detail' }, ...pairs.filter(([, v]) => v !== '' && v != null && v !== false)
    .map(([k, v]) => h('div', { class: 'kv' }, h('dt', { text: k }), h('dd', { class: 'mono' }, v))));
}

/** detailDialog opens a dialog and fills it with draw(data) once load() answers. */
function detailDialog(title, load, draw) {
  const body = h('div', { class: 'cell', style: { gap: '14px' } }, h('p', { class: 'note', text: '불러오는 중…' }));
  openDialog(title, body);
  load().then(({ data }) => fill(body, ...[draw(data)].flat())).catch((err) => fill(body, errorBox(err)));
}

const sub = (title, ...kids) => h('div', { class: 'cell', style: { gap: '6px' } }, h('b', { text: title }), ...kids);

/** showNode reads one AI-Infra node. */
export function showNode(ns, infraId, nodeId) {
  detailDialog(`GPU-VM 상세 · ${nodeId}`, () => infra('GET', `/ns/${enc(ns)}/infra/${enc(infraId)}/node/${enc(nodeId)}`), (n) => {
    const spec = n.spec || {};
    const img = n.image || {};
    const [cls, label] = nodeStatusBadge(n.status);
    return [
      h('div', { class: 'row' }, badge(cls, label), n.targetAction && n.targetAction !== 'None' ? h('span', { class: 'cap', text: `진행 중인 작업 ${n.targetAction} → ${n.targetStatus}` }) : null),
      n.systemMessage ? h('div', { class: 'msg m-warn', text: n.systemMessage }) : null,
      sub('위치', kvRows([
        ['CSP', cspName((n.connectionConfig || {}).providerName)], ['리전 · 존', join([(n.region || {}).region, (n.region || {}).zone], ' · ')],
        ['위치', (n.location || {}).display], ['연결 정보', n.connectionName], ['생성 시각', n.createdTime]])),
      sub('사양', kvRows([
        ['스펙', join([n.cspSpecName, n.specId], ' · ')],
        ['GPU', spec.acceleratorCount ? `${spec.acceleratorModel || 'GPU'} ×${spec.acceleratorCount} · ${spec.acceleratorMemoryGB || '?'}GB` : ''],
        ['CPU · 메모리', spec.vCPU ? `${spec.vCPU} vCPU · ${spec.memoryGiB || '?'} GiB` : ''], ['시간당 비용', money(spec.costPerHour)],
        ['이미지', join([img.osDistribution, n.cspImageName || n.imageId], ' · ')], ['루트 디스크', n.rootDiskSize ? `${n.rootDiskSize} GB ${n.rootDiskType || ''}` : '']])),
      sub('네트워크 · 접속', kvRows([
        ['공인 IP', n.publicIP], ['사설 IP', n.privateIP], ['공인 DNS', n.publicDNS], ['SSH 포트', n.sshPort],
        ['접속 사용자', n.nodeUserName], ['VNet · 서브넷', join([n.vNetId, n.subnetId], ' · ')],
        ['보안 그룹', join(n.securityGroupIds)], ['SSH 키', n.sshKeyId], ['데이터 디스크', join(n.dataDiskIds)],
        ['CSP 리소스 ID', n.cspResourceId], ['모니터링 에이전트', n.monAgentStatus]])),
    ];
  });
}

/** showConnection reads one AI-Infra connection (CSP account and region). */
export function showConnection(name) {
  detailDialog(`연결 정보 · ${name}`, () => infra('GET', `/connConfig/${enc(name)}`), (c) => {
    const r = c.regionDetail || {};
    const z = c.regionZoneInfo || {};
    return [
      c.verified === false ? h('div', { class: 'msg m-warn', text: '확인되지 않은 연결입니다' + (c.verifiedMessage ? ': ' + c.verifiedMessage : '') }) : null,
      kvRows([
        ['CSP', cspName(c.providerName)], ['드라이버', c.driverName], ['자격 증명 이름', c.credentialName], ['자격 증명 소유자', c.credentialHolder],
        ['리전', join([r.regionName || z.assignedRegion, r.description], ' · ')], ['위치', (r.location || {}).display],
        ['지정 존', z.assignedZone], ['사용 가능 존', join(r.zones)], ['대표 리전', c.regionRepresentative ? '예' : '']]),
    ];
  });
}

/** showRuntime reads one AI-App runtime. */
export function showRuntime(id) {
  detailDialog(`Runtime 상세 · ${id}`, () => aiapp('GET', `/runtimes/${enc(id)}`), (r) => kvRows([
    ['이미지', r.image], ['모델 형식', join(r.formats)], ['서비스 포트', r.port], ['상태 확인 경로', r.healthPath], ['API 경로', r.apiBasePath]]));
}

/** showModel reads one AI-App catalog model with its artifacts. */
export function showModel(id) {
  detailDialog('모델 상세', () => aiapp('GET', `/models/${enc(id)}`), (m) => [
    kvRows([
      ['이름', m.name], ['ID', m.id], ['제공', m.publisher], ['라이선스', m.license], ['작업', join(m.tasks)], ['입력', join(m.inputModalities)],
      ['파라미터', m.parameters], ['컨텍스트', m.contextLength], ['출처', m.origin], ['카탈로그 반영', m.syncedAt ? shortTime(m.syncedAt) : '']]),
    sub('아티팩트', ...(m.artifacts || []).map((a) => h('div', { class: 'card', style: { padding: '10px 12px' } },
      h('div', { class: 'row-between' }, h('b', { class: 'mono', text: a.id }), badge(a.deployable ? 'b-ok' : 'b-unknown', a.deployable ? '배포 가능' : '배포 불가')),
      kvRows([['형식', a.format], ['출처', join([a.source, a.ref], ' · ')], ['크기', a.sizeGiB ? a.sizeGiB + ' GiB' : ''],
        ['Runtime', join((a.runtimes || []).map((r) => r.runtimeId))]])))),
  ]);
}

/** showDeployment reads one AI-App deployment, per node, without its task output. */
export function showDeployment(id) {
  detailDialog('배포 상세', () => aiapp('GET', `/deployments/${enc(id)}`), (d) => {
    const req = d.request || {};
    const inf = req.inference || {};
    const app = req.app || {};
    const [cls, label] = deploymentBadge(d.status);
    return [
      h('div', { class: 'row' }, badge(cls, label), d.dryRun ? badge('b-info', '시험 모드') : null, h('span', { class: 'cap mono', text: d.id })),
      d.error ? h('div', { class: 'err', text: d.error }) : null,
      kvRows([
        ['유형', d.type === 'app' ? 'AI 응용' : '추론 서비스'],
        ['구성', d.type === 'app' ? `${app.name || ''} v${app.version || ''}` : join([inf.runtimeId, inf.modelId, inf.artifactId], ' · ')],
        ['환경 변수', join(Object.keys(app.env || {}))], ['추론 연결', app.inferenceBinding ? app.inferenceBinding.deploymentId : ''],
        ['요청', shortTime(d.createdAt)], ['완료', d.finishedAt ? shortTime(d.finishedAt) : ''], ['내림', d.removedAt ? shortTime(d.removedAt) : '']]),
      ...(d.nodes || []).map((n) => {
        const t = n.target || {};
        const [ncls, nlabel] = deploymentBadge(n.status);
        return sub(`노드 ${t.nodeId || ''}`,
          h('div', { class: 'row' }, badge(ncls, nlabel), n.phase ? h('span', { class: 'cap mono', text: n.phase }) : null),
          n.error ? h('div', { class: 'err', text: n.error }) : null,
          n.portsError ? h('div', { class: 'msg m-warn', text: n.portsError }) : null,
          kvRows([
            ['대상', join([t.nsId, t.infraId, t.nodeId], ' / ')], ['서비스 주소', n.serviceUrl], ['포트', join(n.ports)],
            ['API 키', n.apiKey ? mask(n.apiKey) : ''], ['GPU', n.gpu ? `사용 (${n.gpuSource || ''})` : (n.gpuSource ? `사용 안 함 (${n.gpuSource})` : '')],
            ['GPU 확인', n.gpuCheck], ['SSH 사용자', n.sshUser ? `${n.sshUser} (${n.sshUserSource || ''})` : ''], ['노드 폴더', n.nodeDir],
            ['연 포트', join((n.openedPorts || []).map((p) => `${p.port}/${p.protocol || 'TCP'} ${p.result || ''}`))],
            ['메모', join(n.notes, ' · ')]]),
          (n.steps || []).length ? h('div', { class: 'cell', style: { gap: '4px' } }, ...n.steps.map((s) => h('div', { class: 'row-between' },
            h('span', { class: 'mono-sm', text: `${s.playbook}${s.taskId != null ? ' · 작업 #' + s.taskId : ''}` }),
            badge(s.status === 'success' ? 'b-success' : /error|fail/.test(s.status || '') ? 'b-failed' : 'b-pending', s.status || '—')))) : null);
      }),
    ];
  });
}

/** showAppVersion reads one version of an AI-App application: its files, ports and run script. */
export function showAppVersion(name, version) {
  detailDialog(`AI 응용 상세 · ${name} v${version}`, () => aiapp('GET', `/apps/${enc(name)}/versions/${enc(String(version))}`), (v) => [
    kvRows([['포트', join(v.ports)], ['등록', v.createdAt ? shortTime(v.createdAt) : '']]),
    sub('파일', ...(v.files || []).map((f) => h('div', { class: 'row-between' }, h('span', { class: 'mono-sm', text: f.name }),
      h('span', { class: 'cap mono', text: f.sizeBytes != null ? `${Math.max(1, Math.round(f.sizeBytes / 1024))} KB` : '' })))),
    v.script ? sub('실행 스크립트', h('pre', { class: 'term', text: v.script })) : null,
  ]);
}
