// Revisión y aplicación de cambios sobre una versión concreta del documento.
// Recibe las operaciones de VS Code como funciones para poder probarse sin el editor.

// changes: Array<{ start, end, text }> con offsets del texto original, sin solaparse.
function applyChangesToText(text, changes) {
  const sorted = [...changes].sort((a, b) => b.start - a.start);
  let result = text;
  for (const change of sorted) {
    result = result.slice(0, change.start) + change.text + result.slice(change.end);
  }
  return result;
}

function staleReason(document, expectedVersion) {
  if (document.isClosed) return 'closed';
  if (document.version !== expectedVersion) return 'stale';
  return null;
}

// Aplica todos los cambios en una sola llamada a applyEdit si el documento no cambió.
async function applyReviewedChanges(document, expectedVersion, changes, applyEdit) {
  if (staleReason(document, expectedVersion)) return false;
  return (await applyEdit(changes)) === true;
}

// => { applied: boolean, reason: 'applied'|'cancelled'|'stale'|'closed'|'failed' }
async function reviewAndApply({ document, expectedVersion, changes, preview, showPreview, confirm, applyEdit }) {
  const before = staleReason(document, expectedVersion);
  if (before) return { applied: false, reason: before };
  if (preview) {
    await showPreview(applyChangesToText(document.getText(), changes));
    const choice = await confirm(changes.length);
    if (choice !== 'Aplicar') return { applied: false, reason: 'cancelled' };
  }
  const reason = staleReason(document, expectedVersion);
  if (reason) return { applied: false, reason };
  const applied = await applyReviewedChanges(document, expectedVersion, changes, applyEdit);
  return { applied, reason: applied ? 'applied' : 'failed' };
}

module.exports = { applyChangesToText, applyReviewedChanges, reviewAndApply };
