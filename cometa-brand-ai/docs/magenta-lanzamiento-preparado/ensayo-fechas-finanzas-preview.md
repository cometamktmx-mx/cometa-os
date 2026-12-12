# Ensayo transaccional de fechas de finanzas online

El 7 de diciembre de 2026 se ensayó exclusivamente en `ephmrsjnpkcgddulvckj`.
El DNS AAAA del proyecto coincidió con `inet_server_addr()`. La función candidata
no existía y la función de reporte base sí estaba instalada. Se usó el cuerpo
exacto de `20261208042421_store_online_finance_dates_v1.sql`, SHA-256
`094eee4bf8b4737c29b814ccc0384e7295178caa40407ad6d0ed17557eceb8d2`.

Dentro de `BEGIN` se creó temporalmente la función, dos marcas y dos sucursales
sintéticas, y se ejecutaron las aserciones registradas en
`supabase/tests/store_online_finance_dates_v1_preview_rollback.sql`. Pasaron
límites de día de Ciudad de México, cambio de horario de Nueva York (día de
23 horas), rangos inválidos, rechazo de sucursal de otra marca y de marca
inexistente, y privilegios:
`anon` y `authenticated` sin ejecución, `service_role` con ejecución. Las
proyecciones de las marcas sintéticas no incluyeron pedidos de otras marcas.
La función confía en el ámbito de marca del llamador `service_role`; la
autorización del operador corresponde al handler y no se ensayó aquí.

Se ejecutó `ROLLBACK`. La función volvió a estar ausente y quedaron cero marcas
o sucursales sintéticas. Las siguientes huellas MD5 agregadas, calculadas de
filas ordenadas sin extraer su contenido, y los conteos fueron iguales antes y
después:

| Objeto | Conteo | MD5 antes y después |
| --- | ---: | --- |
| Marcas | 1 | `0d6cb63fc1eaa3428ac36fad56c40ff9` |
| Sucursales | 1 | `a5e740cc377d105804757a583aae3c14` |
| Pedidos | 5 | `a238a5cb75c84c2787b11421ffd4fdf5` |
| Partidas | 5 | `9352f9f95f6136d92f1017020a4b0a92` |
| Políticas públicas | — | `ff2c5c8c5e7ca5eddb98cc97d40c6620` |
| Indicadores RLS de tablas públicas | — | `5821ea6c5024b37f10d8f84c4474c1a3` |

Posteriormente se aplicó en el mismo proyecto autorizado, con versión de ledger
`20261208042421`. Se repitieron después las aserciones sobre la RPC instalada,
sin DDL y en transacción con rollback, y se añadieron tres pedidos sintéticos
de dos marcas y tres sucursales mediante
`supabase/tests/store_online_finance_dates_v1_rows_preview_rollback.sql`.
Cada marca y sucursal devolvió únicamente sus propias filas, y el día siguiente
ninguna. Las llamadas directas como `anon` y `authenticated` fueron rechazadas;
como `service_role` funcionó. Las huellas anteriores también quedaron iguales;
se cotejaron además cotizaciones (17, MD5 `9f5a2221fcd5977c20e7c97ef5917978`),
eventos (10, `b8852cfae91ab25f9a2f950325273b33`) y notificaciones (10,
`b3fea57d18999fd80d6f7397c37a7267`), con conteos y huellas iguales antes y
después. El ensayo prueba fechas y aislamiento con datos sintéticos, no pagos
ni reconciliación reales.
Producción está fuera de este ensayo y de la aplicación.
