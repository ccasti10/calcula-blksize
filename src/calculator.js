// Cálculo de BLKSIZE y espacio. Sin dependencias de VS Code para poder probarlo.

const STRATEGY_MAX_BLKSIZE = 27966; // estrategia de esta herramienta, no límite de z/OS
const TRACK_CAPACITY = 56664; // bytes por track 3390
const BLOCK_OVERHEAD = 12; // aproximación usada para bloques por track
const TRACKS_PER_CYLINDER = 15;
const SORT_FACTOR = 2.5;
const PRIMARY_PERCENT = 80;
const SECONDARY_PERCENT = 20;

function calculateDataset(input, settings) {
  const { lrecl, recordCount, recfm } = input;
  const sortAreas = input.sortAreas || 0;
  const marginPercent = settings.marginPercent;

  let optimalBlksize;
  if (recfm === 'FB' || recfm === 'FBS') {
    optimalBlksize = Math.floor(STRATEGY_MAX_BLKSIZE / lrecl) * lrecl;
  } else {
    optimalBlksize = Math.min(lrecl + 4, STRATEGY_MAX_BLKSIZE);
  }
  const blocksPerTrack = Math.floor(TRACK_CAPACITY / (optimalBlksize + BLOCK_OVERHEAD));

  const recordsPerBlock = Math.floor(optimalBlksize / lrecl);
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
  }

  return {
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
    assumptions: [],
  };
}

module.exports = { calculateDataset, SORT_FACTOR };
