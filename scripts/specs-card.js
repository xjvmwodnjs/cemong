'use strict';
const { LIMIT } = require('../app/main/features/card');
const { LIMIT: BLOCK, VIEWS, KINDS, FIELD_ID } = require('../app/main/features/blocks');
const { revisions } = require('./specs-source');

const text = (maxLength) => ({ type: 'string', maxLength });
const array = (items, maxItems, minItems = 0) => ({ type: 'array', items, maxItems, minItems });
const record = (properties, required = [], additionalProperties = false) => ({ type: 'object', properties, required, additionalProperties });
const value = (limit) => ({ anyOf: [text(limit), { type: 'number' }] });
const id = { type: 'string', pattern: FIELD_ID.source };
const button = record({ id, label: text(BLOCK.label) }, ['id', 'label']);
const legacyButton = {
  ...record({ id: { type: 'string' }, ask: value(LIMIT.value), label: value(LIMIT.label), value: value(LIMIT.value) }, ['label'], true),
  anyOf: [{ required: ['id'] }, { required: ['ask'] }]
};
const buttons = array(legacyButton, LIMIT.buttons);
const flag = { type: 'boolean' };
const kind = (type, properties, required) => record({ type: { const: type }, ...properties }, ['type', ...required]);

function cardSchema() {
  const cell = { anyOf: [value(BLOCK.cell), flag, { type: 'null' }, { type: 'array', items: value(BLOCK.cell) }] };
  return {
    description: '기능이 돌려주는 카드의 입력 형식입니다. 길이와 개수는 앱에서 잘라 씁니다.',
    ...record({
      title: value(LIMIT.title), text: value(LIMIT.text), note: value(LIMIT.note), copy: text(LIMIT.copy), buttons,
      items: array({ anyOf: [text(LIMIT.item), record({ text: value(LIMIT.item), sub: value(LIMIT.item), tone: { enum: ['', 'good', 'warn'] }, buttons }, ['text'], true)] }, LIMIT.items),
      blocks: array({ oneOf: [
        kind('text', { text: text(BLOCK.text) }, ['text']),
        kind('rows', {
          rows: array({ type: 'object', propertyNames: text(BLOCK.key), maxProperties: BLOCK.cells, additionalProperties: cell }, BLOCK.rows),
          columns: { anyOf: [{ type: 'object', propertyNames: text(BLOCK.key), additionalProperties: text(BLOCK.key) }, { type: 'array', items: text(BLOCK.key) }] },
          title: text(BLOCK.key), group: text(BLOCK.key), as: { enum: VIEWS }, total: { type: 'integer', minimum: 0 },
          rowButtons: array(record({ ...button.properties, value: text(BLOCK.key) }, [...button.required, 'value']), BLOCK.rowButtons)
        }, ['rows']),
        kind('pick', {
          ask: text(BLOCK.text), many: flag, button,
          options: array(record({ label: text(BLOCK.cell), sub: text(BLOCK.cell), value: value(BLOCK.value) }, ['label']), BLOCK.options, 2)
        }, ['options', 'button']),
        kind('form', {
          ask: text(BLOCK.text), button,
          fields: array({
            ...record({ id, label: text(BLOCK.cell), kind: { enum: KINDS }, value: { anyOf: [value(BLOCK.value), flag] },
              options: array(text(BLOCK.cell), BLOCK.options), required: flag, hint: text(BLOCK.hint) }, ['id', 'label']),
            if: { required: ['kind'], properties: { kind: { const: 'choice' } } },
            then: { required: ['options'], properties: { options: { minItems: 2 } } }
          }, BLOCK.fields, 1)
        }, ['fields', 'button'])
      ] }, BLOCK.blocks)
    }, ['title']),
    $comment: '앱에서 actions에 있는 버튼 id, 줄마다 있는 rowButtons.value 칸, 서로 다른 form.fields.id를 검사합니다.',
    'x-cemong-sources': revisions('app/main/features/card.js', 'app/main/features/blocks.js')
  };
}
module.exports = { cardSchema };
