# Estudio de mejora de GelJ Web

Fecha: 23 de diciembre de 2026. Versión estudiada: commit `4a18d47`.

## Conclusión

GelJ Web ya tiene las funciones principales: nueve de los diez puntos de `TODO.txt` están hechos. Lo que más
la mejoraría ahora no es añadir funciones, sino **que no se pierda trabajo y que los resultados no engañen**.
Orden propuesto:

1. **Proteger los datos y evitar errores silenciosos.** Casi todo son arreglos de horas.
2. **Corregir la tolerancia de bandas y la calibración de pesos moleculares.** Es lo de más valor científico, pero
   cambia resultados, así que debe convivir con el método actual.
3. **Facilitar el uso y la adopción:** proyecto de ejemplo, tutorial, versiones citables y accesibilidad.
4. **Añadir funciones:** índice de Simpson, control de réplicas y preajuste PulseNet.

## Cómo se ha hecho

Seis revisiones independientes: algoritmos, uso real en el navegador, rendimiento y código, seguridad de los datos,
accesibilidad y documentación, y mercado y literatura. Cada hallazgo indica su grado de comprobación:

- **[R]** Reproducido ejecutando el código o usando la app.
- **[C]** Leído en el código, sin reproducirlo.

Esfuerzo: **S** = horas, **M** = 1-3 días, **L** = más. Son estimaciones de trabajo de desarrollo.

**Límites.** No se usaron geles reales escaneados, Google Drive real, pantallas táctiles ni lectores de pantalla.
Las cifras algorítmicas proceden de datos sintéticos; los errores de los marcadores, de los datos incluidos en la app.
Los tiempos se midieron en Node con el equipo muy cargado: valen las proporciones, no los valores absolutos.

## Fase 1. Proteger los datos y evitar errores silenciosos

> **Estado (23 de diciembre de 2026): implementada**, salvo el punto 15: se avisa si el espaciado de las bandas no
> encaja con el marcador, pero Lambda y MidRange se parecen demasiado para distinguirlos así.
>
> - **6 y 8:** el asistente guarda solo el trabajo, aparte de los experimentos (`src/storage/edits.ts`). Un experimento
>   terminado se conserva como estaba hasta pulsar «Finish». Ese trabajo no se sincroniza ni entra en «Export all».
> - **Seguridad:** la versión publicada lleva una CSP (`pwa/csp.js`). Los scripts de Google y el selector de archivos
>   cargan con ella; **falta probar el inicio de sesión y la sincronización reales antes de publicar.**
> - **Versiones mezcladas:** se conservan los campos que añadan versiones futuras. Las versiones anteriores a este
>   cambio seguirán perdiéndolos.
>
> Las tablas siguientes describen la situación anterior a los arreglos.

### Pérdida de trabajo

| # | Problema | Prueba | Arreglo | Esf. |
|---|---|---|---|---|
| 1 | **Conflicto en Drive.** Si la versión de Drive es más nueva, se sobrescribe la local y después se guarda la copia. Si falla ese segundo paso, la versión local se pierde (`src/drive/sync.ts:404-407`). | [R], Drive simulado | Guardar ambas en una sola transacción | S |
| 2 | **Importar una copia antigua** reemplaza sin avisar los geles editados después, y la sincronización lo propaga (`src/storage/db.ts:194`). | [R] | Mostrar qué es más antiguo o más nuevo; por defecto, conservar ambas | M |
| 3 | **Edición desde una pestaña o un asistente desactualizado** sobrescribe lo más reciente. | [R] en la sincronización, [C] en la interfaz | Comprobar la versión al guardar; avisar entre pestañas | M |
| 4 | **Dos ordenadores que sincronizan a la vez:** uno pisa al otro sin aviso. | [R], Drive simulado | Releer la versión remota justo antes de subir (reduce el riesgo, no lo elimina) | S-M |
| 5 | **Un archivo ausente de un listado de Drive** se trata como borrado. No se sabe si Drive llega a dar listados incompletos. | [R], listado simulado | Consultar el archivo antes de borrar | S |
| 6 | **«Save draft» en un experimento terminado** lo convierte en borrador: sale de Compare y sus referencias aparecen como «missing», con un botón para eliminarlas (`src/ui/Wizard.tsx:395`). | [R] | Avisar ya; después, conservar el último resultado completo | S / M |
| 7 | **Mover el umbral borra las bandas manuales** y no entra en el historial de deshacer. **Cambiar el fondo borra los carriles** (`src/ui/Wizard.tsx:549-562`). | [R] | Historial y confirmación | S |
| 8 | **Salir de una pantalla pierde cambios:** selección de Compare, metadatos sin guardar y asistente sin borrador. | [R] | Autoguardado y aviso | M |
| 9 | **Un error al guardar el borrador no muestra ningún mensaje** (disco lleno, por ejemplo). | [C] | Capturar, explicar y ofrecer exportar | S |
| 10 | **«Exportar todo» puede fallar sin aviso**, según el cálculo a partir de unos 30 geles grandes. | [C] | Generar el archivo por partes | S-M |

### Resultados engañosos o fallos

| # | Problema | Prueba | Arreglo | Esf. |
|---|---|---|---|---|
| 11 | **La comparación guardada puede no ser la mostrada:** se guardan los ajustes del formulario, no los del resultado (`src/ui/ComparePage.tsx:286-305`). | [R] | Guardar los del resultado; avisar si han cambiado | S |
| 12 | **El punto de corte se pierde** en copias y sincronización (`src/storage/backup.ts:140-160`). | [R] | Leer `cutoff`; prueba de ida y vuelta | S |
| 13 | **`"2,600"` se importa como 2,6** y `1.5kb` como 1,5, sin aviso (`src/core/bandtable.ts:169`). | [R] | Deducir el separador por columna y respetar las unidades | S |
| 14 | **Dos carriles sin bandas son 100 % similares** (`src/core/similarity.ts:183`). | [R] | Excluirlos o pedir confirmación | S |
| 15 | **El R² mostrado es el del marcador guardado,** no el del gel. Un marcador equivocado se aceptó con R² = 0,9999. | [R] | Rotularlo bien ya; después, comparar con las bandas del gel | S / M |
| 16 | **El bootstrap sobre curvas exagera el soporte.** Con carriles sin relación, el 55 % de las ramas llegó al 70 %; por bloques, el 7,5 %. | [R] | Bootstrap por bloques | S |
| 17 | **Los empates producen árboles arbitrarios.** Reordenar los carriles cambió 44 de 200 árboles aleatorios. | [R] | Detectar y avisar; colapsar ramas de longitud cero | S-M |
| 18 | **Un TIFF dañado deja la app en blanco.** No hay ninguna barrera de errores. | [R] | Validar dimensiones; pantalla de recuperación con exportación | S |
| 19 | **El fondo se supone oscuro**, también tras invertir: detectó 10 carriles en vez de 9. | [R] | Estimarlo a partir de la imagen | S |

### Seguridad y proceso

- **Archivos no confiables.** Una copia compartida puede incluir URL externas como imágenes y revelar la IP de quien
  la abre [R]; un ZIP de 306 KB se expandió a 300 MB [R]. Faltan límites, una CSP y neutralizar fórmulas en los
  CSV [C]. **S** cada uno.
- **Cambio de cuenta de Google.** En un ordenador compartido, los geles de la primera persona se suben al Drive de la
  segunda [R, simulado]. Aviso: **S**.
- **Privacidad.** «Sign out» no revoca el acceso si el token ha caducado, aunque la política dice que sí [C]. **S**.
- **Pull requests sin comprobar.** Lint, tests y compilación bloquean el despliegue, pero solo se ejecutan tras
  fusionar en `main`. Añadir un workflow de `pull_request`: **S**.

## Fase 2. Tolerancia y calibración

> **Estado (23 de diciembre de 2026): implementada como opciones y contrastada con un estudio publicado (ver abajo).**
> Tras la validación, las comparaciones e identificaciones nuevas usan el 1,5 % de la longitud del carril con un solo
> marcador, y el 5 % del peso de cada banda en los demás casos. Lo guardado conserva su método, y la calibración por
> defecto sigue siendo la del marcador.
>
> - **Tolerancia:** se elige entre el % del rango de pesos (GelJ), el % del peso de cada banda y el % de la
>   longitud del carril. La última solo se admite con un mismo marcador. En lugar de combinar dos criterios en una
>   misma comparación, el usuario elige uno: así, añadir un carril no cambia el de los demás.
> - **Calibración:** la interpolación monótona sobre log(PM) se elige por experimento. Al predecir cada banda interior
>   del marcador con las demás, el error medio pasa de 5,2 % a 2,0 % (100 pb), de 15,6 % a 5,3 % (Low Range) y de 2,9 %
>   a 1,1 % (MidRange); en Lambda sube de 0,8 % a 1,2 %.
> - **Un mismo criterio:** la similitud puede calcularse con las clases de bandas, las mismas de la matriz y del
>   bootstrap. Si no se marca y difieren más de 5 puntos, la app avisa.
> - **Avisos:** error por banda del marcador (a partir del 5 %) y mezcla de marcadores o de calibraciones.
>
> El gel de ejemplo no sirve para validar la calibración: coloca las bandas con la misma ley logarítmica.

### Validación con geles reales

Se usaron las bandas que marcó el laboratorio en BioNumerics para los 12 carriles de PFGE de
[Estepa et al. (2014)](https://doi.org/10.1111/1574-6941.12301) (Dice, UPGMA, tolerancia del 1,1 %; 8 tipos de PFGE), leídas de
los dendrogramas vectoriales originales. El código de GelJ Web las comparó con cada método:

| Tolerancia | Tipos al 80 % (publicados: 8) | Similitud mínima en un clon / máxima entre clones |
|---|---|---|
| Longitud del carril, 1,1 % | **8, correctos** | 100 / 72 |
| Longitud del carril, 1,5 % | **8, correctos** | 100 / 77 |
| Longitud del carril, 2 % | 7 | 100 / 82 |
| Rango de pesos, 1 %, con la curva (por defecto hasta ahora) | 5: une cepas distintas | 96 / 88 |
| Rango de pesos, 1 %, interpolando | 8, correctos | 96 / 74 |
| Peso de cada banda, 1 % | 11: separa clones | 15 / 32 (interpolando, 22 / 33) |
| Peso de cada banda, 5 % | 8, correctos | 78 / 65 (interpolando, 89 / 65) |
| Clases de bandas, 1,1 % de la longitud | 8, correctos (antes 9) | 81 / 68 (antes 70 / 56) |
| Clases de bandas, 1,5 % de la longitud | 8, correctos (antes 9) | 81 / 68 (antes 74 / 65) |
| Clases de bandas, 2 % de la longitud | 8, correctos | 81 / 68 (antes 85 / 72) |

- **Por longitud de carril se reproduce el dendrograma publicado**, con diferencias de menos de 1 punto. Ps2 es
  igual de similar a Ps4-1 que a Ps5 y Ps6 (15 bandas comunes de 49), así que en un tercio de los órdenes de los
  carriles sale otro árbol igual de válido. La app avisa de ese empate.
- **Clases de bandas:** ahora se agrupan alrededor de su centro y no a partir de la banda mayor. En carriles simulados
  (tolerancia del 1,5 %, error de posición del 0,4 %, 8 tipos por triplicado) la misma banda queda en la misma clase el
  89 % de las veces, antes el 75 %. Entre dos carriles de un clon la similitud por clases aún puede bajar al 81 %
  donde hay bandas muy juntas; la app avisa cuando difiere de la comparación por pares.
- **Calibración:** en seis escalas Lambda de tres geles, al quitar una banda y predecirla, la curva del marcador erró un
  0,69 % de media y la interpolación un 0,89 % (hasta un 6,9 % en 97 kb). La app ya no propone interpolar con Lambda.

Límites: es un solo estudio, con 12 carriles y dos clones repetidos. Muchas bandas quedan fuera del rango del marcador, así
que sus pesos son extrapolados; eso perjudica a los métodos por peso. No hay geles con los marcadores de 100 pb, Low
Range o MidRange, ni réplicas identificadas entre geles.

**Tolerancia de bandas [R].** Es una cantidad fija de pares de bases: un porcentaje del rango de *todos* los carriles
comparados. Con el marcador de 100 pb, el 1 % son 29 pb: un ±1 % a 3000 pb, pero un ±29 % a 100 pb. Consecuencias:

- `{2600, 1400, 250, 150}` y `{2600, 1400, 275, 175}` son 100 % similares si el conjunto abarca de 100 a 3000 pb.
  Comparados solos, con un rango menor, son 50 % similares.
- Por tanto, añadir un carril ajeno puede cambiar la similitud entre otros dos o una identificación.

PulseNet usa [1,5 % de tolerancia y 1,5 % de optimización sobre la longitud del recorrido](https://www.pulsenetinternational.org/assets/PulseNet/uploads/bionumerics/bion_comparisons.pdf).
El enfoque actual viene de GelJ de escritorio, así que no es un error introducido al portar la app.

**Pesos moleculares [R].** Un R² alto oculta errores grandes en los extremos:

| Marcador (modelo incluido) | R² | Errores mayores en sus propias bandas |
|---|---|---|
| 100bp Plus | 0,997 | 100 pb: +62 %; 200 pb: +12 % |
| Low Range PFG | 0,999 | 2,32 kb: −25 %; 9,42 kb: +22 % |
| MidRange PFG I | 0,999 | 15 kb: +19 %; 33,5 kb: +10 % |
| Lambda PFG | 1,000 | 48,5 kb: −6 % |

El ajuste cúbico que el asistente propone para marcadores nuevos llega a dar pesos negativos con los datos de Low Range.
Además, los mismos fragmentos medidos con Low Range y MidRange coincidieron solo en un 42 % con tolerancia del 1 %.

**Propuesta (M cada una):**

1. Tolerancia en % de la longitud del carril dentro de un mismo marcador, y sobre log(PM) entre marcadores distintos.
2. Interpolación monótona sobre log(PM) como opción. Redujo el error medio en tres de los cuatro marcadores; en
   Lambda fue mejor el modelo actual.
3. Aplicar el mismo criterio al dendrograma, la matriz de bandas y el bootstrap, que hoy pueden discrepar.
4. **Conservar el método antiguo en las comparaciones guardadas** e indicar el método en los informes.

Antes de cambiar valores por defecto hay que validarlo con geles reales y réplicas. Mientras tanto, conviene mostrar
el error por banda y avisar cuando supere el 5 % o se mezclen marcadores (**S**).

## Fase 3. Uso, rendimiento y adopción

> **Estado (23 de diciembre de 2026): empezada.** Hecho:
>
> - **Filtros en un worker**, con progreso y cancelación.
> - **Compare en pantallas medianas:** por debajo de 1180 px el resultado ocupa todo el ancho, y el dendrograma se ajusta a él.
> - **Accesibilidad:** contraste mínimo de 4,5:1 en el tema claro, nombres de controles y foco en los diálogos.
> - **«Informar de un problema»** en Ayuda y en la pantalla de error, con detalles técnicos que se pueden revisar y copiar.
> - **Versiones citables:** `CITATION.cff`, `CHANGELOG.md` y DOI en Ayuda e informes. Faltan la etiqueta de versión y Zenodo.
> - **Imágenes separadas de los metadatos:** las listas y la comparación solo leen datos y miniaturas; las imágenes se leen al
>   mostrarlas. La sincronización con Drive guarda la huella de cada experimento y ya no relee todas las imágenes tras cada
>   cambio. Los experimentos anteriores se convierten solos, uno a uno. Hay tests del almacenamiento y de esa conversión.
> - **Tabla editable de bandas y carriles** en los pasos 2.2, 3.2 y 4.3 del asistente, con flechas para afinar píxel a píxel y,
>   en el 4.3, el peso de cada banda al momento.
> - **Recorridos completos automáticos** (`npm run test:e2e`, y en cada pull request): análisis, recuperación de trabajo, edición
>   con teclado, copia de seguridad, comparación, uso sin conexión y Drive entre dos ordenadores, con un Google simulado.
> - **Direcciones por experimento y botón Atrás:** cada pantalla tiene su dirección y su entrada en el historial. Salir del
>   asistente con Atrás guarda el trabajo, y Adelante lo recupera. Las direcciones solo sirven en el mismo navegador.
> - **Errores junto a «Next»** y aviso del recorte sin aplicar: se hicieron en la fase 1.
>
> Falta: proyecto de ejemplo y español.

| Mejora | Motivo | Esf. |
|---|---|---|
| **Proyecto de ejemplo y tutorial** con un gel real redistribuible | La muestra actual es sintética y distinta cada vez; Compare no se puede probar sin terminar un análisis | M |
| **Filtros en un worker**, con progreso y cancelación | En 4018×3000, restar el fondo tardó unos 9 s y la mediana unos 20 s, con la página bloqueada [R] | M |
| **Separar imágenes y metadatos** en IndexedDB | Cada cambio recarga todos los experimentos con sus imágenes [C] | L |
| **Versiones citables:** etiquetas, CHANGELOG, `CITATION.cff`, Zenodo y DOI del artículo en Ayuda e informes | La versión sigue siendo 1.0.0 y no hay etiquetas | S |
| **«Informar de un problema»** con diagnóstico copiable | La app no ofrece ningún canal | S |
| **Compare en pantallas medianas** | A 1024 px se desborda y las etiquetas quedan fuera de la vista [R] | S-M |
| **Errores junto a «Next»**, y aviso si hay un recorte sin aplicar | El botón parece no responder [R] | S |
| **Direcciones por experimento** y botón Atrás | Atrás no sigue las pantallas [R] | M |
| **Accesibilidad:** contraste del tema claro, nombres de controles, foco en diálogos | Hay textos con contraste 2,29:1, cuando el mínimo es 4,5:1 | S |
| **Tabla editable de bandas y carriles** | Permite trabajar con teclado y afinar posiciones | M-L |
| **Pruebas** de almacenamiento, TIFF y un recorrido completo | Son las capas de más riesgo y no tienen tests | M |
| **Español** | Unas 8.100 palabras repartidas por el código; mejor después del tutorial | L |

## Fase 4. Funciones nuevas

La demanda se deduce de artículos publicados: no se encontraron peticiones directas de usuarios. Una encuesta breve a
autores que citan GelJ ayudaría a confirmar el orden.

> **Estado (23-12-2026).** Hechos los puntos 1 y 2, en la pestaña *Typing* de la comparación y en su informe: tipos e índice de
> Simpson con intervalo del 95 % a varios puntos de corte, cada aislado contado una sola vez, similitud entre sus réplicas y
> el corte más alto que las mantiene juntas. Falta usarlo con réplicas reales repetidas en varios geles. Hecho también el
> punto 4: franjas de color con metadatos, con leyenda, y exportación a iTOL en un ZIP. Falta abrir uno en iTOL. Del punto 3
> está el preajuste, tomado del [documento de PulseNet](https://www.pulsenetinternational.org/assets/PulseNet/uploads/bionumerics/bion_comparisons.pdf).
> **El marcador H9812 no se ha incluido:** sus tamaños están en [Hunter et al., 2005](https://doi.org/10.1128/JCM.43.3.1045-1050.2005),
> cuyo texto no se pudo consultar; otras fuentes oficiales solo dan el rango (20,5 a 1135 kb). Se pueden pegar en el paso 3.3.
> En los 12 carriles de Estepa et al. (2014), el preajuste cortado al 80 % da 6 grupos en vez de los 8 publicados: la
> optimización sube hasta el 83,7 % la similitud entre cepas distintas. Sin ella, o con 1 % y 1 %, salen los 8. No se
> ha hecho el ajuste por defecto por eso. Hecho el punto 5: las bandas dudosas se marcan en el paso 4.3 y cuentan como datos
> que faltan, también para la banda del otro carril que solo coincide con ellas. No se pudo comprobar en el manual de
> BioNumerics si su opción de ignorarlas sigue la misma regla.

1. **Resumen de tipado e índice de Simpson (S).** 36 de 99 artículos de 2024-2026 que mencionan GelJ también mencionan un
   índice discriminatorio (búsqueda por palabras clave).
2. **Control de réplicas (S-M).** Similitud entre réplicas del mismo aislado, para justificar el punto de corte.
3. **Preajuste PulseNet y marcador H9812 (S, tras la fase 2).** Los datos del marcador deben tomarse de una fuente oficial.
4. **Franjas de metadatos junto al dendrograma y exportación a iTOL (M).**
5. **Bandas dudosas (M),** excluidas de la comparación.
6. **Análisis combinado de varios cebadores o enzimas (L).** Demanda poco demostrada.
7. **IA para proponer bandas (L, solo como prototipo).** [GelGenie](https://doi.org/10.1038/s41467-025-59189-0) tiene un
   [modelo ONNX](https://huggingface.co/mattaq/GelGenie-Universal-Dec-2023) de 57 MB con licencia Apache-2.0. No está probado con
   geles de tipado; seguir solo si supera a la detección actual.

**Oportunidad:** GelCompar II y BioNumerics están en retirada, según [un competidor](https://totallab.com/resources/bionumerics-gelcompar-ii-alternative/)
y [un listado del VA de EE. UU.](https://www.oit.va.gov/Services/TRM/ToolPage.aspx?tid=11148); no se localizó el aviso original.
Las menciones de GelJ siguen creciendo (18 en 2020, 38 en 2026), pero los artículos revisados citan la versión de
escritorio. Conviene enlazar la web desde allí.

**No recomendado:** cumplimiento 21 CFR Part 11 (exige servidor e identidades), Western blot, genomas completos,
módulos para DGGE o IS6110 (uso residual) e IA en servidor (rompe la promesa de privacidad).

## Decisiones pendientes

- **Mapa de uso**, el único punto abierto de `TODO.txt`: `usage-map.md` recomienda GoatCounter. Antes hay que consultarlo
  con protección de datos y cambiar la política de privacidad, que hoy dice que no se recogen estadísticas.
- **Gel real de ejemplo:** hace falta uno que se pueda redistribuir.
- **Zenodo:** requiere tu cuenta.

## Lo que ya funciona bien

- Pasan los 154 tests, el lint está limpio y no hay vulnerabilidades conocidas en las dependencias de producción.
- La detección acertó los 9 carriles y las 76 bandas de geles sintéticos con tres niveles de ruido.
- El perfil junto al carril, la importación de tablas con vista previa, la identificación y los informes.
- Las copias se validan antes de escribir, y Drive usa solo el permiso `drive.file`.
