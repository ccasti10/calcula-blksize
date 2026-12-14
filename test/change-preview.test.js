const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applyChangesToText, applyReviewedChanges, reviewAndApply } = require('../src/change-preview');

function fakeDocument(text, version = 1) {
  return { version, isClosed: false, getText: () => text };
}
const changes = [
  { start: 4, end: 4, text: 'XX', ddName: 'A' },
  { start: 0, end: 1, text: 'Z', ddName: 'B' },
];

test('aplica los reemplazos sobre el texto sin desplazar offsets', () => {
  assert.equal(applyChangesToText('abcdefg', changes), 'ZbcdXXefg');
});

test('rechaza una versión distinta sin llamar applyEdit', async () => {
  let calls = 0;
  const ok = await applyReviewedChanges(fakeDocument('abc', 2), 1, changes, async () => { calls++; return true; });
  assert.equal(ok, false);
  assert.equal(calls, 0);
});

test('rechaza un documento cerrado', async () => {
  const doc = fakeDocument('abc');
  doc.isClosed = true;
  let calls = 0;
  assert.equal(await applyReviewedChanges(doc, 1, changes, async () => { calls++; return true; }), false);
  assert.equal(calls, 0);
});

test('aplica todo en una sola llamada y refleja el resultado de la API', async () => {
  const received = [];
  assert.equal(await applyReviewedChanges(fakeDocument('abc'), 1, changes, async c => { received.push(c); return true; }), true);
  assert.deepEqual(received, [changes]);
  assert.equal(await applyReviewedChanges(fakeDocument('abc'), 1, changes, async () => false), false);
});

function flow(overrides) {
  const log = [];
  const options = {
    document: fakeDocument('abcdefg'),
    expectedVersion: 1,
    changes,
    preview: true,
    showPreview: async text => log.push(['preview', text]),
    confirm: async () => 'Aplicar',
    applyEdit: async () => { log.push(['apply']); return true; },
    ...overrides,
  };
  return { log, run: () => reviewAndApply(options) };
}

test('Cancelar o cerrar la notificación no modifica nada', async () => {
  for (const choice of ['Cancelar', undefined]) {
    const { log, run } = flow({ confirm: async () => choice });
    assert.equal((await run()).reason, 'cancelled');
    assert.deepEqual(log, [['preview', 'ZbcdXXefg']]);
  }
});

test('una propuesta desactualizada durante la revisión no se aplica', async () => {
  const doc = fakeDocument('abcdefg');
  const { log, run } = flow({ document: doc, confirm: async () => { doc.version = 2; return 'Aplicar'; } });
  assert.equal((await run()).reason, 'stale');
  assert.equal(log.some(([kind]) => kind === 'apply'), false);
});

test('documento cerrado durante la revisión', async () => {
  const doc = fakeDocument('abcdefg');
  const { run } = flow({ document: doc, confirm: async () => { doc.isClosed = true; return 'Aplicar'; } });
  assert.equal((await run()).reason, 'closed');
});

test('fallo de aplicación se informa como no aplicado', async () => {
  const { run } = flow({ applyEdit: async () => false });
  assert.deepEqual(await run(), { applied: false, reason: 'failed' });
});

test('sin vista previa aplica directamente si la versión coincide', async () => {
  const { log, run } = flow({ preview: false, confirm: async () => assert.fail('no debe preguntar') });
  assert.deepEqual(await run(), { applied: true, reason: 'applied' });
  assert.deepEqual(log, [['apply']]);
});

test('no muestra vista previa de un documento que ya cambió', async () => {
  const { log, run } = flow({ expectedVersion: 0 });
  assert.equal((await run()).reason, 'stale');
  assert.deepEqual(log, []);
});
