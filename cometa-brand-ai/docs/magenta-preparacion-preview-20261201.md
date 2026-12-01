# Preparación de Preview de Magenta — 1 de diciembre de 2026

Rama local `fix/magenta-launch-preview`, basada en `764f3ba`; `main` remoto observado en GitHub es `6fd8691`. Integrar y verificar la base remota antes de publicar: no se ha podido hacer fetch por DNS del entorno. No se ha publicado PR ni Preview.

## Estado y cambios

- Error real de Pagos reproducido; los logs Production de `/api/pos/online-store/payments` muestran `STORE_PAYMENT_KEY_MODE_MISMATCH`. El runtime exigía la clave antes de consultar el vínculo y se convertía en error genérico. El cambio consulta el vínculo de marca/modo, informa cuenta no conectada y configuración incompleta por separado, expresa capacidades desconocidas y responde con error seguro ante fallos de Stripe o DB. Jamás utiliza la cuenta de plataforma como fallback. Las pruebas de API y Stripe son simuladas.
- La migración `20261201100000_storefront_location_availability_m10.sql` usa la sucursal configurada de tienda y resta reservas en proyecciones y validación; sin sucursal, disponibilidad desconocida. El 1 de diciembre se ensayó su cuerpo en una transacción con fixture sintético en Supabase `ephmrsjnpkcgddulvckj` (`magenta-preview-test`), usando `supabase/tests/storefront_location_availability_m10_rollback.sql`. El resultado devolvió PASS para sucursal, reservas, colores, tallas, cantidades y permisos. Un SELECT posterior confirmó que la función M10 no persistió, la única marca seguía siendo `magenta-preview` y había 3 pedidos como antes. No se aplicó ninguna migración persistente. El editor de Supabase crea metadatos privados de consulta automáticamente.
- La tarjeta y ficha intentan fotos publicadas del mismo color y, si no existen o fallan, presentan el marcador de ausencia; no se asignaron imágenes productivas ni se toman de otro color.
- WhatsApp queda bloqueado como método de nuevas compras en la tienda Magenta; el servidor rechaza quote/pay manipulados. La restricción administrativa se limita a las marcas Magenta productiva y de prueba; la recuperación de pedidos anteriores se conserva. Ninguna configuración productiva fue modificada.
- Se ha preparado un guard de build de storefront que solo acepta Preview en backend de pruebas y modo test, sin credenciales live. `vercel.json` pide no hacer deploy Git automático de esta rama. **No acreditan aislamiento de runtime ni de la administración.**

## Comprobaciones

TypeScript y compilaciones locales de administración y storefront con servicios ficticios de loopback: PASS. La compilación standalone de storefront advirtió archivos trazados fuera de la raíz debido al enlace local de `node_modules`; no certifica un artefacto standalone desplegable. Pruebas dirigidas de estado y API de pagos, permisos, WhatsApp, runtime Stripe, controles Atelier, fallback de imagen, componentes de disponibilidad y guard de build: PASS con dependencias sintéticas/simuladas. Ensayo PostgreSQL real transaccional de M10: PASS, con rollback y confirmación posterior. No se ejecutó un recorrido interactivo de Preview ni cobro.

## Stripe y despliegues

En la plataforma Stripe LIVE `Cometa POS`, la lista mostró una cuenta conectada de COMU con metadatos de vendedor COMU, sin vínculo identificado con Magenta. No se debe usar como sustituta. La base productiva consultada no tenía fila Connect live para `magenta-fitwear`. En Stripe no aparecía destino LIVE del webhook específico del storefront; existen webhooks de COMU/POS que no deben confundirse. Las variables específicas `STOREFRONT_STRIPE_LIVE_*` no aparecieron en los listados de ambos proyectos. Los requisitos de onboarding de una eventual cuenta de Magenta no pueden conocerse sin crear/vincular y consultar dicha cuenta.

Vercel muestra el storefront CLI actual `dpl_6JBsisVKG65o9CUb85pjjqrXMaoh`, sin commit Git. Se inspeccionó su snapshot: el guard publicado exige `zhtagqrzyovsrmsicaot`, Production y live; el registro del build confirma que pasó ese guard. Esto establece el destino **en build**, no verifica el valor runtime actual. Administración sirve `6fd8691` en `app.cometaos.com`; el valor efectivo de su backend y el runtime del storefront requieren verificación adicional de Vercel (MFA), sin exponer secretos.

El proyecto test fue reanudado por el usuario; Supabase mostró Micro USD 10/mes y que se factura por tiempo activo. Continúa activo salvo decisión del propietario; no se suspendió automáticamente.

## Antes de publicar Preview

1. Recuperar acceso de Git/CLI o conectar la integración GitHub; traer `main`, revisar y reconciliar la rama con `6fd8691` sin alterar los cambios locales ajenos. Verificar comportamiento de `deploymentEnabled` para no disparar deploy automático inseguro.
2. Inspeccionar proyectos Vercel y variables de **build y runtime** de ambos destinos de Preview: backend test exacto, claves del proyecto test, marca `magenta-preview`, orígenes/aliases de Preview, modo test y ausencia de credenciales o automatizaciones live. La comprobación de build sola no es suficiente; no usar producción para ensayos.
3. Aplicar M10 únicamente en la base de pruebas existente con ledger e integridad verificados y preparar Preview reproducible desde Git en los proyectos existentes; ejecutar recorrido interactivo y validación de permisos, fotos, talla/color, sucursal y reservas. No repetir pagos ya certificados salvo necesidad demostrada.
4. Obtener datos comerciales y catálogo de Pau. Para lanzamiento futuro, conectar la cuenta de su negocio bajo onboarding de titular y verificar requisitos/cobros/depósitos y webhook live, con variables correctas y prueba final autorizada. Mantener cerrada la tienda hasta entonces.
