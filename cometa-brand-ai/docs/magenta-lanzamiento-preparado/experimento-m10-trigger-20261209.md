# M10: experimento sintético de reversión y reinstalación

**Solo investigación local. No es una migración ni un procedimiento listo para producción.** Las candidatas de `supabase/production-candidates/` conservan sus abortos incondicionales. No se ha aplicado este experimento a Preview ni a producción y no autoriza cambios de RLS, políticas o datos.

El generador `../../supabase/production-candidates/test_m10_trigger_rollback_prepare.mjs` deriva una copia temporal de las pruebas existentes y de la candidata de revisión: retira sus guardias únicamente de esa copia para un clúster sintético, sustituye la restricción de reversión por un trigger y ensambla una reinstalación experimental. `test_m10_trigger_rollback_races.sh` requiere PostgreSQL 17 desechable, sin conexiones de red, y usa exclusivamente esos datos ficticios. El ensayo no toca los archivos SQL candidatos ni sobrescribe migraciones aplicadas.

## Resultado observado

En un contenedor local de PostgreSQL 17 sin red, con tres marcas y productos, sucursales, variantes e inventario sintéticos:

- Las cinco proyecciones conservaron las respuestas iniciales para marcas ajenas con y sin sucursal web, tanto antes como después de activar el opt-in ficticio; se conservaron las comprobaciones previas de OID, metadatos y ACL de los puntos públicos.
- Una escritura que mantenía el flag activo obtuvo primero su bloqueo y la reversión agotó el `lock_timeout`; no procedió sobre una lectura obsoleta.
- Cuando la reversión obtuvo primero `ShareRowExclusiveLock` sobre `store_settings`, una consulta `SELECT` terminó dentro de 1,2 segundos, pero una escritura de otra marca agotó su plazo de 800 ms. El trigger rechazó una activación concurrente y un `INSERT` con flag verdadero. Por tanto el experimento **sigue interrumpiendo escrituras de otras marcas** durante la transacción.
- La reinstalación de prueba conservó el trigger, restauró los cinco wrappers y sustituyó su cuerpo por una función que devuelve la fila antes del commit. Una activación concurrente esperó y solo pasó después; la salida para Magenta usó la sucursal web y las dos marcas ajenas conservaron la respuesta inicial. Ambas transacciones permitieron el `SELECT` con el lock observado.
- Un intento anterior que ejecutaba `DROP TRIGGER` durante reinstalación mostró `AccessExclusiveLock` y el `SELECT` agotó su plazo. La versión finalmente ensayada conserva el trigger y evita ese `DROP`.
- Un `GRANT` privilegiado concurrente recibió `tuple concurrently updated`; al reintentarlo después del commit, la ACL cambió. La comprobación previa no impide alteraciones administrativas posteriores y no garantiza la ACL efectiva.

Comando de resultado final: `PASS synthetic M10: readers continue, other-brand writes wait, flag barrier, reinstall and tenant outputs`; también se confirmó la limitación de `GRANT` posterior. El error de concurrencia no implica que PostgreSQL serialice o rechace todas las variantes de DDL y permisos.

En la ampliación posterior del ensayo, una ACL predeterminada otorgó `EXECUTE` sobre funciones auxiliares que debían ser privadas a un rol adicional. La ejecución se detuvo antes de cerrar esa revisión y una prueba de carrito entre cambios de flag no había producido el resultado esperado; ninguna de las dos condiciones se considera resuelta ni sustituida por el PASS anterior. Mantener bloqueadas las candidatas hasta corregir y verificar permisos efectivos y el comportamiento de carrito, incluida concurrencia.

## Límites que impiden liberarlo

1. El trigger no puede tomarse como barrera universal: faltan revisión de propietarios, roles heredados, `SECURITY DEFINER`, permisos efectivos y de los actores que puedan deshabilitarlo o cambiar su función. El ensayo solo comprueba los roles y definiciones sintéticos.
2. La reinstalación conserva un trigger con cuerpo inocuo. El prototipo no implementa una segunda reversión completa ni verifica de forma productiva su integridad y dependencia: no retirar la restricción/guardia candidata para sustituirla por este experimento.
3. El lock bloquea escrituras de **todas** las marcas. `lock_timeout` limita la espera propia de adquisición y `statement_timeout` cada sentencia; ninguno demuestra un límite de tiempo para toda la transacción o para terceros. Faltan coordinación de ventana, drenaje y medición realista.
4. Las comprobaciones de catálogos, cuerpos y ACL no serializan todos los `GRANT`, DDL, propietarios o clientes externos. Falta un protocolo verificable de exclusión y comprobaciones antes y después de la ventana.
5. No se ensayaron órdenes, cotizaciones, pagos o eventos reales en curso, ni se demuestra que el cálculo de carrito y la reserva atraviesen una activación o reversión sin cambiar sucursal. Deben revisarse snapshots y carreras de las rutas confirmadas y heredadas con datos sintéticos adicionales y después en una restauración autorizada.
6. La IP y el usuario no identifican inequívocamente el proyecto. Falta confirmar identidad y esquema productivos en el momento de la operación, ensayar respaldo y restauración autorizados y preparar una reversión compensatoria completa. Ningún resultado local acredita esas condiciones.

La acción productiva sigue pendiente de revisión y autorización expresa, y no debe automatizarse con `db push`.
