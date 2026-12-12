# Candidata de cotización POS confirmada — solo pruebas

**Aplicada exclusivamente en Preview**, ledger `20261208140024`. Archivo:
`supabase/preview-only/migrations/20261208211500_store_pos_confirmed_quote_v1.sql`.
SHA-256 revisado: `f83101b89afb20af760effcc3bdb484830afc12aaed1542458f2084d8549d5c2`.
El usuario autorizó crear, ensayar y aplicar migraciones exclusivamente en
`ephmrsjnpkcgddulvckj`; no incluye producción ni cambios de RLS o políticas.
El diff, destino y ensayo transaccional se revisaron antes de la aplicación.
Los indicadores de checkout confirmado permanecen desactivados. Tras aplicar,
las huellas de datos anteriores y de políticas, permisos y RLS existentes
coincidieron; las funciones nuevas solo son ejecutables por `service_role`.
El rechazo directo de M6/M7 legado con opt-in también pasó en un ensayo remoto
con rollback, sin bloquear la recuperación de pedidos anteriores ni el camino
de una marca sintética no optada. Detalles en
`ensayo-guard-confirmado-instalado.md`.

## Finalidad y dependencias

- `store_request_hash_v1(jsonb,jsonb,text,text)` calcula en PostgreSQL la
  huella canónica de líneas, contacto, entrega y método. Valida cantidades e
  identificadores, rechaza variantes repetidas y ordena las líneas por UUID;
  la confirmación y la creación recalculan la huella para detectar cambios.
- `store_cart_pos_v1(text,jsonb)` pasa primero por M6 para comprobar marca,
  productos publicados, variantes, moneda y disponibilidad. Pide la cotización
  canónica `pos_retail_quote_v1` con cliente nulo, verifica las líneas y
  devuelve precio regular, precio final y descuento en centavos. Por ahora
  rechaza precios unitarios cero hasta verificar el contrato real de Stripe.
- `store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid)` combina
  ese carrito con una tasa ya verificada y persistida en
  `store_shipping_quotes`. Comprueba marca, dueño, hash, ubicación, moneda,
  vigencia, revisión de ajustes y, para envío, huella del contexto vigente
  bajo lock. La huella SHA-256 cubre el carrito y la tasa completos, entrega,
  método y hash de la solicitud. La promoción de envío se mantiene desactivada.
- `store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)`
  recupera primero el intento anterior; para uno nuevo bloquea ajustes, reglas,
  configuración y producto, recalcula, compara huella, usa M6 para reservar
  y guarda el precio regular/final en cada snapshot y el total neto en el pedido.
  Las cuatro funciones solo se conceden a `service_role`; no se modifican RLS,
  políticas, ni las firmas de funciones anteriores. Se añade la bandera
  `store_settings.confirmed_checkout_required`, desactivada por defecto, y un
  trigger que, solo para marcas optadas, rechaza inserciones M6/M7 que no
  procedan de la ruta confirmada. El marcador transaccional se liga a marca,
  dueño, intento, tasa y hash, y se restaura al terminar.

Dependencias: M3/M5/M6/M7/M10 instalados; motor POS canónico y sus tablas y
funciones de dependencia; columnas `store_settings.carrier_context` y
`store_shipping_quotes.quote_metadata` de la migración de opciones de envío;
extensión `extensions.digest`; configuración de tienda y ubicación activa
con precios que incluyen impuestos. La base de pruebas no tenía el motor POS
al inicio de este trabajo. Las credenciales y datos de empaque reales no se
suponen; con contexto de transporte ausente, SHIPPING falla cerrado. La
cotización y el pedido se prueban primero con fixtures sintéticos, sin Stripe
ni solicitudes a Skydropx.

Antes de utilizar esta ruta para una tienda, el servidor debe llamar
`store_request_hash_v1` con las mismas líneas, contacto, entrega y método al
registrar la tarifa y al confirmar o crear el pedido; no aceptar importes del navegador y
emplear exclusivamente el nuevo endpoint con su confirmación de precio. Las
funciones M6/M7 existentes siguen ejecutables para clientes privilegiados.
El trigger bloquea sus inserciones para la marca optada; no protege contra un
`service_role` comprometido u otra RPC privilegiada capaz de fijar el
marcador. Inventariar consumidores y conceder privilegios mínimos antes de
habilitar compras. Cerrar compras y esperar operaciones en curso durante el
cambio de bandera; la mera presencia de las funciones no activa el opt-in.
El handler de checkout consulta `paymentAvailability` para la marca de la
cotización antes de ofrecerla como lista y antes de crear un pedido nuevo;
cuando no está lista, bloquea el paso. La recuperación de pedidos ya creados
se trata antes de ese control, preservando el recorrido de operaciones previas.

## Ensayos necesarios

Ensayar en PostgreSQL desechable, con los cuerpos reales M6/M7 y POS y una
segunda marca, sin red: 49/50/51, mezcla de variantes, modelos separados,
excepción de descuento, invitado, stock, pickup y tarifa, caducidad, cambios
de configuración/origen/perfil/precio, alteración de dueño, hash y marca,
intentos concurrentes, cambio de regla y repetición tras reserva. Verificar
importe de snapshot y total, que un fallo no deja pedido/reserva y que el mismo
intento conserva snapshot. Repetir transaccionalmente en pruebas con
`ROLLBACK` y comparar huellas de datos existentes. Confirmar privilegios
efectivos, RLS/políticas intactos y compatibilidad con los reportes y el
procesamiento de pago. Documentar resultados reales; pruebas locales aisladas
no prueban Stripe ni el entorno Preview.

Avance: `scripts/test-store-pos-confirmed-local.mjs` pasó con PostgreSQL
desechable sin red, las dos migraciones candidatas de envío y cotización y los
cuerpos POS, M6 y carrito M10 reales. Verificó 49/50/51, pickup y envío
sintético, hash canónico estable ante reordenación de líneas, rechazo de cambios
de contacto o carrito, hash y contexto, vigencia de la tasa y del proveedor, cambio de
precio sin reserva, snapshots con descuento explícito, rechazo del camino M6
antiguo con opt-in, replay concurrente, carrera entre ruta antigua y confirmada,
aislamiento de marca y dueño, huella estable entre zonas horarias y rechazo de
registros internos CLAIM. Cambios concurrentes de contexto de empaque o regla
POS hicieron rechazar el pedido sin crear reserva; una segunda marca conservó
M6. Un intento previo se recuperó después de cerrar la tienda y cambiar precio.
La prueba también comprobó inserciones concurrentes aún no visibles de reglas,
configuración, sucursal, variante y tasa: se rechazaron sin crear reserva. Las
guardas fallan si el lock no encuentra la fila y comprueban la cardinalidad de
variantes. Las carreras sintéticas de despublicación y canal emplearon el lock
de marca usado por las RPC reales; la proyección M5 de la prueba es simulada.
Las definiciones instaladas A1/M1/M2/M3 en pruebas y producción consultadas en
lectura toman `brands FOR UPDATE` antes de escribir sus tablas respectivas;
esto no cubre escrituras privilegiadas directas que omitan ese protocolo.

La misma prueba conectó el pedido SQL a `continueOrder` real con proveedor
simulado: regular 375000 menos descuento 50000 más envío 3500 produjo un único
importe de sesión de 328500 centavos, sin aplicar otro descuento. Un fallo
simulado al adjuntar sesión se recuperó con la misma clave y sesión; la sesión
persistida se reutilizó y un pedido legado conservó su importe. Stripe recibe
una sola línea por el total; el desglose se guarda en snapshots del pedido y no
aparece desglosado en Checkout. No se llamó Stripe real.
En esa prueba local los productos y la proyección pública eran stubs. Luego,
el ensayo remoto con rollback `supabase/tests/store_pos_confirmed_v1_preview_rollback.sql`
usó la proyección M5 real de Preview y verificó cotización 49/50/51, pickup,
snapshot, repetición, marca y dueño ajenos; no cubrió webhook ni Stripe reales.
Las huellas de datos y seguridad coincidieron antes y después. Un segundo ensayo
probó el guard instalado contra las rutas M6 y M7 antiguas y terminó con rollback.

## Reversión propuesta

Antes de revertir, impedir pedidos nuevos, preservar y conciliar las reservas,
pedidos y eventos creados y confirmar que los deployments ya no llaman estas
funciones. Tras aprobación y preflight del proyecto, quitar solo las cuatro
funciones en orden inverso, sin `CASCADE`, mediante migración compensatoria;
no borrar pedidos ni alterar snapshots:

```sql
drop trigger store_order_confirmed_guard_v1 on public.store_orders;
drop function public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text);
drop function public.store_quote_confirm_v1(text,text,jsonb,jsonb,text,text,text,uuid);
drop function public.store_cart_pos_v1(text,jsonb);
drop function public.store_request_hash_v1(jsonb,jsonb,text,text);
drop function public.store_order_confirmed_guard_v1();
alter table public.store_settings drop column confirmed_checkout_required;
```

La retirada de las columnas del contexto/tasa es una reversión independiente
que no debe ejecutarse mientras existan opciones u órdenes que dependan de
ellas. Revertir estas funciones no revierte ni reembolsa operaciones previas.
