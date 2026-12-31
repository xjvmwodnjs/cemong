'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./specs-source');
const { policySchema } = require('./specs-policy');
const { connectionsSchema } = require('./specs-connections');
const { issueSchema, packSchema, evalSchema } = require('./specs-records');
const { cardSchema } = require('./specs-card');
const { toolsSpec, featuresSpec, bridgeSpec, eventsSpec, sbom } = require('./specs-runtime');
const { storageSpec } = require('./specs-storage');
const { ledgerEventSchema, ledgerStorageSpec } = require('./specs-ledger');
const { opencodeSpec, networkSpec } = require('./specs-network');

const directory = path.join(root, 'specs');
const draft = 'https://json-schema.org/draft/2020-12/schema';

const builders = {
  'policy.schema.json': policySchema,
  'connections.schema.json': connectionsSchema,
  'team-issue.schema.json': issueSchema,
  'ledger-event.schema.json': ledgerEventSchema,
  'ledger-storage.json': ledgerStorageSpec,
  'pack.schema.json': packSchema,
  'eval-case.schema.json': evalSchema,
  'card.schema.json': cardSchema,
  'tools.json': toolsSpec,
  'features.json': featuresSpec,
  'bridge.json': bridgeSpec,
  'events.json': eventsSpec,
  'storage.json': storageSpec,
  'opencode.json': opencodeSpec,
  'network.json': networkSpec,
  'sbom.cdx.json': sbom
};

// 짧은 값은 한 줄에 묶고 길게 읽는 부분에는 들여쓰기를 남긴다.
function format(value, depth = 0, width = 185) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const array = Array.isArray(value);
  const [left, right] = array ? ['[', ']'] : ['{', '}'];
  const indent = '  '.repeat(depth + 1);
  const pairs = array ? value.map((item) => ['', item]) : Object.entries(value).map(([key, item]) => [JSON.stringify(key) + ': ', item]);
  const plain = (item) => JSON.stringify(item).replace(/"(?:[^"\\]|\\.)*"|[:,]/g, (part) => part.length === 1 ? part + ' ' : part);
  const oneLine = left + pairs.map(([key, item]) => key + plain(item)).join(', ') + right;
  if (depth > 0 && oneLine.length + indent.length <= width) return oneLine;
  return left + '\n' + pairs.map(([key, item]) => indent + key + format(item, depth + 1, width)).join(',\n')
    + '\n' + indent.slice(2) + right;
}

function run(args) {
  if (args.length > 1 || (args.length && args[0] !== '--check')) {
    throw new Error('node scripts/specs.js 또는 node scripts/specs.js --check로 실행해 줘.');
  }
  const check = args[0] === '--check';
  const perFeature = path.join(directory, 'features');
  if (!check) fs.mkdirSync(perFeature, { recursive: true });
  const differences = [];
  const errors = [];
  const outputs = [];
  for (const [name, builder] of Object.entries(builders)) {
    try {
      const data = builder();
      if (name.endsWith('.schema.json')) {
        const { description, ...schema } = data;
        outputs.push([name, format({ description, $schema: draft, ...schema }) + '\n']);
      } else {
        // 기능은 계속 늘어난다. 한 파일에 하나씩 두면 길어지지 않고, 여럿이 함께 만들어도 겹치지 않는다.
        const { features = [], ...rest } = data;
        outputs.push([name, format(rest, 0, name === 'tools.json' ? 640 : 185) + '\n'], ...features.map((f) => ['features/' + f.id + '.json', format(f) + '\n']));
      }
    } catch (error) { errors.push('specs/' + name + ' · ' + error.message); }
  }
  if (errors.length) console.error(errors.join('\n'));
  if (errors.length && !check) return 1;
  for (const [name, contents] of outputs) {
    const file = path.join(directory, name);
    if (!check) fs.writeFileSync(file, contents, 'utf8');
    else if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== contents) differences.push('specs/' + name);
  }
  for (const name of errors.length || !fs.existsSync(perFeature) ? [] : fs.readdirSync(perFeature)) {
    if (outputs.some(([made]) => made === 'features/' + name)) continue;
    if (check) differences.push('specs/features/' + name + ' (없어진 기능)'); else fs.rmSync(path.join(perFeature, name));
  }
  if (differences.length) console.error('코드와 다른 규격 파일\n' + differences.join('\n') + '\nnode scripts/specs.js로 다시 만들어 줘.');
  return errors.length || differences.length ? 1 : 0;
}

try { process.exitCode = run(process.argv.slice(2)); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
