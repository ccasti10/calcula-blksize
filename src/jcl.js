// Reconocimiento de sentencias DD y propuestas de reemplazo de BLKSIZE.
// No es un parser completo de JCL: solo lo necesario para RECFM, LRECL y BLKSIZE.

const { calculateDataset, validateInput } = require('./calculator');

const TEXT_COLUMNS = 71; // columnas 1-71: sentencia; 72: continuación; 73-80: secuencia
const TRACKED = ['RECFM', 'LRECL', 'BLKSIZE'];

function splitLines(text) {
  const lines = [];
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf('\n', start);
    const end = nl === -1 ? text.length : nl;
    const content = text.slice(start, end).replace(/\r$/, '');
    lines.push({ start, content });
    if (nl === -1) break;
    start = nl + 1;
  }
  return lines;
}

// Copia caracteres del campo de operandos hasta el primer blanco fuera de comillas.
function scanOperands(region, p, lineStart, chars, state) {
  while (p < region.length && (state.inQuote || region[p] !== ' ')) {
    if (region[p] === "'") state.inQuote = !state.inQuote;
    chars.push({ ch: region[p], offset: lineStart + p });
    p++;
  }
  const last = chars[chars.length - 1];
  return Boolean(last && last.ch === ',' && !state.inQuote);
}

function readStatement(lines, index) {
  const first = lines[index];
  const region = first.content.slice(0, TEXT_COLUMNS);
  let p = 2;
  while (p < region.length && region[p] !== ' ') p++;
  const name = region.slice(2, p);
  while (p < region.length && region[p] === ' ') p++;
  let q = p;
  while (q < region.length && region[q] !== ' ') q++;
  const operation = region.slice(p, q);
  p = q;
  while (p < region.length && region[p] === ' ') p++;

  const chars = [];
  const issues = [];
  const state = { inQuote: false };
  let lastLine = index;
  let continues = scanOperands(region, p, first.start, chars, state);
  let j = index + 1;
  while (continues) {
    while (j < lines.length && lines[j].content.startsWith('//*')) j++;
    const next = j < lines.length ? lines[j].content.slice(0, TEXT_COLUMNS) : '';
    let k = 2;
    while (k < next.length && next[k] === ' ') k++;
    if (!next.startsWith('// ') || k >= next.length) {
      issues.push('Falta la línea de continuación después de una coma.');
      break;
    }
    lastLine = j;
    continues = scanOperands(next, k, lines[j].start, chars, state);
    j++;
  }
  if (state.inQuote) issues.push('Cadena entre comillas continuada en otra línea: sintaxis no soportada.');

  const lastContent = lines[lastLine].content;
  // Columna 72 no blanca sin coma final: la línea siguiente continúa el comentario.
  const commentContinues = !continues && lastContent.length > TEXT_COLUMNS && lastContent[TEXT_COLUMNS] !== ' ';
  return {
    name,
    operation,
    chars,
    issues,
    start: first.start,
    end: lines[lastLine].start + lastContent.length,
    nextIndex: lastLine + 1 + (commentContinues ? 1 : 0),
  };
}

// Divide [from, to) en elementos separados por comas de nivel superior.
function splitTopLevel(str, from, to) {
  const items = [];
  let depth = 0;
  let inQuote = false;
  let itemStart = from;
  for (let i = from; i < to; i++) {
    const ch = str[i];
    if (ch === "'") inQuote = !inQuote;
    else if (!inQuote && ch === '(') depth++;
    else if (!inQuote && ch === ')') depth--;
    else if (!inQuote && depth === 0 && ch === ',') {
      items.push({ start: itemStart, end: i });
      itemStart = i + 1;
    }
  }
  items.push({ start: itemStart, end: to });
  return items.filter(item => item.end > item.start);
}

const KEYWORD = /^([A-Z@#$][A-Z0-9@#$]*)=/i;

function analyzeDD(stmt) {
  const str = stmt.chars.map(c => c.ch).join('');
  const offsets = stmt.chars.map(c => c.offset);
  const issues = [...stmt.issues];
  const parameters = { recfm: null, lrecl: null, blksize: null };
  let blksizeValueRange = null;
  let inStream = null;
  let dlm = null;

  function record(param, vs, ve) {
    const key = param.toLowerCase();
    const value = str.slice(vs, ve);
    if (parameters[key] !== null) {
      issues.push(`${param} aparece más de una vez en la DD.`);
      return;
    }
    parameters[key] = value;
    const literal = param === 'RECFM' ? /^[A-Z]*$/i : /^\d*$/;
    if (!literal.test(value)) issues.push(`${param}=${value} no es un valor literal soportado.`);
    if (param === 'BLKSIZE') {
      const start = offsets[vs - 1] + 1; // posición justo después de '='
      blksizeValueRange = { start, end: ve > vs ? offsets[ve - 1] + 1 : start };
    }
  }

  const items = splitTopLevel(str, 0, str.length);
  items.forEach((item, position) => {
    const text = str.slice(item.start, item.end);
    const match = text.match(KEYWORD);
    if (!match) {
      if (position === 0 && (text === '*' || text.toUpperCase() === 'DATA')) inStream = text.toUpperCase();
      return;
    }
    const key = match[1].toUpperCase();
    const vs = item.start + match[0].length;
    if (TRACKED.includes(key)) {
      record(key, vs, item.end);
    } else if (key === 'DLM') {
      dlm = str.slice(vs, item.end).replace(/^'(.*)'$/, '$1');
    } else if (key === 'DCB') {
      if (str[vs] !== '(' || str[item.end - 1] !== ')') {
        issues.push('DCB hace referencia a otro dataset o DD: no soportado.');
        return;
      }
      for (const sub of splitTopLevel(str, vs + 1, item.end - 1)) {
        const subText = str.slice(sub.start, sub.end);
        const subMatch = subText.match(KEYWORD);
        if (!subMatch) {
          issues.push('DCB hace referencia a otro dataset o DD: no soportado.');
          continue;
        }
        const subKey = subMatch[1].toUpperCase();
        if (TRACKED.includes(subKey)) record(subKey, sub.start + subMatch[0].length, sub.end);
      }
    }
  });

  return {
    start: stmt.start,
    end: stmt.end,
    name: stmt.name,
    parameters,
    blksizeValueRange,
    issues,
    inStream: inStream && { type: inStream, dlm },
  };
}

function skipInStream(lines, index, inStream) {
  for (let i = index; i < lines.length; i++) {
    const content = lines[i].content;
    if (inStream.dlm) {
      if (content.startsWith(inStream.dlm)) return i + 1;
    } else if (content.startsWith('/*')) {
      return i + 1;
    } else if (inStream.type === '*' && content.startsWith('//')) {
      return i;
    }
  }
  return lines.length;
}

function parseDDs(text) {
  const lines = splitLines(text);
  const dds = [];
  let i = 0;
  while (i < lines.length) {
    const content = lines[i].content;
    if (!content.startsWith('//') || content.startsWith('//*') || content.trim() === '//') {
      i++;
      continue;
    }
    const stmt = readStatement(lines, i);
    i = stmt.nextIndex;
    if (stmt.operation.toUpperCase() !== 'DD') continue;
    const dd = analyzeDD(stmt);
    if (dd.inStream) i = skipInStream(lines, i, dd.inStream);
    delete dd.inStream;
    dds.push(dd);
  }
  return dds;
}

// Propone reemplazar el valor en `range` sin pasar de la columna 71 ni mover las columnas 72-80.
function proposeValueChange(text, range, newValue) {
  const lineStart = text.lastIndexOf('\n', range.start - 1) + 1;
  let lineEnd = text.indexOf('\n', range.start);
  if (lineEnd === -1) lineEnd = text.length;
  const content = text.slice(lineStart, lineEnd).replace(/\r$/, '');
  const vs = range.start - lineStart;
  const ve = range.end - lineStart;
  const region = content.slice(0, TEXT_COLUMNS);
  const tail = content.slice(TEXT_COLUMNS);

  const plain = region.slice(0, vs) + newValue + region.slice(ve);
  let newRegion = plain;
  if (newRegion.length > TEXT_COLUMNS) {
    if (newRegion.slice(TEXT_COLUMNS).trim() !== '') {
      return { ok: false, reason: 'El valor no cabe antes de la columna 72.' };
    }
    newRegion = newRegion.slice(0, TEXT_COLUMNS);
  } else if (tail) {
    newRegion = newRegion.padEnd(TEXT_COLUMNS);
  }

  if (newRegion === plain) {
    return { ok: true, change: { start: range.start, end: range.end, text: newValue } };
  }
  return {
    ok: true,
    change: { start: range.start, end: lineStart + region.length, text: newRegion.slice(vs) },
  };
}

// Pendiente = parámetro BLKSIZE= presente y vacío. Cada DD se calcula con sus
// propios LRECL y RECFM explícitos; nada se completa con valores predeterminados.
function buildPendingChanges(text, settings) {
  const changes = [];
  const skipped = [];
  for (const dd of parseDDs(text)) {
    const ddName = dd.name || '(sin nombre)';
    const skip = reason => skipped.push({ ddName, reason });
    const { recfm, lrecl, blksize } = dd.parameters;
    if (dd.issues.length) { skip(dd.issues.join(' ')); continue; }
    if (blksize === null) { skip('No tiene BLKSIZE=.'); continue; }
    if (blksize !== '') { skip(`BLKSIZE ya definido (${blksize}).`); continue; }
    const missing = [!recfm && 'RECFM', !lrecl && 'LRECL'].filter(Boolean);
    if (missing.length) { skip(`Falta ${missing.join(' y ')} explícito.`); continue; }
    const validation = validateInput({ lrecl, recordCount: 1, recfm, sortAreas: 0 });
    if (!validation.ok) { skip(validation.errors.map(error => error.message).join(' ')); continue; }
    const results = calculateDataset(validation.value, settings);
    const proposal = proposeValueChange(text, dd.blksizeValueRange, String(results.optimalBlksize));
    if (!proposal.ok) { skip(proposal.reason); continue; }
    changes.push({ ...proposal.change, ddName });
  }
  return { changes, skipped };
}

module.exports = { parseDDs, proposeValueChange, buildPendingChanges };
