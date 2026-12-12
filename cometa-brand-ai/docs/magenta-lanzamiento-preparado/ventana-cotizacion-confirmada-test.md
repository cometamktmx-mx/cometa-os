# Ventana de cotización confirmada TEST — Magenta Preview

Ámbito autorizado: exclusivamente `magenta-preview-test`, servidor `ephmrsjnpkcgddulvckj`, marca `magenta-preview`. No ejecutar en producción ni modificar las otras marcas. Este procedimiento no habilita la cuenta ni abre el hold de Vercel.

La preparación usa `supabase/preview-only/audit/prepare_confirmed_window_sql.mjs`, que coteja los SHA-256 de los dos fixtures ya revisados, genera copias transaccionales en un directorio temporal nuevo y nunca modifica sus archivos. En una sola transacción inserta la regla identificada como **FIXTURE SYNTHETIC** y cambia únicamente `confirmed_checkout_required` de `false` a `true` para la marca de pruebas. La verificación compara íntegramente el resto de la fila, rechaza triggers inesperados, marca inactiva, cuenta TEST no restaurada, precio informativo activado o pedidos/refunds sin resolver. El flag impide usar la vía antigua de creación. No se cambia RLS, políticas, precios, productos, inventario, sesiones, pedidos ni cuentas.

Antes de abrir el hold: comprobar el valor efectivo del nuevo deployment, instalar y verificar la barrera de checkout confirmado, y verificar la cuenta TEST y el relay. El fixture es una regla ficticia de 50 piezas de un mismo modelo, combinando variantes y $10 de descuento unitario; no representa la política comercial de Magenta.

Para revertir después de la prueba, primero bloquear la compra en tienda, comprobar el bloqueo efectivo, retirar o restringir **todos** los deployments accesibles que tuvieron el hold abierto y drenar solicitudes, pagos, reintentos y eventos pendientes. Completar la devolución TEST, verificarla en Stripe y en el ledger, restaurar el vínculo mediante el CAS de M9 y comprobar cuenta inactiva/snapshot nulo. Solo entonces puede ejecutarse el wrapper de cierre: revierte el flag por CAS, sin alterar el resto de la fila, y elimina la regla únicamente si coincide íntegramente con el fixture y no hay operaciones sin resolver. Ambas acciones se revierten juntas si falla cualquier guarda. El SQL no puede certificar el estado de Vercel ni el drenaje externo; el operador debe comprobarlos antes de llamarlo. No borrar pedidos, pagos, reembolsos, reservas, movimientos o evidencia.

La entrada general Preview del secreto de administración debe permanecer intacta; el retiro de recursos temporales se limita a los creados para esta prueba. Registrar hashes, destino, resultados y cualquier incidencia antes y después, sin secretos ni identificadores sensibles.

## Aplicación en pruebas

El ensayo remoto insertó la regla, activó el flag, los retiró y terminó con rollback; el postflight confirmó regla ausente, flag apagado, cuenta TEST inactiva y tres tablas con RLS y permisos previstos. Después se ejecutó el wrapper de instalación en `ephmrsjnpkcgddulvckj` y concluyó correctamente. El postflight confirmó una sola regla ficticia con umbral 50 y descuento $10, `confirmed_checkout_required=true` solo para Magenta, `factory_product_info_enabled=false`, ninguna otra marca con el flag activado, cuenta TEST inactiva y RLS/permisos de las tres tablas intactos. No se tocó inventario ni se creó una orden.

Los wrappers generados y ensayados tienen SHA-256 `3924b246484f9cc4c672d5aeb8c72f1a502b747799472629fe52ca22d8fdd6bd` (setup) y `2e7127cac1df975ef5038195774f792dcd503f0cef06915f82c9c86ca6cc3bd7` (cleanup). En el momento de ese postflight, el checkout seguía sujeto al hold efectivo de Vercel y la cuenta no estaba activada; posteriormente se efectuó la compra TEST autorizada.

## Cierre de la ventana de cotización

Tras la confirmación del usuario de que no quedaban entregas Stripe pendientes y de que el hold efectivo estaba cerrado, se comprobó el retiro de la URL abierta, la cuenta TEST inactiva y sin snapshot, el reembolso íntegro confirmado y ausencia de operaciones sin resolver. Se ejecutó en `ephmrsjnpkcgddulvckj` el wrapper de cleanup identificado arriba, sin modificar sus bytes. La transacción dejó `confirmed_checkout_required=false` y retiró únicamente la regla ficticia completa al coincidir con el fixture revisado; `factory_product_info_enabled` permaneció en `false`.

El postflight confirmó el reembolso TEST único de $3,250 y cero pendientes, la huella basal de inventario con 135 piezas y cero reservas, las tres tablas con RLS y permisos previstos y la cuenta inactiva. No se alteraron políticas, precios, productos, pedidos, movimientos ni el ledger histórico. Los eventos y el pedido de prueba se conservan como evidencia.
