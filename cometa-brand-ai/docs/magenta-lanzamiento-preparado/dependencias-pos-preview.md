# Dependencias del cotizador POS canónico en Preview

**Inventario de preparación; aún no se aplicó ninguna dependencia.** Destino de única escritura autorizada: `ephmrsjnpkcgddulvckj`, confirmado el 7 de diciembre por coincidencia de DNS AAAA `db.ephmrsjnpkcgddulvckj.supabase.co` con `inet_server_addr()`. No ejecutar en producción.

## Estado real observado

En el esquema `public` de pruebas existen `pos_business_profiles`, `pos_products`, `pos_product_variants`, `pos_locations`, `pos_customers` y `pos_staff`; sus políticas y banderas de RLS no se deben modificar. La marca `magenta-preview` está activa y tiene perfil `retail`. No existen `pos_retail_rules`, `pos_factory_prices`, `pos_customer_factory_benefits`, `pos_require_retail_profile_v1`, `pos_retail_quote_customer_v1` ni `pos_retail_quote_v1`.

El ACL por defecto de tablas y funciones nuevas en `public` concede privilegios a `anon` y `authenticated`; toda preparación debe revocarlos **dentro de la misma transacción** antes de que los objetos queden disponibles. La definición de producción del motor es `SECURITY DEFINER`, usa `search_path=public` y referencia `public.pos_retail_rules%ROWTYPE`: una tabla temporal o homónima en otro schema no conserva esa definición canónica. La función guest envoltorio llama al motor con cliente nulo, y no debe aceptar o inferir beneficios particulares de clientes.

## Fuentes versionadas relevantes y alcance no relacionado

| Archivo | SHA-256 | Parte relevante y riesgos de aplicar el archivo completo |
| --- | --- | --- |
| `20261017120000_pos_retail_orders_v1.sql` | `276bbaeab989f946f04c16fe7ecea19c3bb170467ac96ea685bd11fb14201d49` | Crea reglas, precios y cotizador inicial, pero también crea tablas de órdenes, cobros y peticiones, habilita RLS en seis tablas nuevas y define otras RPC. |
| `20261017180000_pos_per_piece_discount.sql` | `ce9f2ab752d14e0d7f01c70d4091df55cb9e1453dcdff0ba898f3e706397cff2` | Incorpora modo y descuento por pieza y actualiza cotización; también modifica flujos de venta y reglas. |
| `20261018180000_pos_retail_open_box.sql` | `f3518da887e4252b46ada13f0769eccf3c66469815fefd03cc60517ce5b94de6` | Define comprobación de perfil Retail, pero también añade columnas, modifica órdenes y contiene un cambio condicional para Magenta producción. |
| `20261019193000_pos_product_discount_override.sql` | `753bccc566c0f7c64e234a8d5782128f201e8cf80c0bbaa4747cc70e99e95279` | Añade excepciones por producto; el archivo contiene además una actualización condicional para Magenta producción. |
| `20261020001000_pos_customer_factory_benefit.sql` | `d14ab4a6d2167c2be231a5866daec2b9938be4e3b6a681d7802d334e0fc6770d` | Construye el motor sensible a cliente y wrapper invitado; también crea tablas de beneficios, habilita RLS en ellas, altera `pos_sales` y cambia otros flujos. |

La [definición registrada de las funciones canónicas](ensayo-mayoreo-pos/pos-quote-production-definition.sql) contiene solo código, sin datos de clientes ni pedidos; SHA-256 `85df90a5a7c31e22036af9a919a4ab95c288c585a47271938049ab3a38f571e0`. El cotejo actual de `pg_get_functiondef` en producción, con DNS y rol de solo lectura verificados, produjo `601ee365fcfae54b5a450abab2ac2236` para el motor, `656574e8e8394eb0cbd7529849d778ff` para el wrapper y `41d9d702ba6159ce8f61a120b01f5330` para la función de perfil.

## Candidata preparada, no aplicada

[`20261208211000_preview_pos_quote_dependencies_v1.sql`](../../supabase/migrations/20261208211000_preview_pos_quote_dependencies_v1.sql), SHA-256 `d30bc75c37aa9b3bf4c0e353850a0fbc3aaccc48b85cfe88ddc172534f21c90b`, ensambla las tres tablas y tres funciones mínimas a partir de las fuentes indicadas. Exige el rol y la dirección observada de pruebas y falla si el objeto ya existe o falta una tabla base. Las tres tablas **nuevas** habilitan RLS sin políticas; `anon` y `authenticated` no reciben permisos. `service_role` recibe únicamente SELECT de esas tablas y EXECUTE de las funciones; los consumidores que toman bloqueos deben hacerlo dentro de una función `SECURITY DEFINER` del propietario, no confiar en permisos directos de escritura para el rol de servicio. No crea reglas ni excepciones, ni modifica datos existentes. El script de ensamblado rechaza sobrescribir la candidata.

El ensayo local desechable, sin red y con datos sintéticos, pasó los casos 49/50/51, combinación de variantes, separación de modelos, excepción de producto, cero, beneficio de cliente, invitado, aislamiento por marca y ACL/RLS; también comparó las huellas de los dos cotizadores con las definiciones canónicas. Se sustituyó únicamente el guard de IP en la copia efímera del contenedor, ya que usa socket local: el SQL guardado no se modificó. [Fixture y ejecutor](ensayo-mayoreo-pos/candidate-local-run.sh). El ensayo no acredita la aplicación en Preview ni un pedido real. Sigue pendiente la aclaración expresa para habilitar RLS en tablas nuevas y la revisión del seed de pruebas por separado.

Para revertir, primero detener y retirar los consumidores que dependan de estas funciones, guardar inventario de dependencias y respaldar cualquier regla, precio o beneficio creado después. Con autorización y tras comprobar que no existen datos ajenos a los ensayos que deban conservarse, eliminar sin `CASCADE` el wrapper, el motor y el helper nuevos, y después las tres tablas nuevas en orden de dependencias. Si existen dependencias o datos no reconciliados, detenerse; no borrar registros históricos ni cambiar RLS o políticas previas. Esta reversión no anula ni revierte pedidos, pagos, snapshots o inventario. Versionar por separado la reversión antes de cualquier aplicación permanente.

## Propuesta de revisión

Revisar si la autorización permite habilitar RLS **solo en tablas nuevas**, sin alterar el estado de RLS ni las políticas de ninguna tabla existente. Se pidió aclaración y no debe suponerse la respuesta. Si se autoriza, preparar una migración versionada aditiva exclusivamente de pruebas con:

1. Precondiciones que fallan si cualquiera de los objetos nuevos ya existe, si las tablas/perfil base faltan o si el destino no fue confirmado por operador. No depender de `current_database()` para distinguir proyectos que se llamen igual.
2. Crear los objetos mínimos derivados de las secciones versionadas para reglas, precios y beneficios, habilitando RLS solo en esas tablas nuevas, sin añadir políticas; revocar privilegios de acceso a `PUBLIC`, `anon` y `authenticated` y conceder al rol de servicio solo lo necesario. No copiar clientes ni datos productivos.
3. Instalar únicamente la función de perfil Retail y las dos definiciones canónicas cotejadas; restringir EXECUTE a `service_role` y propietario, conservando los permisos y funciones existentes. No importar ventas, órdenes, caja o seeds de las migraciones fuente.
4. Insertar exclusivamente reglas y excepciones sintéticas para la marca de pruebas, con IDs reales de productos **de pruebas** obtenidos del proyecto y bajo comprobaciones de identidad y marca. No usar IDs productivos ni sobreescribir filas si existieran. Registrar hashes y estado previo y posterior de las prendas, inventario, Apariencia y otros registros existentes.
5. Ensayar 49/50/51 unidades, variantes del mismo modelo, modelos distintos, excepción sintética, otra marca y rol no autorizado, fallo seguro sin regla y repetición. Comprobar que wrapper invitado no recibe `customer_id`. Ensayo local aislado antes de aplicar y ensayo transaccional en pruebas después, con rollback y evidencia externa de restauración.

Las tablas de beneficio y reglas contienen configuración sensible. Si no se permite RLS en objetos nuevos, no exponerlas en `public` ni sustituir el motor canónico por un stub; preparar un entorno PostgreSQL desechable privado para ensayos y dejar claramente pendiente la integración contra el esquema real.

## Reversión propuesta

Primero desactivar los consumidores web nuevos y asegurar que ningún pedido en curso necesite el cotizador. Tras respaldo y autorización: eliminar únicamente funciones nuevas y luego tablas nuevas, en orden de dependencias, sin `CASCADE`, verificando previamente dependencias y que no haya reglas o precios nuevos ajenos al fixture. No eliminar datos ni permisos anteriores ni modificar el ledger. Una reversión de funciones no revierte snapshots, pagos, pedidos o inventario. Registrar la compensación en una migración versionada separada; no está creada ni ejecutada.
