const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calculateDataset } = require('../src/calculator');
const { generateJCL } = require('../src/jcl-output');

const settings = { marginPercent: 20, datasetNameTemplate: 'DXXX.NW.XXXXX' };

test('genera la DD con DISP completo y DCB calculado', () => {
  const input = { lrecl: 537, recordCount: 10000, recfm: 'FB', sortAreas: 0 };
  const jcl = generateJCL(input, calculateDataset(input, settings), settings);
  assert.equal(jcl,
    '//DATASET  DD DSN=DXXX.NW.XXXXX,\n' +
    '//             DISP=(NEW,CATLG,DELETE),UNIT=SYSDA,\n' +
    '//             SPACE=(CYL,(8,2),RLSE),\n' +
    '//             DCB=(RECFM=FB,LRECL=537,BLKSIZE=27924)\n');
});

test('agrega una DD SORTWK por área', () => {
  const input = { lrecl: 80, recordCount: 1000000, recfm: 'FB', sortAreas: 2 };
  const jcl = generateJCL(input, calculateDataset(input, settings), settings);
  const lines = jcl.trimEnd().split('\n');
  assert.equal(lines[4], '//* SORTWORK ESTIMADO (2.5x DATOS / 2 AREAS)');
  assert.match(lines[5], /^\/\/SORTWK01 DD UNIT=SYSDA,SPACE=\(CYL,\(\d+\)\)$/);
  assert.match(lines[6], /^\/\/SORTWK02 DD /);
  assert.equal(lines.length, 7);
});
