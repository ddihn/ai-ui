// Reads shared by several screens, turned into the shapes the screens draw.
import { infra, aiapp, enc } from './api.js';

/** loadNodes returns every node of every infra in the namespace, flattened. */
export async function loadNodes(ns) {
  const { data } = await infra('GET', `/ns/${enc(ns)}/infra`);
  const nodes = [];
  for (const inf of data.infra || []) {
    for (const n of inf.node || []) nodes.push(toNode(inf, n));
  }
  return nodes;
}

function toNode(inf, n) {
  const spec = n.spec || {};
  const count = spec.acceleratorCount || 0;
  const mem = spec.acceleratorMemoryGB || 0;
  return {
    key: inf.id + '/' + n.id,
    infraId: inf.id,
    infraStatus: inf.status || '',
    id: n.id,
    csp: (n.connectionConfig && n.connectionConfig.providerName) || '',
    region: (n.region && n.region.region) || '',
    zone: (n.region && n.region.zone) || '',
    spec: spec.cspSpecName || n.cspSpecName || n.specId || '',
    specId: n.specId || '',
    hasGpu: (spec.acceleratorType || '').toLowerCase() === 'gpu' || count > 0,
    gpu: count > 0 ? `${spec.acceleratorModel || 'GPU'} ×${count} · ${mem}GB` : 'GPU 없음',
    vram: count * mem,
    cpu: spec.vCPU ? `${spec.vCPU} vCPU · ${spec.memoryGiB || '?'} GiB` : '',
    cost: spec.costPerHour || 0,
    status: n.status || 'Unknown',
    ip: n.publicIP || n.privateIP || '',
    image: (n.image && (n.image.osDistribution || n.image.cspImageName)) || n.imageId || '',
    created: n.createdTime || '',
  };
}

/** loadEndpoints returns what is serving now, grouped by node key. */
export async function loadEndpoints(ns) {
  const { data } = await aiapp('GET', '/endpoints', { query: { nsId: ns, limit: 1000 } });
  const byNode = {};
  for (const e of data.endpoints || []) {
    const k = e.infraId + '/' + e.nodeId;
    (byNode[k] ||= { inference: [], app: [] })[e.type === 'app' ? 'app' : 'inference'].push(e);
  }
  return byNode;
}

/** isRunning says whether AI-Infra reports the node as running, which deployments and commands need. */
export const isRunning = (n) => /^running/i.test((n && n.status) || '');

/** nodeStatusBadge maps an AI-Infra node status to a badge class and label. */
export function nodeStatusBadge(status) {
  const s = String(status || '').toLowerCase();
  if (s.startsWith('running')) return ['b-running', '실행 중'];
  if (s.startsWith('suspend')) return ['b-suspended', s === 'suspended' ? '정지됨' : '정지 중'];
  if (s.startsWith('resum') || s.startsWith('creat') || s.startsWith('reboot') || s.startsWith('prepar')) return ['b-starting', status];
  if (s.startsWith('terminat')) return ['b-removed', status];
  if (s.startsWith('fail')) return ['b-failed', '실패'];
  return ['b-unknown', status || '알 수 없음'];
}

/** deploymentBadge maps an AI-App deployment status to a badge class and label. */
export function deploymentBadge(status) {
  const map = {
    running: ['b-running', '실행 중'], pending: ['b-pending', '대기'], deploying: ['b-deploying', '배포 중'],
    failed: ['b-failed', '실패'], partial: ['b-failed', '일부 실패'], interrupted: ['b-failed', '중단'],
    'dry-run': ['b-info', '시험 모드'], removing: ['b-removing', '내리는 중'], removed: ['b-removed', '내림'],
    'remove-failed': ['b-failed', '내리기 실패'],
  };
  return map[status] || ['b-unknown', status || '—'];
}

/** fitOf compares an artifact size with the node's GPU memory. */
export function fitOf(sizeGiB, vramGB) {
  if (!sizeGiB || !vramGB) return ['b-unknown', '모름'];
  const r = sizeGiB / vramGB;
  if (r <= 0.6) return ['b-ok', '적합'];
  if (r <= 0.9) return ['b-tight', '빠듯함'];
  return ['b-no', 'VRAM 부족'];
}
