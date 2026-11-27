// Screens connected in a later step.
import { h, badge, fill } from '../dom.js';

function placeholder(title) {
  return (root) => {
    fill(root,
      h('div', { class: 'head' }, h('div', {}, h('h1', { text: title }))),
      h('section', { class: 'card panel' },
        h('div', { class: 'row-between' }, h('h2', { class: 'h2', text: '연결 예정' }), badge('b-soon', '준비 중'))));
  };
}

export const catalog = {
  render: placeholder('모델 · 응용 카탈로그'),
};

export const automation = {
  render: placeholder('자동화 · 에이전트'),
};
