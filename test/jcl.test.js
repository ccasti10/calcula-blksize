const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseDDs, proposeValueChange } = require('../src/jcl');

test('extrae los parámetros de una DD multilínea', () => {
  const text = '//SALIDA DD DSN=MI.DATASET,\n' +
    '// DCB=(RECFM=FB,\n// LRECL=537,\n// BLKSIZE=)\n';
  const [dd] = parseDDs(text);
  assert.equal(dd.name, 'SALIDA');
  assert.equal(dd.parameters.recfm, 'FB');
  assert.equal(dd.parameters.lrecl, '537');
  assert.equal(dd.parameters.blksize, '');
  assert.deepEqual(dd.issues, []);
  const at = text.indexOf('BLKSIZE=') + 'BLKSIZE='.length;
  assert.deepEqual(dd.blksizeValueRange, { start: at, end: at });
  assert.equal(dd.start, 0);
  assert.equal(dd.end, text.length - 1);
});

test('reconoce parámetros fuera de DCB', () => {
  const [dd] = parseDDs('//X DD DSN=A,RECFM=FB,LRECL=80,BLKSIZE=\n');
  assert.equal(dd.parameters.recfm, 'FB');
  assert.equal(dd.parameters.lrecl, '80');
  assert.equal(dd.parameters.blksize, '');
});

test('parámetro ausente es null y BLKSIZE numérico conserva su rango', () => {
  const text = '//X DD DCB=(RECFM=FB,BLKSIZE=27920)';
  const [dd] = parseDDs(text);
  assert.equal(dd.parameters.lrecl, null);
  assert.equal(dd.parameters.blksize, '27920');
  assert.equal(text.slice(dd.blksizeValueRange.start, dd.blksizeValueRange.end), '27920');
});

test('separa DD consecutivas e ignora otras sentencias', () => {
  const text = '//STEP1 EXEC PGM=IEFBR14,PARM=\'LRECL=1\'\n' +
    '//A DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=)\n' +
    '//B DD DCB=(RECFM=VB,LRECL=100,\n//         BLKSIZE=0)\n' +
    '//STEP2 EXEC PGM=X\n';
  const dds = parseDDs(text);
  assert.deepEqual(dds.map(dd => dd.name), ['A', 'B']);
  assert.equal(dds[1].parameters.blksize, '0');
  assert.ok(dds[0].end < dds[1].start);
  assert.ok(text.slice(dds[1].start, dds[1].end).endsWith('BLKSIZE=0)'));
});

test('ignora comentarios de línea y texto de comentario tras los operandos', () => {
  const text = '//* LRECL=1,BLKSIZE=\n' +
    '//A DD DSN=X,RECFM=FB,   COMENTARIO LRECL=99\n' +
    '//* comentario entre continuaciones\n' +
    '//   LRECL=80,BLKSIZE= OTRO COMENTARIO, BLKSIZE=5\n';
  const [dd] = parseDDs(text);
  assert.equal(dd.parameters.lrecl, '80');
  assert.equal(dd.parameters.blksize, '');
  assert.deepEqual(dd.issues, []);
});

test('omite datos en línea (DD * y DD DATA con DLM)', () => {
  const text = '//SYSIN DD *\n' +
    '//X DD DCB=(RECFM=FB,LRECL=1,BLKSIZE=)\n'.replace('//', '  ') +
    '/*\n' +
    '//DATOS DD DATA,DLM=$$\n' +
    '//NOES DD DCB=(RECFM=FB,LRECL=2,BLKSIZE=)\n' +
    '$$\n' +
    '//B DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=)\n';
  const names = parseDDs(text).map(dd => dd.name);
  assert.deepEqual(names, ['SYSIN', 'DATOS', 'B']);
});

test('DD * termina en la siguiente sentencia //', () => {
  const text = '//SYSIN DD *\n  DATOS\n//B DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=)\n';
  assert.deepEqual(parseDDs(text).map(dd => dd.name), ['SYSIN', 'B']);
});

test('respeta comillas con blancos y comas', () => {
  const [dd] = parseDDs("//A DD DSN='MI DS,X',LABEL=(,,,,RETPD=1),RECFM=FB,LRECL=80,BLKSIZE=\n");
  assert.equal(dd.parameters.lrecl, '80');
  assert.equal(dd.parameters.blksize, '');
});

test('marca símbolos, duplicados y referencias como incidencias', () => {
  const [sym] = parseDDs('//A DD DCB=(RECFM=FB,LRECL=&LRECL,BLKSIZE=)\n');
  assert.equal(sym.parameters.lrecl, '&LRECL');
  assert.ok(sym.issues.some(issue => /LRECL/.test(issue)));
  const [dup] = parseDDs('//A DD RECFM=FB,DCB=(RECFM=FB,LRECL=80),BLKSIZE=\n');
  assert.ok(dup.issues.some(issue => /RECFM/.test(issue)));
  const [ref] = parseDDs('//A DD DCB=*.STEP1.DD1,BLKSIZE=\n');
  assert.ok(ref.issues.some(issue => /DCB/.test(issue)));
  const [blk] = parseDDs('//A DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=&B)\n');
  assert.ok(blk.issues.some(issue => /BLKSIZE/.test(issue)));
});

test('ignora columnas 73-80', () => {
  const line = '//X DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=)'.padEnd(72) + '00010000';
  const [dd] = parseDDs(line + '\n');
  assert.equal(dd.parameters.blksize, '');
  assert.deepEqual(dd.issues, []);
});

test('continuación con números de secuencia', () => {
  const text = '//X DD DSN=A,'.padEnd(72) + '00010000\n' +
    '//   DCB=(RECFM=FB,LRECL=80,BLKSIZE=)'.padEnd(72) + '00020000\n';
  const [dd] = parseDDs(text);
  assert.equal(dd.parameters.lrecl, '80');
  assert.equal(dd.parameters.blksize, '');
});

test('calcula offsets correctos con CRLF', () => {
  const text = '//A DD DSN=X,\r\n//   DCB=(RECFM=FB,LRECL=80,BLKSIZE=)\r\n//B DD DCB=(RECFM=FB,LRECL=90,BLKSIZE=1)\r\n';
  const [a, b] = parseDDs(text);
  const at = text.indexOf('BLKSIZE=') + 8;
  assert.deepEqual(a.blksizeValueRange, { start: at, end: at });
  assert.equal(text.slice(b.blksizeValueRange.start, b.blksizeValueRange.end), '1');
  assert.equal(text[a.end], '\r');
});

test('el reemplazo cambia solo el valor cuando la línea no tiene secuencia', () => {
  const text = '//X DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=)\n';
  const [dd] = parseDDs(text);
  const result = proposeValueChange(text, dd.blksizeValueRange, '27924');
  assert.equal(result.ok, true);
  const out = text.slice(0, result.change.start) + result.change.text + text.slice(result.change.end);
  assert.equal(out, '//X DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=27924)\n');
});

test('el reemplazo conserva las columnas 72-80 consumiendo blancos', () => {
  const text = '//X DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=)'.padEnd(71) + 'X00010000\n';
  const [dd] = parseDDs(text);
  const { ok, change } = proposeValueChange(text, dd.blksizeValueRange, '27924');
  assert.equal(ok, true);
  const out = text.slice(0, change.start) + change.text + text.slice(change.end);
  assert.equal(out.indexOf('X00010000'), 71);
  assert.ok(out.startsWith('//X DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=27924) '));
});

test('el reemplazo que acorta el valor rellena para no mover las columnas 72-80', () => {
  const text = '//X DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=27920)'.padEnd(72) + '00010000\n';
  const [dd] = parseDDs(text);
  const { change } = proposeValueChange(text, dd.blksizeValueRange, '800');
  const out = text.slice(0, change.start) + change.text + text.slice(change.end);
  assert.equal(out.indexOf('00010000'), 72);
});

test('rechaza el reemplazo si el valor no cabe antes de la columna 72', () => {
  const head = '//X DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=)';
  const text = head.replace('//X DD', '//X'.padEnd(71 - head.length + 4) + 'DD') + '\n';
  assert.equal(text.indexOf('\n'), 71);
  const [dd] = parseDDs(text);
  const result = proposeValueChange(text, dd.blksizeValueRange, '27924');
  assert.equal(result.ok, false);
  assert.match(result.reason, /columna 72/);
  const withComment = '//X DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=) COMENTARIO'.padEnd(68) + 'FIN\n';
  const [dd2] = parseDDs(withComment);
  assert.equal(proposeValueChange(withComment, dd2.blksizeValueRange, '27924').ok, false);
});

// Punto 6: BLKSIZE pendientes del archivo
const { buildPendingChanges } = require('../src/jcl');
const settings20 = { marginPercent: 20 };
const applyAll = (text, changes) => [...changes].sort((a, b) => b.start - a.start)
  .reduce((out, c) => out.slice(0, c.start) + c.text + out.slice(c.end), text);

test('completa solo valores vacíos y conserva cero', () => {
  const text = '//A DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=)\n' +
    '//B DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=0)\n';
  const result = buildPendingChanges(text, settings20);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].text, '27924');
  assert.equal(result.changes[0].ddName, 'A');
});

test('calcula cada DD con sus propios parámetros y explica las omisiones', () => {
  const text = [
    '//A DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=)',
    '//B DD DSN=X,',
    '//   RECFM=FB,LRECL=80,BLKSIZE=',
    '//C DD DCB=(RECFM=VB,LRECL=537,BLKSIZE=)',
    '//D DD DCB=(LRECL=537,BLKSIZE=)',
    '//E DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=27920)',
    '//F DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=0)',
    '//G DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=&BLK)',
    '//H DD DSN=SIN.BLKSIZE,DISP=SHR',
    '//I DD DCB=(RECFM=U,LRECL=80,BLKSIZE=)',
    '//J'.padEnd(34) + 'DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=)',
    '',
  ].join('\n');
  const { changes, skipped } = buildPendingChanges(text, settings20);
  assert.deepEqual(changes.map(c => [c.ddName, c.text]), [['A', '27924'], ['B', '27920'], ['C', '541']]);
  const reasons = Object.fromEntries(skipped.map(s => [s.ddName, s.reason]));
  assert.deepEqual(Object.keys(reasons), ['D', 'E', 'F', 'G', 'H', 'I', 'J']);
  assert.match(reasons.D, /RECFM/);
  assert.match(reasons.E, /ya definido/);
  assert.match(reasons.F, /ya definido/);
  assert.match(reasons.G, /literal/);
  assert.match(reasons.H, /No tiene BLKSIZE=/);
  assert.match(reasons.I, /RECFM no soportado/);
  assert.match(reasons.J, /columna 72/);
  const out = applyAll(text, changes);
  assert.ok(out.includes('//A DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=27924)\n'));
  assert.ok(out.includes('//   RECFM=FB,LRECL=80,BLKSIZE=27920\n'));
  assert.ok(out.includes('BLKSIZE=27920)\n//F DD DCB=(RECFM=FB,LRECL=80,BLKSIZE=0)'));
});

test('funciona igual con CRLF', () => {
  const text = '//A DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=)\r\n//B DD DCB=(RECFM=FB,\r\n//   LRECL=80,BLKSIZE=)\r\n';
  const { changes } = buildPendingChanges(text, settings20);
  assert.equal(applyAll(text, changes),
    '//A DD DCB=(RECFM=FB,LRECL=537,BLKSIZE=27924)\r\n//B DD DCB=(RECFM=FB,\r\n//   LRECL=80,BLKSIZE=27920)\r\n');
});
