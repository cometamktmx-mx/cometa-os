// Execute only inside the disposable fixture database created by test-storefront-m6-local.mjs.
// The caller must apply M10 there after all earlier M4–M6 assertions have completed.
import assert from 'node:assert/strict';

export async function certifyLocationAvailability({sql, quote, ids, variant2, variant3, branch2}) {
  const json = async q => JSON.parse(await sql(q));
  const catalog = async q => json(`set role anon;select brand_storefront_catalog_m4('m1-brand',${quote(JSON.stringify(q))})`);
  const detail = async () => json(`set role anon;select brand_storefront_product_m5('m1-brand','${ids.product}')`);
  const validate = async (variant, quantity = 1) => json(`set role anon;select coalesce(brand_storefront_bag_validate_m5('m1-brand','${ids.product}','${variant}',${quantity}),'null'::jsonb)`);
  const cart = async (variant, quantity = 1) => json(`set role service_role;select store_cart_m6('m1-brand',${quote(JSON.stringify([{productId:ids.product,variantId:variant,quantity}]))})`);
  const selected = async () => (await catalog({q:'algodón'})).products.find(p => p.id === ids.product);

  // Inventory exists in another branch but not in the store's selected branch.
  await sql(`update pos_inventory set quantity=0,reserved_quantity=0 where variant_id='${variant2}' and location_id='${ids.location}'; update pos_inventory set quantity=5,reserved_quantity=0 where variant_id='${variant2}' and location_id='${branch2}'`);
  let product = await selected(), d = await detail();
  assert.equal(product.colors.find(c => c.name === 'Rosa').available, false);
  assert.equal(d.product.variants.find(v => v.id === variant2).available, false);
  assert.equal(await validate(variant2), null);
  assert.equal((await cart(variant2)).items[0].available, false);
  assert.equal((await catalog({color:'Rosa',size:'M',available:true})).total, 0);

  // Physical quantity is not available when it is already reserved.
  await sql(`update pos_inventory set quantity=2,reserved_quantity=2 where variant_id='${variant2}' and location_id='${ids.location}'`);
  assert.equal((await selected()).colors.find(c => c.name === 'Rosa').available, false);
  assert.equal((await detail()).product.variants.find(v => v.id === variant2).available, false);
  assert.equal(await validate(variant2), null);
  assert.equal((await cart(variant2)).items[0].available, false);

  // One unreserved unit matches catalog, detail, bag and checkout; two do not.
  await sql(`update pos_inventory set quantity=2,reserved_quantity=1 where variant_id='${variant2}' and location_id='${ids.location}'`);
  assert.equal((await selected()).colors.find(c => c.name === 'Rosa').available, true);
  assert.equal((await detail()).product.variants.find(v => v.id === variant2).available, true);
  assert.equal((await validate(variant2)).quantity, 1);
  assert.equal(await validate(variant2, 2), null);
  assert.equal((await cart(variant2)).items[0].available, true);
  assert.equal((await cart(variant2, 2)).items[0].available, false);
  assert.equal((await detail()).product.variants.find(v => v.id === variant3).available, false, 'other color remains unavailable');
  assert.equal((await catalog({color:'Rosa',size:'M',available:true})).total, 1);
  assert.equal((await catalog({color:'Negro',available:true})).total, 0);

  // No configured location means unknown, never an affirmative or sold-out claim.
  await sql(`delete from store_checkout_configuration where brand_id='${ids.brand}'`);
  product = await selected(); d = await detail();
  assert.equal(product.available, null);
  assert.equal(product.colors.find(c => c.name === 'Rosa').available, null);
  assert.equal(d.product.variants.find(v => v.id === variant2).available, null);
  assert.equal(await validate(variant2), null);
  const unconfigured = await cart(variant2);
  assert.equal(unconfigured.configurationReady, false);
  assert.equal(unconfigured.items[0].available, null);
  assert.equal((await catalog({color:'Rosa',available:true})).total, 0);
  assert.equal(await sql("select has_function_privilege('anon','public.store_web_location_m10(text)','execute')"), 'f');
  console.log('PASS M10: selected branch, reservations, quantity, color/size, other branch, unconfigured state and helper permissions');
}
