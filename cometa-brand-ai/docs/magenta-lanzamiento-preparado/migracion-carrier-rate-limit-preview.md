# Límite de consultas al proveedor para pruebas

Archivo propuesto: `supabase/preview-only/migrations/20261208212000_store_carrier_quote_claim_v1.sql`. Destino autorizado: únicamente `ephmrsjnpkcgddulvckj`.

Para evitar solicitudes no acotadas al proveedor desde sesiones de compra invitadas, agrega una función `service_role` que registra un intento interno en la tabla de cotizaciones ya protegida, tras validar marca y sucursal, y limita por minuto a cinco intentos por sesión y cien por tienda. Los intentos internos usan un proveedor reservado y nunca son tarifas seleccionables ni pedidos; se limpian solo cuando han caducado y no tienen pedido asociado. No modifica RLS ni políticas. Los límites son controles técnicos de pruebas, no precios, cobertura ni compromisos de servicio; deben revisarse para producción.

Dependencias: M6/M7 y la migración de contexto de cotización. Antes de aplicar: verificar destino, ausencia de registros previos con el proveedor interno reservado, esquema, ACL y función de pedido que rechace ese proveedor; probar aislamiento, concurrencia, limpieza e invariancia de RLS y registros previos.

El ensayo remoto transaccional con rollback pasó antes de aplicar las candidatas. Al aplicarla en `ephmrsjnpkcgddulvckj`, su DDL se confirmó pero el registro de migración falló por colisión de versión en el mismo segundo que `store_pos_confirmed_quote_v1`; **no volver a ejecutar el DDL**. Se cotejó el cuerpo instalado (`md5` `4352db2c0be5f629a2010e9436586b6b`), el índice, `search_path` y los permisos con el archivo revisado. El SQL de verificación sin DDL `supabase/preview-only/audit/store_carrier_quote_claim_v1_ledger_check.sql` registró la reconciliación en el ledger de Preview `20261208140239`. Ningún indicador de consultas al proveedor está habilitado.

Reversión propuesta: deshabilitar nuevas consultas, desplegar código que deje de llamar la función, comprobar dependencias y eliminar la función y su índice mediante migración compensatoria. Conservar cualquier fila asociada a pedido y los eventos financieros; no usar CASCADE ni borrar datos históricos.
