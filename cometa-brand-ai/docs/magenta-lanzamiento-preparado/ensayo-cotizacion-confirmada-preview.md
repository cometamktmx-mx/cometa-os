# Ensayo transaccional de cotización confirmada en Preview

**Resultado: aprobado con rollback; ninguna de las tres candidatas se aplicó en este ensayo.** Destino `magenta-preview-test` / `ephmrsjnpkcgddulvckj`, identificado por servidor `2600:1f14:90b:6000:0:5963:da10:e897` y usuario SQL de pruebas. Antes se confirmó que las dependencias POS autorizadas ya existían y que las funciones, columnas candidatas y el proveedor interno de claim estaban ausentes.

Archivos cotejados y ejecutados en una única transacción, en orden de dependencia:

- `supabase/preview-only/migrations/20261208211500_store_pos_confirmed_quote_v1.sql` — SHA-256 `f83101b89afb20af760effcc3bdb484830afc12aaed1542458f2084d8549d5c2`.
- `supabase/preview-only/migrations/20261208212000_store_carrier_quote_claim_v1.sql` — SHA-256 `7707ca8fbde046cabca21c5e5b052101bcf185536310fbfd450ccc31d0decadc`.
- `supabase/preview-only/migrations/20261208213000_store_factory_product_info_v1.sql` — SHA-256 `236214d8fb039da9a3c2b65e0da8e025cc03e5cde6d06318a79ccb3b2687fc60`.

Los SQL de las candidatas se ejecutaron exactamente con sus `BEGIN`/`COMMIT` exteriores sustituidos por una transacción envolvente que terminó en `ROLLBACK`. Los fixtures `supabase/tests/store_carrier_quote_claim_v1_preview_rollback.sql` y `supabase/tests/store_pos_confirmed_v1_preview_rollback.sql` insertaron una regla ficticia y modificaron temporalmente únicamente el stock ficticio de una variante P111 en la sucursal web de pruebas. Usaron datos de contacto ficticios, identificadores nuevos y una segunda marca temporal; no consultaron Stripe ni Skydropx.

Pasaron precio 49/50/51, proyección real M5 de P111, pedido de recolección, importe y snapshots de precio regular y descuento, reserva única en repetición, rechazo de contacto modificado y dueño ajeno, aislamiento de otra marca, exclusión de producto inexistente, límite por dueño y marca de claim, rechazo de claim como tarifa, y ACL que niega `anon`/`authenticated` y concede solo `service_role`. La prueba no acredita una entrega de webhook ni el flujo HTTP autenticado.

Tras rollback, las funciones y columnas candidatas seguían ausentes, no quedaron marcas ni claims temporales y coincidieron las 18 huellas previas y posteriores de ajustes, configuración, reglas, precios, beneficios, existencias, cotizaciones, pedidos, líneas, efectos, movimientos, marcas, sucursales, documentos, canales, apariencia, políticas y RLS/ACL. Un primer intento terminó con error de nombre ambiguo en el fixture, no en una migración; se verificó que la transacción había revertido y se corrigió el fixture antes del ensayo aprobado. No hubo cambios persistentes de datos.

Antes de una aplicación persistente, volver a confirmar proyecto, hashes, precondiciones y orden; mantener los opt-ins apagados hasta tener el adaptador y el plan de prueba. Las reversiones de las candidatas se documentan en `cotizacion-pos-confirmada-pruebas.md`, `migracion-carrier-rate-limit-preview.md` y `precio-fabrica-ficha-v1.md`; nunca borrar pedidos ni confundir rollback de esquema con reembolso o reversión de inventario.
