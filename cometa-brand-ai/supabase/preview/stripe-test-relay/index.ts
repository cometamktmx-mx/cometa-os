import { relay } from './relay.mjs';

declare const Deno: {
  serve(handler: (request: Request) => Promise<Response>): void;
  env: { get(name: string): string | undefined };
};

// Deliberately no request/response logging. This endpoint is temporary and its
// own Stripe signature validation replaces Supabase JWT verification. Read
// only the dedicated names, never enumerate unrelated project secrets.
const names=['MAGENTA_TEST_RELAY_ENABLED','MAGENTA_PREVIEW_STRIPE_SIGNING_SECRET',
 'MAGENTA_PREVIEW_VERCEL_BYPASS_SECRET','MAGENTA_TEST_CONNECTED_ACCOUNT','MAGENTA_TEST_BRAND_ID',
 'MAGENTA_TEST_RELAY_EXPIRES_AT'];
Deno.serve(request => relay(request, Object.fromEntries(names.map(name=>[name,Deno.env.get(name)]))));
