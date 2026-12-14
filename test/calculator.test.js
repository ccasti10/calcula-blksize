const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calculateDataset } = require('../src/calculator');

// Valores de referencia tomados de la implementación 1.0.0 (comportamiento
// existente, no exactitud validada del modelo de espacio).

test('FB agrupa registros completos', () => {
  const r = calculateDataset(
    { lrecl: 537, recordCount: 10000, recfm: 'FB', sortAreas: 0 },
    { marginPercent: 20 }
  );
  assert.equal(r.optimalBlksize, 27924);
  assert.equal(r.recordsPerBlock, 52);
  assert.equal(r.totalBlocks, 193);
  assert.equal(r.blocksPerTrack, 2);
  assert.equal(r.tracksNeeded, 97);
  assert.equal(r.cylindersNeeded, 7);
  assert.equal(r.cylindersWithMargin, 9);
  assert.equal(r.primaryQty, 8);
  assert.equal(r.secondaryQty, 2);
});

test('FB con LRECL=80 y un registro', () => {
  const r = calculateDataset(
    { lrecl: 80, recordCount: 1, recfm: 'FB', sortAreas: 0 },
    { marginPercent: 20 }
  );
  assert.equal(r.optimalBlksize, 27920);
  assert.equal(r.recordsPerBlock, 349);
  assert.equal(r.cylindersWithMargin, 2);
  assert.equal(r.primaryQty, 2);
  assert.equal(r.secondaryQty, 1);
});

test('FBS usa el mismo bloque que FB', () => {
  const r = calculateDataset(
    { lrecl: 537, recordCount: 10000, recfm: 'FBS', sortAreas: 0 },
    { marginPercent: 20 }
  );
  assert.equal(r.optimalBlksize, 27924);
});

test('el margen se aplica sobre los cilindros mínimos', () => {
  const input = { lrecl: 80, recordCount: 1000000, recfm: 'FB', sortAreas: 0 };
  assert.equal(calculateDataset(input, { marginPercent: 20 }).cylindersWithMargin, 116);
  assert.equal(calculateDataset(input, { marginPercent: 0 }).cylindersWithMargin, 96);
});

test('SORTWORK reparte 2.5 veces los datos entre las áreas', () => {
  const r = calculateDataset(
    { lrecl: 80, recordCount: 1000000, recfm: 'FB', sortAreas: 3 },
    { marginPercent: 20 }
  );
  assert.equal(r.sortCylindersPerArea, 79);
});
