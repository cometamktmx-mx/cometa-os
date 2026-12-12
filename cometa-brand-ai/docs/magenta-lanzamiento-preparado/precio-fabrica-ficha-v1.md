# Precio de fábrica en ficha — candidata para pruebas

La migración `supabase/preview-only/migrations/20261208213000_store_factory_product_info_v1.sql` se aplicó exclusivamente en Preview, ledger `20261208140253`. No cambia RLS ni políticas y no escribe documentos editoriales.
Añade `factory_product_info_enabled` a ajustes, con valor inicial falso, y la
función `store_factory_product_info_v1(text,uuid)`, solo para `service_role`.

Depende del motor POS canónico, M5 y la migración de cotización confirmada.
Solo responde con precios si la marca activó ambas banderas, el producto pasa
M5 y la configuración es compatible con el checkout autoritativo. Para cada
variante pública simula el umbral con `pos_retail_quote_v1`, que usa cliente
nulo: devuelve mínimo, moneda y precios regular/final por variante, sin datos
de clientes ni beneficios privados. Nunca modifica un pedido o descuento.
Configuración incompleta, error, moneda o precio incompatible produce estado
no disponible. No presume existencias para el umbral; la compra las revalida.

La tienda y el editor consultan la proyección únicamente si la variable de
servidor `STOREFRONT_FACTORY_INFO_BRAND` coincide exactamente con su marca;
además se requiere activar la bandera SQL de esa marca. Ambas aplicaciones
deben recibir la misma configuración al habilitarla. En ausencia de variable
conservan la presentación editorial existente; en caso de fallo con la variable
activada muestran condiciones por confirmar. La sección sigue respetando la
activación del documento y no cambia sus textos guardados. La variable y las
banderas se activarán solo junto con la ruta de checkout autoritativa verificada.

El ensayo `scripts/test-store-pos-confirmed-local.mjs` ejecuta las funciones
reales del motor POS y M6 en PostgreSQL desechable con productos sintéticos:
umbral 49/50/51, excepción sintética de Banditas, combinación de variantes,
marca ajena, producto ausente o inactivo, reglas deshabilitadas y privilegios.
La proyección M5 y el resto del entorno son sintéticos. No acredita canales o
publicación reales ni vista visual; deberán ensayarse en Preview tras resolver
las dependencias y revisar la migración. No se ha activado ninguna bandera.

## Reversión

Desactivar primero la variable de ambas aplicaciones y la bandera para la marca,
esperar operaciones en curso y comprobar que ya no existen llamadas a la RPC.
Tras preflight y autorización del proyecto de destino, aplicar compensación sin
`CASCADE`, sin tocar cotizaciones, pedidos ni documentos:

```sql
drop function public.store_factory_product_info_v1(text,uuid);
alter table public.store_settings drop column factory_product_info_enabled;
```
