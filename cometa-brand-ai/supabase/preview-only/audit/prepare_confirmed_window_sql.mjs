import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';

// Generates atomic Preview-only wrappers without modifying either reviewed fixture.
// The output directory must be new or empty and lives outside the repository.
const out=process.argv[2];
if(!out || !out.startsWith('/private/tmp/magenta-confirmed-window-')) throw Error('EXPECTED_PRIVATE_TEMP_DIRECTORY');
mkdirSync(out,{recursive:true,mode:0o700});
const reviewed=[
 ['magenta_factory_rules_synthetic_setup.sql','2d6069bd9b05ebf1b4f5236506a0863624afb944b763aeb2668a901c150bc56a'],
 ['magenta_factory_rules_synthetic_cleanup.sql','817ad90d34fd4ae77a087be1f860d12d941fced3d8f7c59022ca45f26559636e']
];
const scripts=reviewed.map(([name,sha])=>{
 const b=readFileSync(join('supabase/preview-only/fixtures',name));
 if(createHash('sha256').update(b).digest('hex')!==sha)throw Error('FIXTURE_HASH_MISMATCH');
 const s=b.toString('utf8');
 if(!s.startsWith('begin;\n')||!s.endsWith('commit;\n'))throw Error('FIXTURE_TRANSACTION_MISMATCH');
 return s.slice('begin;\n'.length,-'commit;\n'.length);
});
const guard=`
do $$
declare b uuid; prior jsonb; afterrow jsonb; expected boolean := %EXPECTED%;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
   or current_user <> 'postgres' then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED'; end if;
 select id into b from public.brands where slug='magenta-preview' and status='active' for update;
 if not found then raise exception 'WINDOW_BRAND_UNAVAILABLE'; end if;
 if (select count(*) from public.store_payment_accounts a where a.brand_id=b and a.mode='test'
     and not a.active and a.preview_test_activation_snapshot is null) <> 1
   then raise exception 'WINDOW_TEST_ACCOUNT_NOT_RESTORED'; end if;
 if exists(select 1 from pg_trigger where tgrelid='public.store_settings'::regclass and not tgisinternal)
   then raise exception 'WINDOW_UNEXPECTED_SETTINGS_TRIGGER'; end if;
 select to_jsonb(s) into prior from public.store_settings s where brand_id=b for update;
 if not found or (prior->>'confirmed_checkout_required')::boolean is distinct from expected
   or (prior->>'factory_product_info_enabled')::boolean is distinct from false
   then raise exception 'WINDOW_SETTINGS_CONFLICT'; end if;
 if public.store_preview_test_unresolved_m9(b) then raise exception 'WINDOW_UNRESOLVED_ORDERS'; end if;
 update public.store_settings set confirmed_checkout_required=not expected
   where brand_id=b and confirmed_checkout_required=expected and factory_product_info_enabled=false;
 if not found then raise exception 'WINDOW_SETTINGS_CONFLICT'; end if;
 select to_jsonb(s) into afterrow from public.store_settings s where brand_id=b;
 if prior-'confirmed_checkout_required' is distinct from afterrow-'confirmed_checkout_required'
   or (afterrow->>'confirmed_checkout_required')::boolean is distinct from (not expected)
   then raise exception 'WINDOW_UNEXPECTED_SETTINGS_CHANGE'; end if;
end $$;
`;
const setup='begin;\n'+scripts[0]+guard.replace('%EXPECTED%','false')+'commit;\n';
// Operator must first restore and verify the live store hold, retire all open
// Preview deployment URLs, drain in-flight requests/events, and restore M9.
// SQL cannot attest any Vercel state and fails closed on unresolved orders.
const cleanup='begin;\n'+guard.replace('%EXPECTED%','true')+scripts[1]+'commit;\n';
for(const [name,s] of [['setup.sql',setup],['cleanup.sql',cleanup]]){
 writeFileSync(join(out,name),s,{flag:'wx',mode:0o600});
 console.log(name,createHash('sha256').update(s).digest('hex'));
}
