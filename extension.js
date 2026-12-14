const vscode = require("vscode");
const {
  calculateDataset,
  validateInput,
  SUPPORTED_RECFMS,
} = require("./src/calculator");
const { generateJCL } = require("./src/jcl-output");
const {
  parseDDs,
  proposeValueChange,
  buildPendingChanges,
} = require("./src/jcl");
const { resolveSettings, withDefaults } = require("./src/settings");
const { reviewAndApply } = require("./src/change-preview");

const PREVIEW_SCHEME = "calcula-blksize-preview";
const previewContents = new Map();
let previewCounter = 0;

const REVIEW_MESSAGES = {
  cancelled: "Cambios cancelados. No se modificó el documento.",
  stale:
    "El documento cambió desde que se calculó la propuesta. Vuelve a ejecutar el comando.",
  closed: "El documento se cerró antes de aplicar los cambios.",
  failed: "VS Code no aplicó los cambios.",
};

// Muestra la propuesta en una vista de diferencias (documento virtual) y aplica
// todos los cambios en una sola edición solo si el usuario elige Aplicar.
async function reviewAndApplyInEditor(document, expectedVersion, changes, preview) {
  const fileName = (document.uri.path || "documento").split("/").pop();
  const result = await reviewAndApply({
    document,
    expectedVersion,
    changes,
    preview,
    showPreview: async (proposedText) => {
      previewCounter++;
      const uri = vscode.Uri.parse(
        `${PREVIEW_SCHEME}:/propuesta-${previewCounter}/${fileName}`
      );
      previewContents.set(uri.toString(), proposedText);
      await vscode.commands.executeCommand(
        "vscode.diff",
        document.uri,
        uri,
        `${fileName} ↔ BLKSIZE propuesto`
      );
    },
    // No modal: el usuario debe poder recorrer la vista de diferencias.
    confirm: (count) =>
      vscode.window.showInformationMessage(
        `Revisa ${count === 1 ? "el cambio propuesto" : `los ${count} cambios propuestos`} en la vista de diferencias.`,
        "Aplicar",
        "Cancelar"
      ),
    applyEdit: (toApply) => {
      const edit = new vscode.WorkspaceEdit();
      for (const change of toApply) {
        edit.replace(
          document.uri,
          new vscode.Range(
            document.positionAt(change.start),
            document.positionAt(change.end)
          ),
          change.text
        );
      }
      return vscode.workspace.applyEdit(edit);
    },
  });
  if (!result.applied) {
    const show =
      result.reason === "cancelled"
        ? vscode.window.showInformationMessage
        : vscode.window.showWarningMessage;
    show(REVIEW_MESSAGES[result.reason]);
  }
  return result.applied;
}

// Lee calculaBlksize.* respetando la carpeta del documento en workspaces múltiples.
function readSettings(uri) {
  const config = vscode.workspace.getConfiguration("calculaBlksize", uri);
  const keys = [
    "defaultRecfm",
    "marginPercent",
    "sortAreas",
    "datasetNameTemplate",
    "previewBeforeApply",
  ];
  const raw = {};
  for (const key of keys) raw[key] = config.get(key);
  const settings = resolveSettings(raw);
  for (const warning of settings.warnings) vscode.window.showWarningMessage(warning);
  return settings;
}

// Validador de un campo para showInputBox, con las mismas reglas del cálculo.
function fieldValidator(field) {
  return (text) => {
    const base = { lrecl: "80", recordCount: "", recfm: "", sortAreas: "" };
    const result = validateInput({ ...base, [field]: text });
    const error = result.errors.find((e) => e.field === field);
    return error ? error.message : null;
  };
}

function askLrecl() {
  return vscode.window.showInputBox({
    prompt: "Ingresa el LRECL (largo del registro)",
    placeHolder: "80",
    validateInput: fieldValidator("lrecl"),
  });
}

function askRecfm(defaultRecfm) {
  const options = [
    defaultRecfm,
    ...SUPPORTED_RECFMS.filter((recfm) => recfm !== defaultRecfm),
  ];
  return vscode.window.showQuickPick(options, {
    placeHolder: "Selecciona el formato de registro (RECFM)",
  });
}

// Valida todas las entradas; si fallan, informa y devuelve null sin editar.
function validateOrReport(input) {
  const result = validateInput(input);
  if (!result.ok) {
    vscode.window.showErrorMessage(
      "No se modificó el documento: " +
        result.errors.map((e) => e.message).join(" ")
    );
    return null;
  }
  return result.value;
}

// Completa BLKSIZE en la DD bajo el cursor. Devuelve false si no hay DD ni
// BLKSIZE= en la posición, para que el comando genere JCL nuevo.
async function completeBlksizeAtCursor(editor, settings) {
  const document = editor.document;
  const version = document.version;
  const text = document.getText();
  const selStart = document.offsetAt(editor.selection.start);
  const selEnd = document.offsetAt(editor.selection.end);
  const touched = parseDDs(text).filter(
    (dd) => dd.start <= selEnd && dd.end >= selStart
  );

  if (touched.length > 1) {
    vscode.window.showWarningMessage(
      "La selección abarca varias DD. Deja el cursor en una sola DD o usa " +
        "\"Completar BLKSIZE pendientes del archivo\"."
    );
    return true;
  }
  const dd = touched[0];
  if (!dd) {
    const lineText = document.lineAt(editor.selection.active.line).text;
    const selectedText = document.getText(editor.selection);
    if (/BLKSIZE\s*=/i.test(lineText) || /BLKSIZE\s*=/i.test(selectedText)) {
      vscode.window.showWarningMessage(
        "No se reconoció una sentencia DD en esta posición. No se modificó el documento."
      );
      return true;
    }
    return false;
  }

  const label = dd.name || "(sin nombre)";
  if (dd.issues.length) {
    vscode.window.showErrorMessage(
      `DD ${label}: ${dd.issues.join(" ")} No se modificó el documento.`
    );
    return true;
  }
  if (dd.parameters.blksize === null) {
    vscode.window.showWarningMessage(
      `La DD ${label} no tiene BLKSIZE=. Agrégalo para calcularlo en esta DD.`
    );
    return true;
  }
  if (dd.parameters.blksize === "0") {
    const choice = await vscode.window.showWarningMessage(
      `La DD ${label} tiene BLKSIZE=0 (lo determina el sistema). ¿Reemplazarlo por el valor calculado?`,
      { modal: true },
      "Reemplazar"
    );
    if (choice !== "Reemplazar") return true;
  }

  // Pedir solo lo que falta en la DD.
  const lrecl = dd.parameters.lrecl || (await askLrecl());
  if (lrecl === undefined) return true;
  const recfm = dd.parameters.recfm || (await askRecfm(settings.defaultRecfm));
  if (!recfm) return true;

  const input = validateOrReport({ lrecl, recordCount: 1, recfm, sortAreas: 0 });
  if (!input) return true;
  const results = calculateDataset(input, settings);
  const proposal = proposeValueChange(
    text,
    dd.blksizeValueRange,
    String(results.optimalBlksize)
  );
  if (!proposal.ok) {
    vscode.window.showErrorMessage(
      `DD ${label}: ${proposal.reason} No se modificó el documento.`
    );
    return true;
  }
  const applied = await reviewAndApplyInEditor(
    document,
    version,
    [{ ...proposal.change, ddName: label }],
    settings.previewBeforeApply
  );
  if (applied) {
    vscode.window.showInformationMessage(
      `BLKSIZE calculado e insertado en ${label}: ${results.optimalBlksize}`
    );
  }
  return true;
}

function activate(context) {
  console.log("Calcula BLKSIZE: Activating extension...");

  try {
    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, {
        provideTextDocumentContent: (uri) =>
          previewContents.get(uri.toString()) || "",
      })
    );

    // Comando principal: Calcular BLKSIZE
    let calculateCommand = vscode.commands.registerCommand(
      "cobol-blksize.calculate",
      async function () {
        const panel = vscode.window.createWebviewPanel(
          "cobolcalculablksize",
          "Calculadora BLKSIZE",
          vscode.ViewColumn.Two,
          {
            enableScripts: true,
          }
        );

        const settingsUri = vscode.window.activeTextEditor
          ? vscode.window.activeTextEditor.document.uri
          : undefined;
        panel.webview.html = getWebviewContent(readSettings(settingsUri));

        let lastJcl = null;

        // El cálculo se hace en el host para compartir una sola implementación.
        panel.webview.onDidReceiveMessage(
          async (message) => {
            switch (message.command) {
              case "calculate": {
                const settings = readSettings(settingsUri);
                const data = message.data || {};
                const validation = validateInput(
                  withDefaults(
                    {
                      lrecl: data.lrecl,
                      recordCount: data.recordCount,
                      recfm: data.recfm,
                      sortAreas: data.sortAreas,
                    },
                    settings
                  )
                );
                if (!validation.ok) {
                  lastJcl = null;
                  panel.webview.postMessage({ command: "errors", errors: validation.errors });
                  return;
                }
                const input = validation.value;
                const results = calculateDataset(input, settings);
                lastJcl = generateJCL(input, results, settings);
                panel.webview.postMessage({
                  command: "results",
                  input,
                  results,
                  jcl: lastJcl,
                  marginPercent: settings.marginPercent,
                });
                vscode.window.showInformationMessage(
                  `BLKSIZE: ${results.optimalBlksize} | Cilindros: ${results.cylindersWithMargin}`
                );
                return;
              }
              case "invalidate":
                lastJcl = null;
                return;
              case "copyJCL":
                if (!lastJcl) {
                  vscode.window.showWarningMessage("Primero calcula los parámetros");
                  return;
                }
                await vscode.env.clipboard.writeText(lastJcl);
                vscode.window.showInformationMessage(
                  "JCL copiado al portapapeles"
                );
                return;
            }
          },
          undefined,
          context.subscriptions
        );
      }
    );

    // Comando: Insertar JCL con input rápido
    let insertJCLCommand = vscode.commands.registerCommand(
      "cobol-blksize.insertJCL",
      async function () {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          return;
        }

        const settings = readSettings(editor.document.uri);
        if (await completeBlksizeAtCursor(editor, settings)) return;

        // === Fuera de una DD: insertar JCL completo ===
        const position = editor.selection.active;
        const lreclInput = await askLrecl();
        if (lreclInput === undefined) return;

        const numRecords = await vscode.window.showInputBox({
          prompt:
            "Ingresa la cantidad de registros estimada (opcional, default: 1)",
          placeHolder: "10000",
          validateInput: fieldValidator("recordCount"),
        });
        if (numRecords === undefined) return; // cancelado

        const recfm = await askRecfm(settings.defaultRecfm);
        if (!recfm) return;

        const input = validateOrReport({
          lrecl: lreclInput,
          recordCount: numRecords,
          recfm,
          sortAreas: settings.sortAreas,
        });
        if (!input) return;
        const results = calculateDataset(input, settings);
        const jcl = generateJCL(input, results, settings);

        await editor.edit((editBuilder) => {
          editBuilder.insert(position, jcl);
        });

        vscode.window.showInformationMessage(
          `JCL insertado - BLKSIZE: ${results.optimalBlksize}, CYL: (${results.primaryQty},${results.secondaryQty})`
        );
      }
    );

    // Comando: completar todos los BLKSIZE= vacíos del archivo, con revisión.
    const output = vscode.window.createOutputChannel("Calcula BLKSIZE");
    const completePendingCommand = vscode.commands.registerCommand(
      "cobol-blksize.completePending",
      async function () {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          vscode.window.showWarningMessage("Abre un archivo JCL para completar sus BLKSIZE.");
          return;
        }
        const document = editor.document;
        const version = document.version;
        const settings = readSettings(document.uri);
        const { changes, skipped } = buildPendingChanges(document.getText(), settings);

        output.clear();
        if (skipped.length) {
          output.appendLine(`DD omitidas (${skipped.length}):`);
          for (const item of skipped) output.appendLine(`  ${item.ddName}: ${item.reason}`);
        }
        const omitted = skipped.length
          ? ` ${skipped.length} DD omitidas (detalle en la salida "Calcula BLKSIZE").`
          : "";
        if (!changes.length) {
          vscode.window.showInformationMessage(`No hay BLKSIZE pendientes.${omitted}`);
          if (skipped.length) output.show(true);
          return;
        }
        if (skipped.length) output.show(true);
        const applied = await reviewAndApplyInEditor(document, version, changes, true);
        if (applied) {
          vscode.window.showInformationMessage(
            `Se completaron ${changes.length} BLKSIZE (${changes.map((c) => c.ddName).join(", ")}).${omitted}`
          );
        }
      }
    );

    context.subscriptions.push(calculateCommand);
    context.subscriptions.push(insertJCLCommand);
    context.subscriptions.push(completePendingCommand, output);

    console.log("Calcula BLKSIZE: Activation successful.");
  } catch (error) {
    console.error("Calcula BLKSIZE: Activation FAILED", error);
    vscode.window.showErrorMessage(
      `Error activando extensión Calcula BLKSIZE: ${error.message}`
    );
  }
}

function getWebviewContent(settings) {
  const recfmOptions = [
    ["FB", "FB - Fixed Block"],
    ["FBS", "FBS - Fixed Block Standard"],
    ["VB", "VB - Variable Block"],
    ["VBS", "VBS - Variable Block Spanned"],
  ]
    .map(
      ([value, label]) =>
        `<option value="${value}"${value === settings.defaultRecfm ? " selected" : ""}>${label}</option>`
    )
    .join("\n                ");
  return `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Calculadora de BLKSIZE</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            padding: 20px;
            line-height: 1.6;
        }
        .container {
            max-width: 800px;
            margin: 0 auto;
        }
        h1 {
            color: var(--vscode-foreground);
            border-bottom: 2px solid var(--vscode-textLink-foreground);
            padding-bottom: 10px;
        }
        .input-group {
            margin-bottom: 15px;
        }
        label {
            display: block;
            margin-bottom: 5px;
            font-weight: bold;
        }
        input, select {
            width: 100%;
            padding: 8px;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            border-radius: 2px;
        }
        button {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 10px 20px;
            cursor: pointer;
            border-radius: 2px;
            font-size: 14px;
            margin-right: 10px;
        }
        button:hover {
            background: var(--vscode-button-hoverBackground);
        }
        .results {
            margin-top: 30px;
            display: none;
        }
        .result-section {
            background: var(--vscode-editor-inactiveSelectionBackground);
            padding: 15px;
            margin-bottom: 15px;
            border-radius: 4px;
            border-left: 4px solid var(--vscode-textLink-foreground);
        }
        .result-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 15px;
            margin-top: 10px;
        }
        .result-item {
            background: var(--vscode-editor-background);
            padding: 10px;
            border-radius: 4px;
        }
        .result-label {
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
        }
        .result-value {
            font-size: 20px;
            font-weight: bold;
            color: var(--vscode-textLink-foreground);
        }
        pre {
            background: var(--vscode-textCodeBlock-background);
            padding: 15px;
            border-radius: 4px;
            overflow-x: auto;
        }
        table.detail {
            border-collapse: collapse;
            width: 100%;
        }
        table.detail th, table.detail td {
            text-align: left;
            padding: 4px 8px;
            border-bottom: 1px solid var(--vscode-editorWidget-border, transparent);
        }
        .field-error {
            color: var(--vscode-errorForeground);
            font-size: 12px;
            margin-top: 4px;
        }
        .note {
            background: var(--vscode-inputValidation-infoBackground);
            border: 1px solid var(--vscode-inputValidation-infoBorder);
            padding: 10px;
            border-radius: 4px;
            margin-top: 10px;
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>🧮 Calculo BLKSIZE y Espacio // BECH-CCASTI10 </h1>

        <div class="input-group">
            <label for="lrecl">LRECL (Largo del Registro):</label>
            <input type="number" id="lrecl" placeholder="Ej: 80, 133, 500">
            <div class="field-error" id="error-lrecl" role="alert"></div>
        </div>

        <div class="input-group">
            <label for="numRecords">Cantidad de Registros (opcional, default: 1):</label>
            <input type="number" id="numRecords" placeholder="Ej: 10000, 1000000 (opcional)">
            <div class="field-error" id="error-numRecords" role="alert"></div>
        </div>

        <div class="input-group">
            <label for="recfm">RECFM (Formato):</label>
            <select id="recfm">
                ${recfmOptions}
            </select>
            <div class="field-error" id="error-recfm" role="alert"></div>
        </div>

        <div class="input-group">
            <label for="sortAreas">Cantidad de áreas de SortWork (Default: ${settings.sortAreas}):</label>
            <input type="number" id="sortAreas" placeholder="Ej: 3" value="${settings.sortAreas}">
            <div class="field-error" id="error-sortAreas" role="alert"></div>
            <div style="font-size: 11px; margin-top: 5px; color: var(--vscode-descriptionForeground);">
                * Se calcula con 150% de espacio adicional (2.5x total)
            </div>
        </div>

        <button onclick="calculate()">Calcular</button>
        <button onclick="copyJCL()">Copiar JCL</button>
        <div class="field-error" id="error-general" role="alert"></div>

        <div id="results" class="results">
            <div class="result-section">
                <h2>📊 Parámetros Óptimos de Dataset</h2>
                <div class="result-grid">
                    <div class="result-item">
                        <div class="result-label">BLKSIZE Óptimo</div>
                        <div class="result-value" id="blksize">-</div>
                    </div>
                    <div class="result-item">
                        <div class="result-label">Registros/Bloque</div>
                        <div class="result-value" id="recsPerBlock">-</div>
                    </div>
                    <div class="result-item">
                        <div class="result-label">Bloques/Track</div>
                        <div class="result-value" id="blocksPerTrack">-</div>
                    </div>
                </div>
            </div>

            <div class="result-section">
                <h2>💾 Requerimientos de Almacenamiento</h2>
                <div class="result-grid">
                    <div class="result-item">
                        <div class="result-label">Espacio Total</div>
                        <div class="result-value" id="totalSpace">-</div>
                    </div>
                    <div class="result-item">
                        <div class="result-label">Tracks Necesarios</div>
                        <div class="result-value" id="tracks">-</div>
                    </div>
                    <div class="result-item">
                        <div class="result-label">Cilindros Mínimos</div>
                        <div class="result-value" id="cylinders">-</div>
                    </div>
                    <div class="result-item">
                        <div class="result-label" id="marginLabel">Con Margen</div>
                        <div class="result-value" id="cylindersMargin">-</div>
                    </div>
                </div>
            </div>

            <div class="result-section">
                <h2>🔎 Detalle del cálculo (estimación)</h2>
                <table class="detail">
                    <tbody id="detailRows"></tbody>
                </table>
                <h3>Supuestos</h3>
                <ul id="assumptions"></ul>
            </div>

            <div class="result-section">
                <h2>📝 JCL Sugerido</h2>
                <pre id="jclOutput"></pre>
                <div class="note">
                    <strong>💡 Notas:</strong>
                    <ul>
                        <li>BLKSIZE estimado para DASD 3390. En FB/FBS se usa un tope de 27966 (estrategia de la herramienta; el máximo de z/OS en DASD es 32760). En VB/VBS se propone LRECL+4.</li>
                        <li>Se incluye RLSE para liberar espacio no utilizado</li>
                        <li>Primary/Secondary calculados con distribución 80/20 sobre la cantidad con margen</li>
                        <li>SortWork calculado como: (Bytes Datos * 2.5) / Áreas</li>
                    </ul>
                </div>
            </div>
        </div>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        let currentResults = null;

        const FIELD_IDS = { lrecl: 'lrecl', recordCount: 'numRecords', recfm: 'recfm', sortAreas: 'sortAreas' };

        function clearErrors() {
            document.querySelectorAll('.field-error').forEach(el => { el.textContent = ''; });
        }

        function showErrors(errors) {
            clearErrors();
            for (const error of errors) {
                const el = document.getElementById('error-' + (FIELD_IDS[error.field] || 'general'));
                el.textContent += (el.textContent ? ' ' : '') + error.message;
            }
        }

        function calculate() {
            clearErrors();
            vscode.postMessage({
                command: 'calculate',
                data: {
                    lrecl: document.getElementById('lrecl').value,
                    recordCount: document.getElementById('numRecords').value,
                    recfm: document.getElementById('recfm').value,
                    sortAreas: document.getElementById('sortAreas').value
                }
            });
        }

        window.addEventListener('message', event => {
            const message = event.data;
            if (message.command === 'results') {
                currentResults = message.results;
                displayResults(message.results, message.jcl);
                document.getElementById('marginLabel').textContent = 'Con Margen (' + message.marginPercent + '%)';
            } else if (message.command === 'errors') {
                currentResults = null;
                document.getElementById('results').style.display = 'none';
                showErrors(message.errors);
            }
        });

        function displayResults(results, jcl) {
            document.getElementById('results').style.display = 'block';
            document.getElementById('blksize').textContent = results.optimalBlksize;
            document.getElementById('recsPerBlock').textContent = results.recordsPerBlock;
            document.getElementById('blocksPerTrack').textContent = results.blocksPerTrack;
            document.getElementById('totalSpace').textContent = results.totalMB + ' MB';
            document.getElementById('tracks').textContent = results.tracksNeeded;
            document.getElementById('cylinders').textContent = results.cylindersNeeded;
            document.getElementById('cylindersMargin').textContent = results.cylindersWithMargin;
            document.getElementById('jclOutput').textContent = jcl;

            const i = results.input;
            const rows = [
                ['Entradas', 'LRECL=' + i.lrecl + ', RECFM=' + i.recfm + ', registros=' + i.recordCount],
                ['BLKSIZE propuesto', results.optimalBlksize],
                ['Registros por bloque', results.recordsPerBlock],
                ['Bloques totales', results.totalBlocks],
                ['Bloques por track (3390)', results.blocksPerTrack],
                ['Tracks necesarios', results.tracksNeeded],
                ['Cilindros antes del margen', results.cylindersNeeded],
                ['Margen aplicado', i.marginPercent + '%'],
                ['Cilindros con margen', results.cylindersWithMargin],
                ['Primario / secundario (80/20)', results.primaryQty + ' / ' + results.secondaryQty],
            ];
            if (i.sortAreas > 0) {
                rows.push(['SORTWORK por área', results.sortCylindersPerArea + ' cil. x ' + i.sortAreas + ' áreas']);
            }
            const body = document.getElementById('detailRows');
            body.replaceChildren(...rows.map(([label, value]) => {
                const tr = document.createElement('tr');
                const th = document.createElement('th');
                const td = document.createElement('td');
                th.textContent = label;
                td.textContent = String(value);
                tr.append(th, td);
                return tr;
            }));
            const list = document.getElementById('assumptions');
            list.replaceChildren(...results.assumptions.map(text => {
                const li = document.createElement('li');
                li.textContent = text;
                return li;
            }));
        }

        // Cambiar una entrada invalida los resultados visibles hasta volver a calcular.
        for (const id of ['lrecl', 'numRecords', 'recfm', 'sortAreas']) {
            document.getElementById(id).addEventListener('input', () => {
                if (!currentResults) return;
                currentResults = null;
                document.getElementById('results').style.display = 'none';
                vscode.postMessage({ command: 'invalidate' });
            });
        }

        function copyJCL() {
            if (!currentResults) {
                showErrors([{ field: 'general', message: 'Primero calcula los parámetros' }]);
                return;
            }
            vscode.postMessage({ command: 'copyJCL' });
        }
    </script>
</body>
</html>`;
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
