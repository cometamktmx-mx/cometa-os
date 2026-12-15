# SQL histórico para revisión — no instalar automáticamente

Estas son copias literales de fuentes del commit local `1b651c5a0471b3877fd3ee93730a7d23cc8cf2f3`. Se conservan fuera de `supabase/migrations`, `supabase/rollbacks` y `supabase/tests`; no son una secuencia autorizada ni se han ejecutado por esta preparación. No ejecutar `supabase db push` como parte de esta preparación. Antes de cualquier aplicación se requieren cotejo por entorno, preimagen, permisos, efectos y retorno revisados. El retorno M11 elimina tablas y puede destruir datos.

| Fuente original | Copia de revisión | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `supabase/migrations/20261201100000_storefront_location_availability_m10.sql` | `instalacion/20261201100000_storefront_location_availability_m10.sql` | 15267 | `b44c15f4cea44d740c49d18975406ff31f38f64b4e6e09be42b6245e58c66a12` |
| `supabase/migrations/20261203174500_store_newsletter_m11.sql` | `instalacion/20261203174500_store_newsletter_m11.sql` | 6642 | `c819abe2103bde8392fad2dd8103b42a915d16809bd2cb0515139f5fa27f2c9f` |
| `supabase/rollbacks/20261203174500_store_newsletter_m11.sql` | `retorno/20261203174500_store_newsletter_m11.sql` | 557 | `9c9c16edd58f0d9632078f572290bdb598372e69f98f2cd5f59bd6f26469df89` |
| `supabase/tests/storefront_location_availability_m10_rollback.sql` | `ensayo/storefront_location_availability_m10_rollback.sql` | 22967 | `71692b68a2c4161b6070bbc0902d44a0447bd713320e9167b818f28ebfc35ed9` |

Estas copias satisfacen revisión estática de fuentes; no acreditan estado de ningún entorno ni sustituyen la selección/instalación SQL independiente.
