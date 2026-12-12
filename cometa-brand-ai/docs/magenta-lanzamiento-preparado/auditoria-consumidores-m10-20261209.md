# Inventario local de consumidores M10 — 9 de diciembre

**Lectura de código, no preflight productivo.** Se añadió `../../supabase/production-candidates/audit_m10_repository_consumers.mjs`, que recorre fuentes y migraciones permitidas sin conectarse a Supabase ni leer archivos de entorno. Produce únicamente rutas, números de línea, nombres de referencia y hashes de archivo. No modifica archivos ni sigue enlaces simbólicos. Las candidatas SQL permanecen bloqueadas y no se ejecutaron.

En el árbol local revisado había **24 archivos con menciones léxicas directas** de `store_settings`, `store_web_location_m10`, `store_cart_m6` o las cuatro RPC M3/M4/M5 afectadas. Una búsqueda independiente `rg -l` sobre las mismas raíces encontró también 24. Los resultados incluyen definiciones históricas, grants y llamadas: una mención no demuestra que un objeto esté instalado ni que sea invocado en producción. El inventario detecta además 21 archivos SQL con posibles `EXECUTE` y 10 fuentes con posibles llamadas RPC no literales; son candidatos para inspección manual, no conteos de consumidores de M10. Comentarios y código que no llega a ejecutarse también pueden coincidir.

La prueba `test_m10_repository_consumers.mjs` pasó sobre un directorio temporal con fuentes sintéticas: cubre referencias, identificación aproximada de SQL/RPC dinámicos, RPC literal y exclusión de `.env` y enlaces simbólicos. El chequeo sintáctico del escáner también pasó. La prueba no usa ni acredita una base real.

## Superficies identificadas

- Migraciones M3, M4, M5, M6, M7, M10 y M11; la proyección de imágenes generales, el orden editorial y el contexto de carrier. M11 sigue fuera del lanzamiento, pero su posible dependencia exige revisarse antes de alterar objetos compartidos.
- Migraciones **exclusivas de Preview** de cotización confirmada, límite de carrier y precio informativo. Son evidencia de dependencias, no archivos para ejecutar en producción. La cotización y carrier usan `store_settings%ROWTYPE`; M7 usa también esa forma y un `INSERT` sin lista de columnas. Las pruebas sintéticas de compatibilidad M7 documentadas en `m10_aislado_revision.md` no acreditan los demás consumidores.
- Tienda: portada, catálogo, ficha, validación y medios de bolsa, servidor de checkout y guard de checkout confirmado. La ruta nueva de medios también debe figurar en la matriz de versiones y aislamiento al revisar disponibilidad y publicación.
- Administración: Apariencia, operaciones, configuración de carrier y ficha web. La existencia de una ruta en el código no acredita su configuración ni sus permisos efectivos en producción.

## Límites y siguiente revisión

El escáner busca texto: no resuelve nombres construidos dinámicamente, dependencias entre funciones, vistas, triggers, tipos compuestos, llamadas de clientes externos, roles heredados ni definiciones efectivamente instaladas. Los números anteriores corresponden al árbol local con cambios en curso, no a un commit productivo congelado. Ejecutarlo otra vez sobre el commit candidato final, guardar su JSON fuera del repositorio y cotejar sus hashes con el artefacto que se pretenda desplegar.

Un responsable con acceso autorizado deberá contrastar los resultados con `pg_depend`, `pg_proc`, vistas, triggers, tipos, RLS, ACL/default ACL y privilegios efectivos del esquema real, sin seleccionar datos de clientes ni pedidos; revisar expresiones y SQL dinámico manualmente. Después se necesitan ensayos de instalación y reversión con el conjunto real autorizado, bajo concurrencia y con otras marcas, así como respaldo y restauración comprobados. Ni este inventario ni una búsqueda vacía autorizan retirar las guardias `M10_REVIEW_ONLY` o `M10_ROLLBACK_REVIEW_ONLY`.
