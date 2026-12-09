# Envío cotizado sin prefijos — propuesta bloqueada para revisión

**No implementar ni activar todavía.** El formulario y `parseStoreSettings` conservan el contrato de tarifa fija y exigen al menos un prefijo cuando se habilita envío. La RPC `store_settings_save_m7` versionada no exige prefijos, pero la ruta legacy `store_quote_m7` sí exige que el código postal coincida con uno. No debe inventarse un prefijo para activar cotización de Skydropx ni confundirse la pantalla de tarifa fija con una configuración de cobertura del proveedor.

El checkout confirmado preparado consulta opciones del proveedor, vincula la elegida al propietario y a la marca y revalida carrito, dirección, contexto de empaque y vigencia antes de crear pedido. Esa ruta todavía requiere una cotización sandbox auténtica y el recorrido con envío comprobado. La promoción de envío gratis continúa desactivada.

## Condición para una solución futura

Para permitir un documento con envío habilitado y sin prefijos únicamente en una marca de tarifa cotizada, hace falta diseñar y revisar **una garantía transaccional en base de datos**: verificar, en el mismo bloqueo y escritura del documento, que la marca exige checkout confirmado y que existe la barrera efectiva que impide crear pedidos por la ruta antigua. Esa garantía también debe impedir desactivar o retirar la barrera mientras exista un documento que dependa de ella. Una lectura previa desde la API o un indicador de Vercel no elimina la carrera entre lectura y guardado ni la desactivación posterior.

Una vez resuelta y ensayada esa garantía, el servidor podrá decidir por marca el modo de validación; el cliente recibirá solo una señal informativa y el servidor la recomprobará. La interfaz deberá conservar los importes y prefijos anteriores, sin sobrescribirlos, y no ofrecerlos como cobertura de Skydropx. Las demás marcas y el contrato legacy deben mantener su comportamiento actual. No activar envío, cambiar precios ni habilitar cobros como parte de esta modificación.

Antes de proponer una migración o activación: revisar dependencias, permisos y consumidores; ensayar dos transacciones concurrentes tanto al guardar como al intentar retirar la barrera; probar rollback y otros tenants; comprobar que un deployment antiguo no permite crear pedidos fuera del checkout confirmado; y repetir el recorrido de sandbox con el hold de compra intacto. Cualquier cambio productivo o migración de producción requiere aprobación expresa. Este documento no cambia datos ni constituye una migración ejecutable.
