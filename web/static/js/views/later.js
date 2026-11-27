// Screens connected in a later step. They list the APIs they will use.
import { h, api, badge, fill } from '../dom.js';

function placeholder(title, desc, apis) {
  return (root) => {
    fill(root,
      h('div', { class: 'head' }, h('div', {}, h('h1', { text: title }), h('p', { text: desc }))),
      h('section', { class: 'card panel' },
        h('div', { class: 'row-between' }, h('h2', { class: 'h2', text: '연결 예정' }), badge('b-soon', '준비 중')),
        h('p', { class: 'note', text: '이번 통합 시험(11/30) 이후 연결합니다. 아래 API는 AI-Web 서버에서 이미 전달할 수 있습니다.' }),
        h('div', { class: 'row' }, ...apis.map(api))));
  };
}

export const catalog = {
  render: placeholder('모델 · 응용 카탈로그', '배포에 쓸 AI 응용 · 모델 · Runtime을 등록하고 관리합니다.',
    ['GET/POST /aiapp/apps', 'DELETE /aiapp/apps/{name}', 'GET/POST /aiapp/models', 'GET/POST /aiapp/catalog/sync', 'GET /aiapp/runtimes']),
};

export const automation = {
  render: placeholder('자동화 · 에이전트', '정해진 워크플로로 배포 · 복구 · 제어를 자동 실행하고 실행 기록을 확인합니다.',
    ['POST /aiapp/engine/workflows/{workflow}', 'GET /aiapp/engine/runs', 'GET /aiapp/archive', 'GET /aiapp/tools']),
};
