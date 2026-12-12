# Borrador de SQL productivo: revisión, no ejecutar

Estado: **bloqueado y no aprobable todavía**. Los seis archivos de
`supabase/production-candidates/` lanzan deliberadamente
`PRODUCTION_CANDIDATE_NOT_RELEASED` antes de bloquear tablas. No forman
parte de `supabase/migrations`, y no son una instrucción para ejecutar SQL
en producción. La autorización recibida permite preparar el paquete; no
permite instalarlo. No se aplicó ninguno en producción.

## Alcance investigado

La inspección del esquema y ledger de `zhtagqrzyovsrmsicaot` fue de solo
lectura. El motor `pos_retail_quote_v1`, sus tablas canónicas y
`pos_retail_quote_customer_v1` existen; sus cuerpos coinciden con Preview.
Faltan el contexto de paquetería, sus funciones y columnas asociadas, la
cotización confirmada y la función de selección de sucursal M10. La presencia
de un motor y la igualdad del cuerpo de una función no acreditan equivalencia
de permisos, configuración ni comportamiento integral.

La migración M10 existente altera funciones compartidas: una tienda de otra
marca sin sucursal web puede pasar de disponibilidad agregada a desconocida.
Por ello no se propone instalar esa versión global sin más. Se está evaluando
una alternativa aislada por marca; cualquier cambio exige revisión conjunta y
nuevas pruebas con las candidatas de checkout. El preflight actual todavía
exige las huellas de M10 de Preview y no sirve para esa alternativa.

Las tres piezas preparadas, a partir de cuerpos versionados de Preview, son:

| Archivo candidato | Finalidad | Dependencias aún por demostrar |
| --- | --- | --- |
| `20261210010000_store_pos_confirmed_quote_candidate.sql` | Cotización del POS y pedido con importe confirmado; flag inicialmente falso y trigger de protección. | M10 aislado, contexto y esquema de paquetería, metadatos y permisos exactos de funciones dependientes. |
| `20261210011000_store_carrier_quote_claim_candidate.sql` | Reclamación interna para controlar duplicados de cotizaciones. | La primera pieza y contexto. Debe abortar si existen claims anteriores con el mismo proveedor; se requiere una defensa consistente ante cambios concurrentes del flag. |
| `20261210012000_store_factory_product_info_candidate.sql` | Información pública de precio de fábrica, con flag inicialmente falso. | La primera pieza y M10 aislado; las rutas públicas deben mantener elegibilidad y marca. |

El contexto de paquetería y sus dependencias requieren sus propias
candidatas revisadas: no deben deducirse de la existencia de los archivos
anteriores. Ninguna de estas piezas configura la cuenta de Pau, habilita
cobros ni autoriza guías. El cierre de compra depende además de las
integraciones, credenciales y pruebas indicadas en el paquete operativo.

## Bloqueos de seguridad antes de una propuesta ejecutable

1. Revisar firmas, propietarios, `SECURITY DEFINER`, `search_path`,
   volatilidad, paralelismo, ACL completas normalizadas y privilegios
   efectivos, incluyendo membresías de roles, contra el estado real vigente.
   El hash del cuerpo por sí solo no garantiza la misma autoridad.
2. Verificar ausencia de claims ajenos `CARRIER_CLAIM_V1` antes de instalar
   el limitador; ensayar cambios concurrentes de configuración y peticiones
   en curso. Drenar todos los despliegues que puedan usarlos al apagar flags.
3. Completar el preflight y probar cambios ajenos posteriores: comentarios,
   permisos, índices, constraints, estadísticas, valores NULL y cambios de
   atributos. Un `DROP COLUMN` sin CASCADE puede borrar dependencias locales.
4. Revisar los locks y su impacto en las demás marcas. El trigger consulta
   `store_settings FOR SHARE` incluso si el flag está apagado; instalación y
   reversión adquieren locks sobre tablas compartidas. Se requiere ventana,
   monitoreo, límite de espera y ensayo de concurrencia antes de aprobarlos.
5. Identificar y aislar todas las rutas consumidoras, dependencias dinámicas,
   versiones anteriores y eventos pendientes. Las transacciones SQL no
   revierten por sí solas despliegues, peticiones ni procesos externos.

Los archivos de `rollback/` también están bloqueados y son **borradores,
no una reversión aprobada**. Su secuencia semántica sería información de
fábrica, claim y luego cotización confirmada, no el orden lexicográfico de
sus nombres actuales. Nunca ejecutarlos en lote. Antes de cualquier
reversión hay que corregir y ensayar las guardas, preservar pedidos, claims,
pagos y reembolsos, drenar usuarios y eventos, y preparar restauración desde
respaldo comprobado. Cualquier ejecución requerirá aprobación explícita.

## Evidencia y límites

Los cuerpos de las tres piezas proceden de los archivos de Preview con SHA256
verificados por `scripts/test-magenta-production-candidate-packaging.mjs`.
`scripts/test-magenta-production-candidate-guard.mjs` ensaya en PostgreSQL
desechable sin red el rechazo de destino incorrecto y el bloqueo de liberación
antes de adquirir locks. `scripts/test-magenta-production-candidates-local.mjs`
ensaya los cuerpos y algunas condiciones de reversión con datos sintéticos;
para ello elimina los preflights o la barrera **solo en copias temporales**.
No acredita el preflight productivo, el esquema completo real, la reversión
segura, Stripe, Skydropx ni la interacción de todas las marcas. Las pruebas
deben repetirse al resolver los bloqueos, antes de solicitar aprobación.
