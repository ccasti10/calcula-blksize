const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolveSettings, DEFAULT_SETTINGS } = require('../src/settings');

test('sin configuración usa los valores predeterminados', () => {
  const settings = resolveSettings({});
  assert.deepEqual(
    { ...settings, warnings: undefined },
    { ...DEFAULT_SETTINGS, warnings: undefined }
  );
  assert.deepEqual(DEFAULT_SETTINGS, {
    defaultRecfm: 'FB', marginPercent: 20, sortAreas: 0,
    datasetNameTemplate: 'DXXX.NW.XXXXX', previewBeforeApply: true,
  });
  assert.deepEqual(settings.warnings, []);
});

test('acepta margen cero y valores válidos del proyecto', () => {
  const settings = resolveSettings({
    defaultRecfm: 'vb', marginPercent: 0, sortAreas: 3, datasetNameTemplate: ' PROD.APP.SALIDA ',
  });
  assert.equal(settings.defaultRecfm, 'VB');
  assert.equal(settings.marginPercent, 0);
  assert.equal(settings.sortAreas, 3);
  assert.equal(settings.datasetNameTemplate, 'PROD.APP.SALIDA');
  assert.deepEqual(settings.warnings, []);
});

test('valores inválidos vuelven al predeterminado con advertencia', () => {
  const settings = resolveSettings({
    defaultRecfm: 'U', marginPercent: -1, sortAreas: 1.5, datasetNameTemplate: 'A\nB',
  });
  assert.equal(settings.defaultRecfm, 'FB');
  assert.equal(settings.marginPercent, 20);
  assert.equal(settings.sortAreas, 0);
  assert.equal(settings.datasetNameTemplate, 'DXXX.NW.XXXXX');
  assert.equal(settings.warnings.length, 4);
  for (const bad of [Infinity, NaN, '20', null]) {
    assert.equal(resolveSettings({ marginPercent: bad }).marginPercent, 20, String(bad));
  }
  assert.equal(resolveSettings({ sortAreas: 100 }).sortAreas, 0);
  assert.equal(resolveSettings({ datasetNameTemplate: '   ' }).datasetNameTemplate, 'DXXX.NW.XXXXX');
});

test('las entradas explícitas tienen precedencia sobre la configuración', () => {
  const { withDefaults } = require('../src/settings');
  const settings = resolveSettings({ defaultRecfm: 'VB', sortAreas: 4 });
  assert.deepEqual(withDefaults({ lrecl: '80', recordCount: '', recfm: 'FB', sortAreas: '0' }, settings),
    { lrecl: '80', recordCount: '', recfm: 'FB', sortAreas: '0' });
  assert.deepEqual(withDefaults({ lrecl: '80', recordCount: '', recfm: '', sortAreas: '' }, settings),
    { lrecl: '80', recordCount: '', recfm: 'VB', sortAreas: 4 });
});

test('el margen configurado se usa en el cálculo y la plantilla en el JCL', () => {
  const { calculateDataset } = require('../src/calculator');
  const { generateJCL } = require('../src/jcl-output');
  const settings = resolveSettings({ marginPercent: 50, datasetNameTemplate: 'PROD.X' });
  const input = { lrecl: 80, recordCount: 1000000, recfm: 'FB', sortAreas: 0 };
  const results = calculateDataset(input, settings);
  assert.equal(results.cylindersWithMargin, 144);
  assert.match(generateJCL(input, results, settings), /DSN=PROD\.X,/);
});
