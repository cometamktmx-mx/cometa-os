import 'server-only';

// This rollout is limited to the authorized isolated TEST Preview.
export function refundSummaryEnabled(slug:string,application:'storefront'|'admin',env:Record<string,string|undefined>=process.env):boolean {
 const url=application==='storefront'?env.STOREFRONT_SUPABASE_URL:application==='admin'?env.NEXT_PUBLIC_SUPABASE_URL:undefined;
 return env.VERCEL_ENV==='preview'&&slug==='magenta-preview'&&
  url==='https://ephmrsjnpkcgddulvckj.supabase.co'&&
  (!env.STOREFRONT_SUPABASE_URL||!env.NEXT_PUBLIC_SUPABASE_URL||env.STOREFRONT_SUPABASE_URL===env.NEXT_PUBLIC_SUPABASE_URL)&&
  env.STOREFRONT_PAYMENTS_MODE==='test'&&env.STOREFRONT_LIVE_ENABLED==='false'&&
  /^sk_test_\S+$/.test(env.STOREFRONT_STRIPE_TEST_SECRET_KEY??'');
}
