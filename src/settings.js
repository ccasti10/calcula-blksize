// Configuración `calculaBlksize.*` validada. Sin dependencias de VS Code.

const { SUPPORTED_RECFMS } = require('./calculator');

const DEFAULT_SETTINGS = Object.freeze({
  defaultRecfm: 'FB',
  marginPercent: 20,
  sortAreas: 0,
  datasetNameTemplate: 'DXXX.NW.XXXXX',
  previewBeforeApply: true,
});

// raw: valores tal como los entrega workspace.getConfiguration (undefined si faltan).
function resolveSettings(raw) {
  const settings = { ...DEFAULT_SETTINGS, warnings: [] };
  const reject = (key, value) => {
    settings.warnings.push(`calculaBlksize.${key} inválido (${JSON.stringify(value)}); se usa ${JSON.stringify(DEFAULT_SETTINGS[key])}.`);
  };

  if (raw.defaultRecfm !== undefined) {
    const recfm = typeof raw.defaultRecfm === 'string' ? raw.defaultRecfm.trim().toUpperCase() : '';
    if (SUPPORTED_RECFMS.includes(recfm)) settings.defaultRecfm = recfm;
    else reject('defaultRecfm', raw.defaultRecfm);
  }
  if (raw.marginPercent !== undefined) {
    const margin = raw.marginPercent;
    if (typeof margin === 'number' && Number.isFinite(margin) && margin >= 0) settings.marginPercent = margin;
    else reject('marginPercent', margin);
  }
  if (raw.sortAreas !== undefined) {
    const areas = raw.sortAreas;
    if (Number.isInteger(areas) && areas >= 0 && areas <= 99) settings.sortAreas = areas;
    else reject('sortAreas', areas);
  }
  if (raw.datasetNameTemplate !== undefined) {
    const template = typeof raw.datasetNameTemplate === 'string' ? raw.datasetNameTemplate.trim() : '';
    if (template && !/[\r\n]/.test(template)) settings.datasetNameTemplate = template;
    else reject('datasetNameTemplate', raw.datasetNameTemplate);
  }
  if (raw.previewBeforeApply !== undefined) {
    if (typeof raw.previewBeforeApply === 'boolean') settings.previewBeforeApply = raw.previewBeforeApply;
    else reject('previewBeforeApply', raw.previewBeforeApply);
  }
  return settings;
}

// Completa solo los campos opcionales vacíos; lo explícito se respeta.
function withDefaults(input, settings) {
  const isEmpty = value => value === undefined || value === null || String(value).trim() === '';
  return {
    ...input,
    recfm: isEmpty(input.recfm) ? settings.defaultRecfm : input.recfm,
    sortAreas: isEmpty(input.sortAreas) ? settings.sortAreas : input.sortAreas,
  };
}

module.exports = { resolveSettings, withDefaults, DEFAULT_SETTINGS };
