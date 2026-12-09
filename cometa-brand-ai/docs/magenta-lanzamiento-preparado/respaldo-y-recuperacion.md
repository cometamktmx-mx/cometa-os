# Respaldo y recuperación: preparación para revisión

**No se ha creado ni restaurado un respaldo fresco.** El usuario dejó las acciones de producción pendientes de aprobación y prohibió copiar clientes, pedidos o credenciales. El ensayo SQL sintético del directorio no contiene datos y no es un respaldo. No ejecutar el script histórico `rehearse-magenta-recovery.mjs --run`: su alcance incluye Auth, datos y Storage completos y no cumple esas restricciones.

## Decisiones previas

1. El responsable de infraestructura identifica si el proveedor ofrece una instantánea y recuperación administradas para este proyecto y qué incluyen. No se ha comprobado plan, disponibilidad, costo, retención ni PITR; no asumirlos.
2. Acordar una ventana, propietario, ubicación privada, retención y alcance de DB, roles/grants y Storage. Una recuperación completa podría implicar datos de clientes y pedidos: requiere autorización explícita y un procedimiento de custodia antes de copiarlos o restaurarlos, incluso en un destino aislado. No se entregan esos datos ni credenciales al agente ni se guardan en Git o Preview.
3. Confirmar el proyecto por canal autenticado y DNS, congelar el candidato de aplicación y registrar ledger y hashes de migraciones. Usar `preflight_solo_lectura.sql` solo como lectura informativa; sus resultados pueden quedar obsoletos y no sustituyen la confirmación externa del proyecto.

La [documentación de Supabase](https://supabase.com/docs/guides/platform/backups) indica que los respaldos de base contienen metadatos de Storage, no los archivos, y que restaurar a un punto anterior reemplaza el estado de la base. La [restauración a un proyecto nuevo](https://supabase.com/docs/guides/platform/clone-project) puede incluir datos de Auth, hashes de contraseñas y la clave raíz de cifrado, además de todos los datos; no está autorizada por esta tarea y no equivale a una copia limitada a Magenta. No iniciar un clon o una restauración así sin una autorización que incluya expresamente ese alcance sensible y su custodia. La disponibilidad efectiva del mecanismo, retención y destino requiere comprobación del responsable; no se ha inspeccionado el plan de la cuenta.

## Evidencia mínima que debe preparar el responsable

- Fecha UTC, proyecto fuente y destino de restauración, mecanismo, alcance y punto de consistencia. Una copia de PostgreSQL no demuestra por sí sola que los bytes de Storage estén respaldados.
- Custodia y acceso restringido; inventario y hashes de objetos autorizados sin exponer URLs privadas ni contenido. Confirmar que cada documento referencia un objeto existente y de la marca correcta.
- Restauración en un entorno expresamente autorizado y aislado, sin puertos públicos ni conexiones a Stripe, WhatsApp, correo o producción. No ejecutar crons ni procesar pagos. Destruir únicamente recursos desechables identificados y autorizados, sin borrar la copia de custodia.
- Comparación de schema, ledger, propietarios, grants y RLS; pruebas de M3/M10 y M7, otras marcas, catálogos permitidos, inventario y reconciliación. Registrar resultados agregados y hashes, no filas de clientes, pedidos o credenciales.
- Confirmación de que la copia puede restaurarse y de que Storage corresponde a la misma ventana. Los ensayos sintéticos de este directorio no prueban ninguna de estas condiciones.

## Orden y decisión de reversión

Con compras cerradas y aprobación expresa: revisar preflight y candidato; confirmar respaldo y recuperación; ensayar migraciones en copia aislada autorizada; solicitar aprobación de archivos/orden y ventana; aplicar y verificar según el plan aprobado. No hacer `db push` genérico.

Ante fallo: cerrar nuevas compras, conservar eventos, reservas y escrituras posteriores, evaluar el deployment de aplicación anterior y compatibilidad antes de promoverlo. Restaurar funciones no deshace transacciones de negocio; restaurar DB o Storage encima de escrituras posteriores requiere inventario y reconciliación aprobados. El `rollback_m10_borrador.sql` contiene un guard que impide su ejecución: no retirarlo ni ejecutarlo sin resolver sus precondiciones, aprobar el alcance y ensayarlo contra una restauración real autorizada. La versión anterior de disponibilidad suma sucursales; no reabrir hasta validar stock y carrito. No usar `CASCADE` ni reescribir el historial del ledger.

## Ensayo ejecutado con datos sintéticos

El 9 de diciembre se ejecutó `supabase/tests/magenta_synthetic_backup_restore.sh` dentro de la imagen local `public.ecr.aws/supabase/postgres:17.6.1.155` (ID `sha256:3866d94d8426927e8db3f1c5d790752292bfbe27b5f1f46e199ae1b7d3c1710b`), con red deshabilitada, sin conexiones o archivos de producción. Inició dos clusters separados, creó dos registros de productos ficticios, una política RLS y un rol de lectura sintético, produjo un volcado PostgreSQL en formato custom y lo restauró en el segundo cluster. Se comprobó la cantidad de filas, grant, RLS, política y aislamiento del rol en ambos. Una copia separada de bytes ficticios de Storage coincidió por SHA-256. El contenedor fue desechable y terminó correctamente.

Para repetir únicamente ese ensayo sintético, desde `cometa-brand-ai` y con la imagen local revisada:

```sh
docker run --rm --network none --user postgres --entrypoint sh \
  -v "$PWD/supabase/tests/magenta_synthetic_backup_restore.sh:/inputs/rehearsal.sh:ro" \
  public.ecr.aws/supabase/postgres:17.6.1.155 /inputs/rehearsal.sh
```

Este resultado verifica el procedimiento sobre ese fixture, **no** un respaldo real, PITR, consistencia simultánea DB/Storage, el esquema productivo, restauración de roles reales o recuperación de Magenta. El rol sintético se creó explícitamente en el destino antes de `pg_restore`: `pg_dump` de una base no respalda por sí solo los roles globales ni los bytes de Storage. No contiene clientes, pedidos, credenciales ni imágenes originales. La copia y restauración con datos reales siguen sujetas al alcance, custodia, destino y autorización descritos arriba.
