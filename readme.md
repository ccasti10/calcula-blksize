# Calcula BLKSIZE

Extensión para Visual Studio Code que calcula el BLKSIZE óptimo y propone
almacenamiento en cilindros para datasets MVS/z/OS.

<p align="center"><img src="docs/demo.webp" alt="Demo: Ctrl+Alt+B completa el BLKSIZE de una DD multilínea con vista previa, y el comando Completar BLKSIZE pendientes del archivo completa varias DD y explica las omitidas" width="720"></p>

## 🚀 Características

### 📊 Calculadora BLKSIZE

- ✅ Calcula BLKSIZE óptimo basado en LRECL y RECFM
- ✅ Propone almacenamiento en cilindros (CYL) con margen de seguridad
- ✅ Genera JCL listo para usar
- ✅ Interfaz visual integrada en VSCode
- ✅ Inserción rápida de BLKSIZE detectando automáticamente LRECL y RECFM de la DD completa
- ✅ Completa todos los BLKSIZE pendientes de un archivo con revisión previa
- ✅ Configuración por proyecto

## 📖 Uso

### Método 1: Panel Visual

1. Presiona `Ctrl+Shift+P` (o `Cmd+Shift+P` en Mac)
2. Escribe "COBOL: Calcula BLKSIZE y espacio en cilindros"
3. Ingresa los parámetros en el panel
4. Obtén resultados completos y JCL generado

### Método 2: Inserción Rápida (Recomendado)

1. Deja el cursor en cualquier línea de una sentencia DD con `BLKSIZE=`, aunque
   la DD ocupe varias líneas. Por ejemplo:
   ```
   //SALIDA   DD DSN=MI.DATASET,
   //            DCB=(RECFM=FB,
   //            LRECL=537,
   //            BLKSIZE=)
   ```
2. Presiona `Ctrl+Alt+B` (o `Cmd+Alt+B` en Mac)
3. El BLKSIZE se calcula con los `RECFM` y `LRECL` de esa DD y se reemplaza solo su valor
4. Solo se piden los parámetros que falten en la DD

Detalles:

- `RECFM`, `LRECL` y `BLKSIZE` se reconocen dentro de `DCB=(...)` o como parámetros
  de la DD.
- Si la DD tiene `BLKSIZE=0` (lo determina el sistema), se pide confirmación antes de
  reemplazarlo.
- No se modifica la DD si tiene parámetros simbólicos (`&VAR`), repetidos o una
  referencia `DCB=*.` / `DCB=dataset`, ni si el valor no cabe antes de la columna 72.
  Las columnas 73–80 (secuencia) se conservan.
- Si la selección abarca varias DD, el comando lo indica en lugar de elegir una.
- Con el cursor fuera de una DD, el comando pide los datos e inserta un JCL nuevo.

### Método 3: Completar BLKSIZE pendientes del archivo

1. Abre el JCL y ejecuta "COBOL: Completar BLKSIZE pendientes del archivo" desde
   `Ctrl+Shift+P` (no tiene atajo).
2. Se calculan todas las DD con `BLKSIZE=` vacío, cada una con sus propios `RECFM`
   y `LRECL`.
3. Revisa la vista de diferencias y elige **Aplicar** o **Cancelar**.

Solo se completa `BLKSIZE=` sin valor. Se conservan los BLKSIZE ya definidos,
incluidos `BLKSIZE=0` y los simbólicos. Se omiten, con su motivo en la salida
"Calcula BLKSIZE", las DD sin `BLKSIZE=`, sin `RECFM` o `LRECL` explícitos (no se
usa `defaultRecfm`), con parámetros no soportados o cuyo valor no cabe antes de la
columna 72. No se agregan parámetros ni estructuras `DCB` nuevas.

### Revisión antes de aplicar

Antes de cambiar una DD se abre una vista de diferencias entre el archivo y la
propuesta, y una notificación con **Aplicar** y **Cancelar**. Cerrar la
notificación equivale a Cancelar. Si el documento cambia mientras revisas, la
propuesta se descarta y hay que volver a ejecutar el comando. Todos los cambios
se aplican en una sola edición, así que **Deshacer** los revierte juntos.

Para el comando individual se puede desactivar con
`"calculaBlksize.previewBeforeApply": false`. El procesamiento de todo el archivo
siempre pide revisión.

### Resultados del panel

El panel muestra el detalle del cálculo (entradas usadas, registros y bloques,
tracks, cilindros antes y después del margen, primario/secundario y SORTWORK) y
los supuestos de la estimación. Si cambias una entrada, los resultados se ocultan
hasta volver a calcular.

## ⚙️ Configuración por proyecto

Los valores habituales se pueden definir por usuario, workspace o carpeta en
`.vscode/settings.json`. En un workspace con varias carpetas, cada documento usa
la configuración de su carpeta.

```json
{
  "calculaBlksize.defaultRecfm": "FB",
  "calculaBlksize.marginPercent": 20,
  "calculaBlksize.sortAreas": 0,
  "calculaBlksize.datasetNameTemplate": "DXXX.NW.XXXXX"
}
```

| Ajuste | Predeterminado | Uso |
| --- | --- | --- |
| `defaultRecfm` | `FB` | RECFM inicial del panel y primera opción al pedir el formato. |
| `marginPercent` | `20` | Margen (%) sobre los cilindros estimados. |
| `sortAreas` | `0` | Áreas SORTWORK iniciales en el panel y en el JCL generado (0–99). |
| `datasetNameTemplate` | `DXXX.NW.XXXXX` | DSN del JCL generado. |
| `previewBeforeApply` | `true` | Revisar en una vista de diferencias antes de cambiar una DD. |

Los valores escritos en el panel, en los cuadros de entrada o en el JCL siempre
tienen prioridad sobre la configuración. Un ajuste inválido se ignora con una
advertencia y se usa su valor predeterminado.

## ⌨️ Atajos de Teclado

- `Ctrl+Alt+B` / `Cmd+Alt+B`: Insertar/Calcular BLKSIZE
- "Completar BLKSIZE pendientes del archivo" no tiene atajo; se ejecuta desde la paleta de comandos.

## 📋 Requisitos

- Visual Studio Code 1.60.0 o superior

## 🛠️ Instalación

1. Descarga el archivo `.vsix` desde las releases
2. En VS Code, ve a Extensiones → `...` → "Install from VSIX..."
3. Selecciona el archivo descargado

## 📝 Notas Técnicas

- **BLKSIZE**: Estimado para DASD 3390. En FB/FBS se usa la mayor cantidad de registros
  completos que caben en 27966 bytes (tope de la estrategia de esta herramienta, no un límite
  de z/OS; el máximo en DASD es 32760). Si LRECL supera 27966, se usa un registro por bloque.
  En VB/VBS se propone LRECL+4.
- **Formatos admitidos**: FB, FBS (LRECL 1–32760), VB y VBS (LRECL 5–32756). Otros formatos se
  rechazan porque la estimación no los modela.
- **Bloques por track**: fórmula del 3390 sin claves. Detalle y fuentes en
  [docs/calculation-rules.md](docs/calculation-rules.md).
- **Cilindros**: Se incluye RLSE para liberar espacio no utilizado
- **Primary/Secondary**: Calculados con distribución 80/20

## 👨‍💻 Desarrollado por

**Christian Castillo (CCASTI10)** - Versión 1.1.0

## 📄 Licencia

MIT
