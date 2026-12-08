# Respaldo y recuperación: preparación para revisión

**No se ha creado ni restaurado un respaldo fresco.** El usuario dejó las acciones de producción pendientes de aprobación y prohibió copiar clientes, pedidos o credenciales. El ensayo SQL sintético del directorio no contiene datos y no es un respaldo. No ejecutar el script histórico `rehearse-magenta-recovery.mjs --run`: su alcance incluye Auth, datos y Storage completos y no cumple esas restricciones.

## Decisiones previas

1. El responsable de infraestructura identifica si el proveedor ofrece una instantánea y recuperación administradas para este proyecto y qué incluyen. No se ha comprobado plan, disponibilidad, costo, retención ni PITR; no asumirlos.
2. Acordar una ventana, propietario, ubicación privada, retención y alcance de DB, roles/grants y Storage. Una recuperación completa podría implicar datos de clientes y pedidos: requiere autorización explícita y un procedimiento de custodia antes de copiarlos o restaurarlos, incluso en un destino aislado. No se entregan esos datos ni credenciales al agente ni se guardan en Git o Preview.
3. Confirmar el proyecto por canal autenticado y DNS, congelar el candidato de aplicación y registrar ledger y hashes de migraciones. Usar `preflight_solo_lectura.sql` solo como lectura informativa; sus resultados pueden quedar obsoletos y no sustituyen la confirmación externa del proyecto.

## Evidencia mínima que debe preparar el responsable

- Fecha UTC, proyecto fuente y destino de restauración, mecanismo, alcance y punto de consistencia. Una copia de PostgreSQL no demuestra por sí sola que los bytes de Storage estén respaldados.
- Custodia y acceso restringido; inventario y hashes de objetos autorizados sin exponer URLs privadas ni contenido. Confirmar que cada documento referencia un objeto existente y de la marca correcta.
- Restauración en un entorno expresamente autorizado y aislado, sin puertos públicos ni conexiones a Stripe, WhatsApp, correo o producción. No ejecutar crons ni procesar pagos. Destruir únicamente recursos desechables identificados y autorizados, sin borrar la copia de custodia.
- Comparación de schema, ledger, propietarios, grants y RLS; pruebas de M3/M10 y M7, otras marcas, catálogos permitidos, inventario y reconciliación. Registrar resultados agregados y hashes, no filas de clientes, pedidos o credenciales.
- Confirmación de que la copia puede restaurarse y de que Storage corresponde a la misma ventana. Los ensayos sintéticos de este directorio no prueban ninguna de estas condiciones.

## Orden y decisión de reversión

Con compras cerradas y aprobación expresa: revisar preflight y candidato; confirmar respaldo y recuperación; ensayar migraciones en copia aislada autorizada; solicitar aprobación de archivos/orden y ventana; aplicar y verificar según el plan aprobado. No hacer `db push` genérico.

Ante fallo: cerrar nuevas compras, conservar eventos, reservas y escrituras posteriores, evaluar el deployment de aplicación anterior y compatibilidad antes de promoverlo. Restaurar funciones no deshace transacciones de negocio; restaurar DB o Storage encima de escrituras posteriores requiere inventario y reconciliación aprobados. El `rollback_m10_borrador.sql` contiene un guard que impide su ejecución: no retirarlo ni ejecutarlo sin resolver sus precondiciones, aprobar el alcance y ensayarlo contra una restauración real autorizada. La versión anterior de disponibilidad suma sucursales; no reabrir hasta validar stock y carrito. No usar `CASCADE` ni reescribir el historial del ledger.
