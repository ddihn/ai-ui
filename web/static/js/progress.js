// Follows an AI-App deployment through GET /deployments/{id}/progress and draws its phases.
import { h, badge, icon, ICONS, fill } from './dom.js';
import { aiapp, enc } from './api.js';
import { deploymentBadge } from './data.js';

const PHASES = [
  ['reading-node', '노드 정보 확인'],
  ['staging', '파일 준비'],
  ['checking-ssh', 'SSH 확인'],
  ['install-docker', 'Docker · NVIDIA 런타임 준비'],
  ['run', '서비스 기동'], // compose-up or copy-and-run
  ['opening-ports', '서빙 포트 열기'],
];
const RUN_PHASES = new Set(['compose-up', 'copy-and-run', 'compose-down']);
const POLL_MS = 3000;

/**
 * follow polls the deployment until done and keeps box drawn.
 * Returns a stop function. onDone(progress) runs once when done.
 */
export function follow(box, id, onDone) {
  let timer = null;
  let stopped = false;
  const tick = async () => {
    try {
      const { data } = await aiapp('GET', `/deployments/${enc(id)}/progress`);
      if (stopped) return;
      draw(box, data);
      if (data.done) { onDone && onDone(data); return; }
    } catch (err) {
      if (stopped) return;
      fill(box, h('div', { class: 'err', text: '진행 상태를 읽지 못했습니다: ' + err.message }));
    }
    timer = setTimeout(tick, POLL_MS);
  };
  tick();
  return () => { stopped = true; clearTimeout(timer); };
}

function draw(box, p) {
  const node = (p.nodes || [])[0] || {};
  const phase = RUN_PHASES.has(node.phase) ? 'run' : node.phase;
  const idx = PHASES.findIndex(([k]) => k === phase);
  const finished = node.phase === 'done' || p.running;
  const [cls, label] = deploymentBadge(p.status);

  const rows = PHASES.map(([k, title], i) => {
    const state = finished || (idx >= 0 && i < idx) ? 'done' : (i === idx && !p.done ? 'busy' : 'wait');
    const ic = state === 'done' ? h('span', { class: 'ic ic-done' }, icon(ICONS.check, 12))
      : h('span', { class: 'ic ' + (state === 'busy' ? 'ic-busy' : 'ic-wait') });
    const detail = state === 'busy' && node.step && node.step.currentTask ? node.step.currentTask : (k === 'run' ? 'compose-up / copy-and-run' : k);
    return h('div', { class: 'stg' }, h('span', { 'aria-hidden': 'true' }, ic),
      h('div', { class: 'cell' }, h('span', { text: `${i + 1}. ${title}` }), h('span', { class: 'cap mono', text: detail })),
      badge(state === 'done' ? 'b-running' : state === 'busy' ? 'b-deploying' : 'b-pending', state === 'done' ? '완료' : state === 'busy' ? '진행 중' : '대기'));
  });

  fill(box,
    h('div', { class: 'row-between' },
      h('span', { class: 'cap', text: `경과 ${p.elapsedSeconds || 0}초 · 단계 ${node.stepsDone || 0}/${node.stepsTotal || 0}` }),
      badge(cls, label)),
    ...rows,
    node.error || p.error ? h('div', { class: 'err', text: node.error || p.error }) : null,
    p.status === 'dry-run' ? h('div', { class: 'msg m-warn', text: 'AI-App이 시험 모드(dry-run)라 노드에는 반영되지 않았습니다.' }) : null,
  );
}
