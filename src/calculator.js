// Cálculo de BLKSIZE y espacio. Sin dependencias de VS Code para poder probarlo.
// Reglas y fuentes: docs/calculation-rules.md

const STRATEGY_MAX_BLKSIZE = 27966; // estrategia de esta herramienta, no límite de z/OS
const TRACK_CAPACITY = 56664; // bytes nominales por track 3390 (estimación de SORTWORK)
const TRACKS_PER_CYLINDER = 15;
const SORT_FACTOR = 2.5;
const PRIMARY_PERCENT = 80;
const SECONDARY_PERCENT = 20;
const MAX_SORT_AREAS = 99; // SORTWK01–SORTWK99

const FORMATS = {
  FB: { minLrecl: 1, maxLrecl: 32760 },
  FBS: { minLrecl: 1, maxLrecl: 32760 },
  VB: { minLrecl: 5, maxLrecl: 32756 },
  VBS: { minLrecl: 5, maxLrecl: 32756 },
};
const SUPPORTED_RECFMS = Object.keys(FORMATS);

// Entero decimal completo; null si el texto está vacío; NaN si no es válido.
function parseInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : NaN;
  const text = value === undefined || value === null ? '' : String(value).trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text)) return NaN;
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : NaN;
}

function validateInput(input) {
  const errors = [];
  const recfm = typeof input.recfm === 'string' ? input.recfm.trim().toUpperCase() : '';
  const format = FORMATS[recfm];
  if (!format) {
    errors.push({
      field: 'recfm',
      message: `RECFM no soportado por la estimación. Formatos admitidos: ${SUPPORTED_RECFMS.join(', ')}.`,
    });
  }

  const lrecl = parseInteger(input.lrecl);
  const minLrecl = format ? format.minLrecl : 1;
  const maxLrecl = format ? format.maxLrecl : 32760;
  if (lrecl === null || Number.isNaN(lrecl) || lrecl < minLrecl || lrecl > maxLrecl) {
    errors.push({
      field: 'lrecl',
      message: `LRECL debe ser un entero entre ${minLrecl} y ${maxLrecl}${format ? ` para ${recfm}` : ''}.`,
    });
  }

  let recordCount = parseInteger(input.recordCount);
  if (recordCount === null) recordCount = 1;
  if (Number.isNaN(recordCount) || recordCount < 1) {
    errors.push({ field: 'recordCount', message: 'La cantidad de registros debe ser un entero positivo.' });
  } else if (typeof lrecl === 'number' && recordCount * lrecl * SORT_FACTOR > Number.MAX_SAFE_INTEGER) {
    errors.push({ field: 'recordCount', message: 'La cantidad de registros es demasiado grande para estimar con precisión.' });
  }

  let sortAreas = parseInteger(input.sortAreas);
  if (sortAreas === null) sortAreas = 0;
  if (Number.isNaN(sortAreas) || sortAreas < 0 || sortAreas > MAX_SORT_AREAS) {
    errors.push({ field: 'sortAreas', message: `Las áreas de SORTWORK deben ser un entero entre 0 y ${MAX_SORT_AREAS}.` });
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, errors, value: { lrecl, recordCount, recfm, sortAreas } };
}

// Fórmula de celdas del 3390 sin claves (GX26-4577).
function blocksPerTrack3390(blksize) {
  const cells = 19 + Math.ceil((blksize + 6 * Math.ceil((blksize + 6) / 232) + 6) / 34);
  return Math.floor(1729 / cells);
}

function calculateDataset(input, settings) {
  const validation = validateInput(input);
  if (!validation.ok) {
    throw new Error(validation.errors.map(error => error.message).join(' '));
  }
  const { lrecl, recordCount, recfm, sortAreas } = validation.value;
  const marginPercent = settings.marginPercent;
  const assumptions = ['Estimación para DASD 3390 sin claves.'];

  let optimalBlksize;
  let recordsPerBlock;
  if (recfm === 'FB' || recfm === 'FBS') {
    if (lrecl <= STRATEGY_MAX_BLKSIZE) {
      recordsPerBlock = Math.floor(STRATEGY_MAX_BLKSIZE / lrecl);
    } else {
      recordsPerBlock = 1;
      assumptions.push(`LRECL mayor que ${STRATEGY_MAX_BLKSIZE}: un registro por bloque.`);
    }
    optimalBlksize = recordsPerBlock * lrecl;
  } else {
    optimalBlksize = lrecl + 4; // BDW + un registro de largo máximo (RDW incluido en LRECL)
    recordsPerBlock = 1;
    assumptions.push('VB/VBS: BLKSIZE mínimo (LRECL + 4); espacio calculado con todos los registros en su largo máximo.');
  }

  const blocksPerTrack = blocksPerTrack3390(optimalBlksize);
  const totalBlocks = Math.ceil(recordCount / recordsPerBlock);

  const totalBytes = recordCount * lrecl;
  const totalKB = (totalBytes / 1024).toFixed(2);
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);

  const tracksNeeded = Math.ceil(totalBlocks / blocksPerTrack);
  const cylindersNeeded = Math.ceil(tracksNeeded / TRACKS_PER_CYLINDER);
  // Aritmética entera sobre porcentajes para evitar errores de coma flotante.
  const cylindersWithMargin = Math.ceil((cylindersNeeded * (100 + marginPercent)) / 100);
  const primaryQty = Math.max(1, Math.ceil((cylindersWithMargin * PRIMARY_PERCENT) / 100));
  const secondaryQty = Math.max(1, Math.ceil((cylindersWithMargin * SECONDARY_PERCENT) / 100));

  let sortCylindersPerArea = 0;
  if (sortAreas > 0) {
    const sortTracks = Math.ceil((totalBytes * SORT_FACTOR) / TRACK_CAPACITY);
    sortCylindersPerArea = Math.ceil(Math.ceil(sortTracks / TRACKS_PER_CYLINDER) / sortAreas);
    assumptions.push(`SORTWORK: ${SORT_FACTOR} veces los datos repartidos en ${sortAreas} áreas (estimación bruta).`);
  }

  return {
    input: { lrecl, recordCount, recfm, sortAreas, marginPercent },
    optimalBlksize,
    recordsPerBlock,
    totalBlocks,
    blocksPerTrack,
    totalKB,
    totalMB,
    tracksNeeded,
    cylindersNeeded,
    cylindersWithMargin,
    primaryQty,
    secondaryQty,
    sortCylindersPerArea,
    assumptions,
  };
}

module.exports = {
  calculateDataset,
  validateInput,
  blocksPerTrack3390,
  parseInteger,
  SORT_FACTOR,
  SUPPORTED_RECFMS,
};
