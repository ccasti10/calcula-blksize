// Generación de JCL compartida por el panel y el comando de inserción.

const { SORT_FACTOR } = require('./calculator');

function generateJCL(input, results, settings) {
  let jcl =
    `//DATASET  DD DSN=${settings.datasetNameTemplate},\n` +
    '//             DISP=(NEW,CATLG,DELETE),UNIT=SYSDA,\n' +
    `//             SPACE=(CYL,(${results.primaryQty},${results.secondaryQty}),RLSE),\n` +
    `//             DCB=(RECFM=${input.recfm},LRECL=${input.lrecl},BLKSIZE=${results.optimalBlksize})\n`;

  const sortAreas = input.sortAreas || 0;
  if (sortAreas > 0) {
    jcl += `//* SORTWORK ESTIMADO (${SORT_FACTOR}x DATOS / ${sortAreas} AREAS)\n`;
    for (let i = 1; i <= sortAreas; i++) {
      const num = String(i).padStart(2, '0');
      jcl += `//SORTWK${num} DD UNIT=SYSDA,SPACE=(CYL,(${results.sortCylindersPerArea}))\n`;
    }
  }
  return jcl;
}

module.exports = { generateJCL };
