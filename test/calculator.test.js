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

// Punto 1: validación y límites según docs/calculation-rules.md
const { validateInput, blocksPerTrack3390 } = require('../src/calculator');

const valid = { lrecl: '537', recordCount: '10000', recfm: 'FB', sortAreas: '0' };
function errorsFor(patch) {
  const result = validateInput({ ...valid, ...patch });
  assert.equal(result.ok, false, JSON.stringify(patch));
  return result.errors.map(error => error.field);
}

test('rechaza una longitud con texto adicional', () => {
  const result = validateInput({ lrecl: '537abc', recordCount: '1', recfm: 'FB', sortAreas: '0' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(error => error.field === 'lrecl'));
});

test('rechaza números no enteros, negativos, cero y texto', () => {
  for (const lrecl of ['', ' ', '1.5', '-1', '0', '1e3', 'abc', '0x10'])
    assert.deepEqual(errorsFor({ lrecl }), ['lrecl'], lrecl);
  for (const recordCount of ['0', '-5', '2.5', 'diez'])
    assert.deepEqual(errorsFor({ recordCount }), ['recordCount'], recordCount);
  for (const sortAreas of ['-1', '1.5', 'x', '100'])
    assert.deepEqual(errorsFor({ sortAreas }), ['sortAreas'], sortAreas);
});

test('campos opcionales vacíos toman su valor predeterminado', () => {
  const result = validateInput({ lrecl: '80', recordCount: '', recfm: 'FB', sortAreas: '' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { lrecl: 80, recordCount: 1, recfm: 'FB', sortAreas: 0 });
});

test('acepta números y espacios alrededor', () => {
  const result = validateInput({ lrecl: 80, recordCount: ' 10 ', recfm: 'fb', sortAreas: 2 });
  assert.deepEqual(result.value, { lrecl: 80, recordCount: 10, recfm: 'FB', sortAreas: 2 });
});

test('rechaza formatos no soportados por la estimación', () => {
  for (const recfm of ['U', 'F', 'V', 'FBA', '', undefined])
    assert.deepEqual(errorsFor({ recfm }), ['recfm'], String(recfm));
});

test('límites de LRECL por formato', () => {
  assert.equal(validateInput({ ...valid, lrecl: '32760' }).ok, true);
  assert.deepEqual(errorsFor({ lrecl: '32761' }), ['lrecl']);
  assert.equal(validateInput({ ...valid, recfm: 'VB', lrecl: '32756' }).ok, true);
  assert.deepEqual(errorsFor({ recfm: 'VB', lrecl: '32757' }), ['lrecl']);
  assert.deepEqual(errorsFor({ recfm: 'VBS', lrecl: '4' }), ['lrecl']);
  assert.equal(validateInput({ ...valid, recfm: 'VBS', lrecl: '5' }).ok, true);
});

test('rechaza volúmenes que exceden la precisión entera segura', () => {
  assert.deepEqual(errorsFor({ lrecl: '32760', recordCount: '9007199254740991' }), ['recordCount']);
});

test('FB en el tope de la estrategia y por encima', () => {
  const base = { recordCount: 1, recfm: 'FB', sortAreas: 0 };
  assert.equal(calculateDataset({ ...base, lrecl: 27966 }, { marginPercent: 20 }).optimalBlksize, 27966);
  for (const [lrecl, perTrack] of [[27967, 2], [32760, 1]]) {
    const r = calculateDataset({ ...base, lrecl }, { marginPercent: 20 });
    assert.equal(r.optimalBlksize, lrecl);
    assert.equal(r.recordsPerBlock, 1);
    assert.equal(r.blocksPerTrack, perTrack);
  }
});

test('VB/VBS proponen LRECL+4 y un registro por bloque', () => {
  for (const [recfm, lrecl] of [['VB', 500], ['VBS', 32756], ['VB', 27966]]) {
    const r = calculateDataset({ lrecl, recordCount: 100, recfm, sortAreas: 0 }, { marginPercent: 20 });
    assert.equal(r.optimalBlksize, lrecl + 4);
    assert.equal(r.recordsPerBlock, 1);
    assert.ok(Number.isFinite(r.cylindersWithMargin));
  }
});

test('VB usa la capacidad real del 3390 para bloques chicos', () => {
  const r = calculateDataset({ lrecl: 500, recordCount: 10000, recfm: 'VB', sortAreas: 0 }, { marginPercent: 20 });
  assert.equal(r.blocksPerTrack, 49);
  assert.equal(r.tracksNeeded, 205);
  assert.equal(r.cylindersNeeded, 14);
});

test('bloques por track coincide con la tabla de capacidad 3390', () => {
  const table = [[56664, 1], [27999, 1], [27998, 2], [18453, 2], [18452, 3], [13682, 4],
    [10796, 5], [4566, 11], [1749, 23], [1748, 24], [1647, 24], [520, 49], [226, 66], [80, 78]];
  for (const [blksize, expected] of table) assert.equal(blocksPerTrack3390(blksize), expected, String(blksize));
});

test('calculateDataset rechaza entradas inválidas en lugar de devolver NaN', () => {
  assert.throws(() => calculateDataset({ lrecl: 0, recordCount: 1, recfm: 'FB', sortAreas: 0 }, { marginPercent: 20 }));
});

test('los resultados declaran sus supuestos', () => {
  const vb = calculateDataset({ lrecl: 500, recordCount: 1, recfm: 'VB', sortAreas: 0 }, { marginPercent: 20 });
  assert.ok(vb.assumptions.some(text => /largo máximo/.test(text)));
});

test('los resultados incluyen las entradas utilizadas', () => {
  const r = calculateDataset({ lrecl: '80', recordCount: '', recfm: 'fb', sortAreas: '2' }, { marginPercent: 15 });
  assert.deepEqual(r.input, { lrecl: 80, recordCount: 1, recfm: 'FB', sortAreas: 2, marginPercent: 15 });
});
