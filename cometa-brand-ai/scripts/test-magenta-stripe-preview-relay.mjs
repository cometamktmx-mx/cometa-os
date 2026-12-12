import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {relay} from '../supabase/preview/stripe-test-relay/relay.mjs';

const brand='11111111-1111-4111-8111-111111111111',now=Date.now(),secret='whsec_fixtureOnly';
const env={MAGENTA_TEST_RELAY_ENABLED:'true',MAGENTA_PREVIEW_STRIPE_SIGNING_SECRET:secret,
 MAGENTA_PREVIEW_VERCEL_BYPASS_SECRET:'fixtureOnlyNotARealBypassSecret',MAGENTA_TEST_CONNECTED_ACCOUNT:'acct_Fixture',
 MAGENTA_TEST_BRAND_ID:brand,MAGENTA_TEST_RELAY_EXPIRES_AT:new Date(now+60_000).toISOString()};
const stripe=new Stripe('sk_test_fixtureOnly'),event={id:'evt_Fixture',livemode:false,type:'checkout.session.completed',account:'acct_Fixture',
 data:{object:{object:'checkout.session',metadata:{store_brand_id:brand}}}};
let forwarded=[];
const transport=async(url,options)=>{forwarded.push({url,options});return new Response(null,{status:200})};
const call=async(data=event,options={})=>{
 const body=typeof data==='string'?data:JSON.stringify(data);
 const timestamp=options.timestamp??Math.floor(now/1000);
 const signature=options.signature??stripe.webhooks.generateTestHeaderString({payload:body,secret,timestamp});
 return relay(new Request('https://edge.example.test/relay',{method:options.method??'POST',headers:{'stripe-signature':signature},...(options.method==='GET'?{}:{body})}),options.env??env,options.transport??transport,now);
};
let r=await call();assert.equal(r.status,204);assert.equal(forwarded.length,1);
assert.equal(forwarded[0].url,'https://magenta-storefront-launch-test-git-658758-cometa-os-s-projects.vercel.app/api/stripe/connect-webhook');
assert.equal(new TextDecoder().decode(forwarded[0].options.body),JSON.stringify(event));
assert.equal(forwarded[0].options.headers['x-vercel-protection-bypass'],env.MAGENTA_PREVIEW_VERCEL_BYPASS_SECRET);
assert.equal(forwarded[0].options.redirect,'manual');
const originalSignature=forwarded[0].options.headers['stripe-signature'];
assert.equal(stripe.webhooks.constructEvent(JSON.stringify(event),originalSignature,secret).id,event.id);
assert.equal((await call()).status,204);assert.equal(forwarded.length,2); // downstream owns idempotency, even for retries
for(const item of [
 {data:event,options:{method:'GET'},status:405},
 {data:event,options:{env:{...env,MAGENTA_TEST_RELAY_ENABLED:'false'}},status:503},
 {data:event,options:{env:{...env,MAGENTA_TEST_RELAY_EXPIRES_AT:new Date(now-1).toISOString()}},status:503},
 {data:event,options:{env:{...env,MAGENTA_TEST_RELAY_EXPIRES_AT:new Date(now+2*86_400_000).toISOString()}},status:503},
 {data:event,options:{timestamp:Math.floor(now/1000)-301},status:400},
 {data:event,options:{signature:'t=1,v1='+ '0'.repeat(64)},status:400},
 {data:{...event,livemode:true},options:{},status:400},
 {data:{...event,account:'acct_Other'},options:{},status:200},
 {data:{...event,data:{object:{object:'checkout.session',metadata:{store_brand_id:'other'}}}},options:{},status:503},
 {data:{...event,data:{object:{object:'checkout.session'}}},options:{},status:503},
 {data:{...event,type:'refund.created',data:{object:{object:'not-refund'}}},options:{},status:503},
 {data:event,options:{transport:async()=>new Response(null,{status:302})},status:503},
 {data:event,options:{transport:async()=>new Response(null,{status:503})},status:503},
 {data:event,options:{transport:async()=>{throw Error('fixture network')}},status:503},
]){forwarded=[];r=await call(item.data,item.options);assert.equal(r.status,item.status);assert.equal(forwarded.length,0);assert.equal(await r.text(),'');}
for(const type of ['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired']){
 forwarded=[];r=await call({...event,type});assert.equal(r.status,204);assert.equal(forwarded.length,1);
 for(const object of [{object:'checkout.session'},{object:'checkout.session',metadata:{store_brand_id:'other'}},{object:'other'}]){forwarded=[];r=await call({...event,type,data:{object}});assert.equal(r.status,503);assert.equal(forwarded.length,0);assert.equal(await r.text(),'');}
}
for(const type of ['refund.created','refund.updated','refund.failed']){
 forwarded=[];r=await call({...event,type,data:{object:{object:'refund'}}});assert.equal(r.status,204);assert.equal(forwarded.length,1);
 forwarded=[];r=await call({...event,type,data:{object:{object:'other'}}});assert.equal(r.status,503);assert.equal(forwarded.length,0);
}
forwarded=[];r=await call({...event,type:'account.updated',data:{object:{object:'account',id:'acct_Fixture',metadata:{store_brand_id:brand,store_mode:'test'}}}});assert.equal(r.status,204);assert.equal(forwarded.length,1);
for(const object of [{object:'account',id:'acct_Fixture',metadata:{store_brand_id:brand,store_mode:'live'}},{object:'account',id:'acct_Fixture'},{object:'account',id:'acct_other',metadata:{store_brand_id:brand,store_mode:'test'}},{object:'other'}]){forwarded=[];r=await call({...event,type:'account.updated',data:{object}});assert.equal(r.status,503);assert.equal(forwarded.length,0);assert.equal(await r.text(),'');}
forwarded=[];r=await call({...event,type:'some.unsubscribed.event'});assert.equal(r.status,200);assert.equal(forwarded.length,0);
forwarded=[];r=await call('x'.repeat(1_000_001));assert.equal(r.status,400);assert.equal(forwarded.length,0);
console.log('PASS temporary Stripe TEST relay: SDK-signed raw bytes, mode/account/brand, expiry, tampering, retry and refund; network and credentials simulated.');
