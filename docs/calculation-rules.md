# Reglas de cálculo de Calcula BLKSIZE

Este documento registra las reglas que aplica la extensión, sus fuentes y las
decisiones tomadas donde la documentación permite más de una opción. Todos los
resultados son **estimaciones para DASD 3390**, no la asignación real que haga
z/OS ni SMS.

## Fuentes

- IBM, *z/OS DFSMS Access Method Services Commands*: en DASD el BLKSIZE
  máximo es 32760; en FB el BLKSIZE debe ser múltiplo de LRECL; en VB cada
  bloque reserva 4 bytes para el BDW y cada registro incluye 4 bytes de RDW
  dentro de LRECL; LRECL no puede superar BLKSIZE salvo registros spanned.
  <https://www.ibm.com/docs/en/SSLTBW_2.4.0/pdf/idai200_v2r4.pdf>
- IBM, *Using recommended block sizes for z/OS data sets*: para la mayoría de
  los datasets IBM recomienda el BLKSIZE determinado por el sistema
  (`BLKSIZE=0`).
  <https://www.ibm.com/docs/en/zos/2.3.0?topic=performance-using-recommended-block-sizes-zos-data-sets>
- IBM, *z/OS DFSMShsm Implementation and Customization Guide*: la media pista
  de un 3390 es 27998 bytes.
  <https://publibz.boulder.ibm.com/epubs/pdf/dgt3i410.pdf>
- IBM GX26-4577, *3390 Reference Summary* (fórmula de celdas por registro),
  citada en IBM-MAIN
  (<https://groups.google.com/g/bit.listserv.ibm-main/c/fnDXLHm6IWs>), y la
  tabla de capacidad 3390 sin claves de Legac-e Education
  (<http://www.legac-e.co.uk/JCLdocs/CAP3390.pdf>).

## Bloques por track (3390, sin claves)

```
celdas = 19 + ceil((B + 6 * ceil((B + 6) / 232) + 6) / 34)
bloques por track = floor(1729 / celdas)
```

`B` es el BLKSIZE. Se verificó contra las 126 cotas de la tabla de capacidad.
La única diferencia es 985: la tabla lo incluye en dos filas (34 y 35) y la
fórmula da 34. Reemplaza la aproximación anterior `floor(56664 / (B + 12))`,
que sobrestimaba la capacidad con bloques chicos (por ejemplo, 109 bloques de
504 bytes por track en lugar de 49).

## Formatos admitidos

| RECFM | LRECL admitido | BLKSIZE propuesto | Registros por bloque |
| --- | --- | --- | --- |
| FB, FBS | 1–32760 | Si LRECL ≤ 27966: `floor(27966 / LRECL) * LRECL`. Si no: `LRECL`. | `BLKSIZE / LRECL` |
| VB, VBS | 5–32756 | `LRECL + 4` | 1 |

Decisiones:

- **27966 es el tope de la estrategia de esta herramienta**, no un límite de
  z/OS. La media pista del 3390 es 27998 y el máximo en DASD es 32760. Se
  conserva 27966 para no cambiar los BLKSIZE que la extensión ya proponía.
- **FB con LRECL mayor que 27966**: un bloque por registro (`BLKSIZE=LRECL`),
  válido porque es múltiplo de LRECL y no supera 32760.
- **VB/VBS**: se mantiene `LRECL + 4` (el mínimo válido: BDW + un registro de
  largo máximo) por decisión del usuario. No es el BLKSIZE que elegiría el
  sistema (27998 en un 3390), que suele aprovechar mejor la pista.
- **LRECL de VB/VBS**: incluye el RDW, por eso el mínimo es 5. El máximo es
  32756 para que `LRECL + 4` no supere 32760. Los registros spanned mayores
  (`LRECL=X`) no están soportados por la estimación.
- Cualquier otro RECFM (U, F, V, FBA, VBA, etc.) se rechaza como formato no
  soportado por la estimación.

## Espacio

- Bytes de datos: `registros * LRECL`. En VB/VBS, LRECL es el largo máximo,
  así que el resultado es una **cota superior**.
- Bloques: `ceil(registros / registros por bloque)`.
- Tracks: `ceil(bloques / bloques por track)`; cilindros: `ceil(tracks / 15)`.
- Margen: `ceil(cilindros * (100 + margen) / 100)`, en aritmética entera.
- Primario / secundario: 80% / 20% del total con margen, cada uno con mínimo 1.

## SORTWORK

Estimación bruta, sin modelo de bloques de DFSORT: `ceil(registros * LRECL *
2.5 / 56664)` tracks, convertidos a cilindros y repartidos en partes iguales
entre las áreas. Se admiten de 0 a 99 áreas (`SORTWK01`–`SORTWK99`).

## Validación de entradas

- Los números se aceptan solo como enteros decimales completos: se rechazan
  `537abc`, `1.5`, `-1`, `1e3` y texto. Un campo opcional vacío toma su
  valor predeterminado (registros: 1; áreas de SORTWORK: 0).
- Registros: entero positivo. Se rechazan las combinaciones en las que
  `registros * LRECL * 2.5` supera `Number.MAX_SAFE_INTEGER`.
