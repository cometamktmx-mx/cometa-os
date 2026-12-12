# Migraciones de ensayo exclusivas de Magenta Preview

Los cuatro archivos de `migrations/` son candidatos autorizados **únicamente** para `magenta-preview-test` (`ephmrsjnpkcgddulvckj`). Están deliberadamente fuera de `supabase/migrations`: un `supabase db push` ordinario no debe descubrirlos ni aplicarlos a producción. Su traslado preservó exactamente sus bytes y sus fuentes; no es una aplicación ni modifica el ledger de ningún proyecto.

| Orden lógico de ensayo | Archivo | Dependencias y alcance |
| --- | --- | --- |
| 1 | `20261208211000_preview_pos_quote_dependencies_v1.sql` | Solo pruebas; verifica la dirección y rol observados, instala tablas y funciones canónicas que faltan en ese proyecto. Las tablas ya existen en producción; este archivo no es una migración productiva. |
| 2 | `20261208211500_store_pos_confirmed_quote_v1.sql` | Requiere las dependencias POS, M6/M7 y la migración compartida de contexto de cotización. Conserva el flujo anterior hasta habilitar explícitamente cada marca. |
| 3 | `20261208212000_store_carrier_quote_claim_v1.sql` | Requiere el contexto y la ruta de pedido confirmado que rechaza intentos internos como tarifas. No habilitar su endpoint antes del guard de pedido. |
| 4 | `20261208213000_store_factory_product_info_v1.sql` | Requiere motor POS, proyección M5 y cotización confirmada; su flag queda apagado. |

Las fechas en estos nombres identifican las candidatas y su orden lógico, **no demuestran aplicación**. Para cada ejecución, confirmar primero por DNS y `inet_server_addr()` el proyecto de pruebas, revisar la huella del archivo, precondiciones y ledger, y aplicar explícitamente el SQL exacto con la herramienta autorizada. Registrar en la bitácora el nombre y la versión que realmente asigne el ledger, SHA-256, resultado de las pruebas y reversión. Si ya existe una entrada u objeto, no repetir a ciegas. No usar una actualización masiva de schema. Los archivos aplicados no se reescriben para hacer coincidir nombres.

Las migraciones compartidas `20261208031500_store_carrier_quote_context_v1.sql`, `20261208041219_store_online_finance_v1.sql` y `20261208042421_store_online_finance_dates_v1.sql` ya se aplicaron en pruebas y permanecen intactas en `supabase/migrations` con las versiones registradas allí. Su presencia en ese directorio no autoriza ejecutarlas en producción: una ventana productiva requiere revisión, respaldo y aprobación independientes.

Tras una aprobación productiva específica se debe preparar y revisar **por separado** el conjunto mínimo compatible con el schema y ledger productivos, sin usar la dependencia sintética ni copiar fixtures, datos de prueba o identificadores de Preview. Hay que verificar precondiciones, efectos en otras marcas, permisos y RLS, así como una reversión que preserve pedidos, eventos, pagos e inventario. El proceso productivo no debe incluir automáticamente este directorio.

La separación y huellas están cubiertas por `scripts/test-preview-migration-packaging.mjs`. El alcance, pruebas y reversión de cada archivo se documentan en `docs/magenta-lanzamiento-preparado/`.

## Regla sintética para el recorrido de prueba

`fixtures/magenta_factory_rules_synthetic_setup.sql` prepara únicamente una fila de reglas para `magenta-preview`: 50 piezas del mismo modelo, variantes combinadas y descuento sintético de $10 por pieza. No habilita pedidos POS de mayoreo ni inserta excepciones, clientes, precios, inventario, reservas, pedidos o pagos. Identifica la fila mediante un texto y una fecha centinela ficticios; esa fecha no representa el momento real de creación. El script exige la dirección y el rol verificados, una marca activa de perfil Retail, ausencia de una regla previa y ausencia de triggers no previstos. Si alguna condición falla, toda la transacción se revierte.

`fixtures/magenta_factory_rules_synthetic_cleanup.sql` detiene la limpieza si la cotización confirmada sigue habilitada o si quedan pedidos pendientes. Después bloquea y compara **toda** la fila con el objeto exacto del fixture; una diferencia, columna inesperada o fila ausente produce error y no borra nada. Nunca reemplazar esa comparación por un borrado por slug. Antes de limpiar, el operador debe restaurar el bloqueo de nuevas compras y detener los consumidores; pagos, devoluciones, snapshots y eventos se conservan para auditoría y reconciliación. Los dos archivos están preparados y no se ejecutaron durante su creación. La prueba estática compara sus objetos esperados y las guardas; un ensayo local desechable de ambas operaciones y de rechazo por cambios es necesario antes de usarlos en Preview.
