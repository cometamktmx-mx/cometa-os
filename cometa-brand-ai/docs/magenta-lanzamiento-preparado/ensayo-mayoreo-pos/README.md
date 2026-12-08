# Ensayo local de cotización POS

La carpeta contiene únicamente un esquema y filas sintéticas, dos definiciones SQL del motor POS sin datos sensibles, aserciones y un runner. No es una migración, no modifica Supabase y no contiene clientes ni pedidos reales. La definición del motor se obtuvo como metadato de producción el 7 de diciembre de 2026; sus huellas `md5(pg_get_functiondef(...))` fueron:

- `pos_retail_quote_customer_v1`: `601ee365fcfae54b5a450abab2ac2236`.
- `pos_retail_quote_v1`: `656574e8e8394eb0cbd7529849d778ff`.

Desde `cometa-brand-ai`, con Docker y la imagen ya instalada, ejecutar exclusivamente:

```sh
docker run --rm --network none --user postgres \
  -v "$(pwd)/docs/magenta-lanzamiento-preparado/ensayo-mayoreo-pos:/inputs:ro" \
  --entrypoint sh public.ecr.aws/supabase/postgres:17.6.1.155 /inputs/run.sh
```

El PostgreSQL temporal usa socket local, sin red ni puertos. El esquema mínimo sustituye la comprobación de perfil Retail por un stub; no reproduce RLS, inventario ni reserva reales, tienda, entrega o Stripe. Las aserciones del motor POS cubren 49/50/51 piezas, combinación de variantes del mismo producto, separación de modelos, excepción sintética por producto, precio cero, invitado sin beneficio de cliente y otra marca. El 7 de diciembre pasó el ensayo local.

`adapter-synthetic.sql` y sus dos archivos de aserciones modelan por separado una posible adaptación del precio POS a centavos web y su huella, con modo legado ficticio para otra tienda. Prueban 49/50/51, importes, excepción, rechazo explícito de precio unitario cero, huella vencida sin pedido ni reserva ficticia, recuperación del snapshot original y dos intentos simultáneos con un único pedido/reserva ficticios. El adaptador y su tabla son solo fixtures: **no son M6/M7 ni una migración**, y no demuestran integración de la tienda, autorización, locks productivos, RLS, Stripe o webhooks. La política de artículos a cero sigue pendiente de decidir y verificar; no se afirma que Stripe siempre los rechace.
