// npm run test:subscription -- [--live] [path-to-installed-service]
// Synthetic credentials, local PostgreSQL, no production ledger or customer prompts.
// --live sends only the small, fixed fixtures below to the existing loopback GPU bridges.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pgliteStores } from '../test/helpers/pglite-store.mjs';

const live = process.argv.includes('--live');
const [input] = process.argv.slice(2).filter(x => x !== '--live');
const source = input ? resolve(input) : join(process.env.LOCALAPPDATA, 'SignalREACH', 'accounts-service', 'service');
// Keep gateway logging and caches out of the actual installation.
const scratch = await mkdtemp(join(import.meta.dirname, '.subscription-check-'));
after(() => rm(scratch, { recursive: true, force: true }));
for (const file of await readdir(source)) {
  if ((file.endsWith('.mjs') && !file.endsWith('.test.mjs')) || file === 'payments')
    await cp(join(source, file), join(scratch, file), {recursive:true});
}
const load = name => import(pathToFileURL(join(scratch, name)));
const { createAccountService } = await load('server.mjs');
const { SupabaseAccountStore } = await load('supabase-store.mjs');
const { digest } = await load('store.mjs');
const { emailCodeHash } = await load('email.mjs');
const { McpServerRegistry } = await load('mcp-server-registry.mjs');
const { PLUS_DEFAULTS } = await load('payments/plus.mjs');
const db = pgliteStores({Store: SupabaseAccountStore, requiredMigration:'_rch_chat_retry_period.sql'});
const pig = 'qwen4-35b-petpig', strata = 'qwen4-35b';
const selector = 'Qwen4-35B-A3B';
const supported = new Map([[pig,selector],[strata,'qwen4-35b-a3b-w4a16'],
  ['bge-m3','bge-m3'],['bge-reranker-v2-m3','bge-reranker-v2-m3'],['d3-nano','vllm-sr/d3-nano']]);
const models = [...supported].map(([id,model]) => ({id, provider:'Fixture', access:'requests',
  metered:true, bridge:{kind:'gpu',model}}));
models.push({id:'glm-5.3',adminOnly:true,provider:'REACH Subscription',access:'requests',
  metered:true,bridge:{kind:'codegpt-direct',model:'ox-alpha'}});
const subscription = {basic:{id:'basic-wallet',includedRequests:1500,priceUsdMicros:15000000},
  overageUsdMicrosPerRequest:10000,proEnabled:false};
const lookup = {type:'function',function:{name:'lookup_color',description:'Look up a color code',
  parameters:{type:'object',properties:{color:{type:'string'}},required:['color']}}};
const tools = [lookup,...Array.from({length:25},(_,i)=>({type:'function',function:{
  name:'unused_'+i,description:'Unused',parameters:{type:'object',properties:{}}}}))];
const prompt = [{role:'user',content:'Use lookup_color exactly once for blue. After the tool result reply with only its code.'}];
const chat = {model:pig, messages:prompt, tools, stream:true, stream_options:{include_usage:true},
  temperature:0, max_tokens:512};
const usage = {prompt_tokens:120,completion_tokens:7,total_tokens:127};

function provider(body, fault) {
  const {model,stream,messages}=body;
  const call = body.tools?.length && messages.at(-1).role !== 'tool';
  const message = call ? {role:'assistant',content:null,tool_calls:[
    {id:'color-1',type:'function',function:{name:'lookup_color',arguments:'{"color":"blue"}'}}]}
    : {role:'assistant',content:messages.at(-1).role==='tool'?'B77':'blue'};
  if (fault==='parallel') message.tool_calls.push({
    id:'color-2',type:'function',function:{name:'lookup_color',arguments:'{"color":"red"}'}});
  const finish = call ? 'tool_calls':'stop';
  const meta = {id:'fixture',model,created:1750000000};
  if (fault==='outage') return Response.json({error:{code:'unavailable'}},{status:503});
  if (!stream) return Response.json({...meta,object:'chat.completion',
    choices:[{index:0,message,finish_reason:finish}],usage:fault==='missing'?undefined:
      fault==='invalid'?{...usage,total_tokens:1}:usage});
  // Reproduce Basalt returning a complete streamed tool call without a usage event.
  const chunk = choices => ({...meta,object:'chat.completion.chunk',choices});
  const events = [chunk([{index:0,delta:message,finish_reason:null}]),
    chunk([{index:0,delta:{},finish_reason:finish}])];
  if (!(model===selector && call) && fault!=='missing') events.push({...chunk([]),usage});
  return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n',
    {headers:{'content-type':'text/event-stream'}});
}

// Parse every event including the end of the stream. HTTP 200 alone is insufficient.
function readStream(text) {
  const data = text.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trim());
  assert.equal(data.pop(),'[DONE]');
  let reason, counts, content='';
  const calls=[];
  for (const line of data) {
    const event=JSON.parse(line);
    assert.ok(!event.error,'gateway error in stream: '+event.error?.code);
    if (event.usage) {
      assert.equal(counts,undefined);
      counts=event.usage;
    }
    for (const choice of event.choices) {
      assert.equal(reason,undefined,'choice after finish');
      const delta=choice.delta;
      content+=delta.content || '';
      for (const part of delta.tool_calls || []) {
        const i=part.index ?? 0;
        const item=calls[i] ??= {type:'function',function:{name:'',arguments:''}};
        if (part.id) item.id=part.id;
        item.function.name+=part.function?.name || '';
        item.function.arguments+=part.function?.arguments || '';
      }
      if (choice.finish_reason!=null) reason=choice.finish_reason;
    }
  }
  assert.ok(reason,'missing finish marker');
  assert.ok(counts && counts.completion_tokens>0 && counts.prompt_tokens>0);
  assert.equal(counts.total_tokens,counts.prompt_tokens+counts.completion_tokens);
  return {reason,counts,content,calls};
}

async function setup(t,{useGpu=false,owner=true}={}) {
  const {store,clock}=await db.fresh({models,subscription});
  clock.now=Date.now();
  const account=await store.ensureEmailAccount('client@example.invalid');
  await db.query("UPDATE reach_accounts.accounts SET plan_id='basic-wallet',plan_version='qa',plan_expires=$1 WHERE id=$2",
    [clock.now+3600000,account.id]);
  const target=await store.createApiKey(account.id,'target');
  const sibling=await store.createApiKey(account.id,'sibling');
  const sent=[],registry=[];
  process.env.REACH_MCP_ACCOUNT_EMAIL=owner ? account.email : 'owner@example.invalid';
  t.mock.method(McpServerRegistry.prototype,'enabledExternal',async (_scope,name)=>{
    registry.push(name || 'personal');
    return {tools:[],executors:new Map()};
  });
  let fault, gate;
  const {server}=createAccountService({store,config:{models,subscription,origin:'https://example.invalid',chainId:1,
    mcp:{storeFile:join(scratch,'servers.json'),adminKeyFile:join(scratch,'admin.key'),
      disabledApiKeyFingerprints:[digest('reach-mcp-policy-v1:'+digest(target.key))]}},
    fetchImpl:async (url,opts)=>{
      const u=new URL(url);
      assert.equal(u.hostname,'127.0.0.1');
      assert.ok(['8100','18191','8200','8201'].includes(u.port));
      if (!opts?.body) return Response.json({data:[]});
      const body=JSON.parse(opts.body);
      sent.push(body);
      if (gate) {
        gate.enter.resolve();
        await gate.resume.promise;
      }
      return useGpu ? fetch(url,{...opts,redirect:'error',signal:AbortSignal.any([opts.signal,AbortSignal.timeout(80000)])})
        : provider(body,fault);
    }});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections(); server.close();});
  const request=async (body, id=randomUUID(), route='/v1/chat/completions', key=target.key)=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+route,{method:body?'POST':'GET',
      headers:{authorization:'Bearer '+key,'content-type':'application/json','idempotency-key':id},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(90000)});
    const wire=await res.text();
    const sse=res.headers.get('content-type')?.includes('text/event-stream');
    return {status:res.status,wire,sse,replayed:res.headers.get('x-reach-replayed'),
      json:sse?undefined:JSON.parse(wire)};
  };
  const counts=async()=>Number((await store.requestAllowance(account.id)).chatOutputTokens||0);
  return {request,counts,sent,registry,sibling,target,store,account,setFault:value=>{fault=value;},
    pause:()=>gate={enter:Promise.withResolvers(),resume:Promise.withResolvers()}};
}

function success(result) {
  assert.equal(result.status,200,result.json?.error?.code);
  assert.equal(result.sse,true);
  return readStream(result.wire);
}
async function roundTrip(f,model) {
  const body={...chat,model}, id=randomUUID();
  const initial=await f.counts(), before=f.sent.length;
  const result=await f.request(body,id);
  const first=success(result);
  assert.equal(first.reason,'tool_calls');
  assert.equal(first.calls.length,1);
  const [call]=first.calls;
  assert.ok(call.id);
  assert.equal(call.function.name,'lookup_color');
  assert.equal(JSON.parse(call.function.arguments).color.toLowerCase(),'blue');
  assert.equal(f.sent[before].tools.length,26);
  assert.equal(f.sent[before].stream,model!==pig);
  assert.equal(await f.counts(),initial+first.counts.completion_tokens);
  const replay=await f.request(body,id);
  assert.equal(replay.replayed,'true');
  assert.equal(replay.wire,result.wire);
  assert.equal(f.sent.length,before+1);
  assert.equal(await f.counts(),initial+first.counts.completion_tokens);
  const again=await f.request({...body,messages:[{role:'user',content:'different'}]},id);
  assert.equal(again.status,409);
  const messages=[...prompt,{role:'assistant',content:first.content||null,tool_calls:first.calls},
    {role:'tool',tool_call_id:call.id,content:'{"code":"B77"}'}];
  const final=success(await f.request({...body,messages}));
  assert.equal(final.reason,'stop');
  assert.match(final.content,/B77/);
  assert.equal(final.calls.length,0);
  assert.equal(f.sent.at(-1).messages.at(-1).tool_call_id,call.id);
  assert.equal(f.sent.length,before+2);
  assert.equal(await f.counts(),initial+first.counts.completion_tokens+final.counts.completion_tokens);
  assert.equal(f.registry.length,0);
}

test('26 client tools, streamed call, paid replay, conflicting retry, follow-up and exact usage',async t=>{
  await roundTrip(await setup(t),pig);
});
test('two parallel tool calls retain separate indices, call IDs and JSON arguments',async t=>{
  const f=await setup(t);
  f.setFault('parallel');
  const result=success(await f.request(chat));
  assert.equal(result.reason,'tool_calls');
  assert.deepEqual(result.calls.map(c=>[c.id,JSON.parse(c.function.arguments).color]),
    [['color-1','blue'],['color-2','red']]);
  assert.equal(await f.counts(),7);
  assert.equal(f.sent.length,1);
});
test('the stream reader rejects an HTTP 200 with a late error or a missing end marker',async t=>{
  const f=await setup(t);
  f.setFault('missing');
  const result=await f.request({...chat,tools:undefined});
  assert.equal(result.status,200);
  assert.throws(()=>readStream(result.wire),/usage_unavailable/);
  assert.equal(await f.counts(),0);
  f.setFault(undefined);
  const valid=await f.request({...chat,tools:undefined});
  assert.equal(success(valid).reason,'stop');
  assert.throws(()=>readStream(valid.wire.replace('data: [DONE]','')));
});
test('plain text still streams upstream and the same key accepts JSON tool clients',async t=>{
  const f=await setup(t);
  const plain=success(await f.request({...chat,tools:undefined}));
  assert.equal(plain.reason,'stop');
  assert.equal(f.sent[0].stream,true);
  const json=await f.request({...chat,stream:false,stream_options:undefined});
  assert.equal(json.status,200);
  assert.equal(json.json.choices[0].finish_reason,'tool_calls');
  assert.equal(json.json.choices[0].message.tool_calls[0].function.name,'lookup_color');
  assert.equal(json.json.usage.total_tokens,127);
  assert.equal(f.sent[1].stream,false);
  assert.equal(await f.counts(),14);
});
test('missing and inconsistent usage or provider outage never deliver partial tool calls or consume quota',async t=>{
  const f=await setup(t);
  for (const fault of ['missing','invalid','outage']) {
    f.setFault(fault);
    const result=await f.request(chat);
    assert.equal(result.status,502);
    assert.equal(result.sse,false);
    assert.equal(result.json.error.code,fault==='outage'?'provider_rejected':'usage_unavailable');
    assert.equal(await f.counts(),0);
  }
  assert.equal(f.sent.length,3);
  assert.equal((await db.query("select count(*)::int as n from reach_accounts.plus_requests where status='released'")).rows[0].n,3);
});
test('MCP exclusion is key-specific, sibling retains registry, revocation blocks further dispatch',async t=>{
  const f=await setup(t);
  success(await f.request(chat));
  assert.deepEqual(f.registry,[]);
  const sibling=await f.request({model:pig,messages:[{role:'user',content:'Use MCP to show the available tools.'}]},
    randomUUID(),'/v1/chat/completions',f.sibling.key);
  assert.equal(sibling.status,200,sibling.json?.error?.code);
  assert.deepEqual(f.registry,['personal']);
  await f.store.revokeApiKey(f.account.id,f.target.id);
  const total=f.sent.length;
  assert.equal((await f.request(chat)).status,401);
  assert.equal(f.sent.length,total);
  assert.equal((await f.request(null,randomUUID(),'/v1/models',f.sibling.key)).status,200);
});
test('expired Basic entitlement cannot generate with a previously valid key',async t=>{
  const f=await setup(t);
  assert.equal((await f.request(null,randomUUID(),'/v1/models')).status,200);
  await db.query('UPDATE reach_accounts.accounts SET plan_expires=$1 WHERE id=$2',[Date.now()-10000,f.account.id]);
  const r=await f.request(chat);
  assert.ok([401,402,403].includes(r.status),'expired account returned '+r.status);
  assert.equal(f.sent.length,0);
});

test('ordinary subscriber sees five customer models and cannot use an admin model or account controls',async t=>{
  const f=await setup(t,{owner:false});
  const catalog=await f.request(null,randomUUID(),'/v1/models');
  assert.equal(catalog.status,200);
  assert.deepEqual(catalog.json.data.map(m=>m.id).sort(),[...supported.keys()].sort());
  for (const m of catalog.json.data) assert.equal(!!m.pricing.unlimited,[pig,strata].includes(m.id));
  assert.equal((await f.request(null,randomUUID(),'/v1/usage')).status,200);
  assert.equal((await f.request(null,randomUUID(),'/v1/account')).status,403);
  const denied=await f.request({model:'glm-5.3',messages:prompt});
  assert.equal(denied.status,403);
  assert.equal(f.sent.length,0);
  const ordinary=await f.request(chat,randomUUID(),'/v1/chat/completions',f.sibling.key);
  assert.equal(success(ordinary).reason,'tool_calls');
  assert.equal(f.registry.length,0);
});
test('a simultaneous retry cannot run the same action twice', {timeout:15000},async t=>{
  const f=await setup(t);
  const gate=f.pause(),id=randomUUID();
  const first=f.request(chat,id);
  try {
    await Promise.race([gate.enter.promise,first.then(()=>assert.fail('did not reach provider'))]);
    const retry=await f.request(chat,id);
    assert.equal(retry.status,409);
    assert.equal(f.sent.length,1);
  } finally {gate.resume.resolve();}
  assert.equal(success(await first).reason,'tool_calls');
  assert.equal(await f.counts(),7);
});
test('refunding a Basic period disables chat and replaying its invoice cannot restore it',async()=>{
  const {store,clock}=await db.fresh({models,subscription});
  clock.now=Date.now();
  const a=await store.ensureEmailAccount('refund@example.invalid');
  const payment={provider:'stripe',eventId:'evt_0001',objectId:'in_0001',kind:'subscription_period',
    accountId:a.id,amountUsdMicros:15000000,periodEnd:clock.now+86400000};
  assert.equal((await store.applyPayment(payment)).status,'applied');
  assert.ok((await store.requestAllowance(a.id)).basicActive);
  clock.now=Date.now();
  const refund=await store.applyReversal({provider:'stripe',eventId:'evt_r0001',objectId:'re_s0001',
    kind:'refund',originalObjectId:payment.objectId,originalKind:payment.kind,amountUsdMicros:15000000});
  assert.equal(refund.status,'applied');
  assert.ok((await store.applyPayment({...payment,eventId:'evt_replay'})).duplicate);
  assert.equal((await store.requestAllowance(a.id)).basicActive,false);
  await assert.rejects(store.reserveRequest(a.id,'after-refund',pig,'test'),{code:'allowance_exhausted'});
});
test('expired Plus never auto-spends wallet funds on chat',async()=>{
  const {store,clock,setCredit}=await db.fresh({models,subscription:{...subscription,plus:{...PLUS_DEFAULTS}}});
  clock.now=Date.now();
  const a=await store.ensureEmailAccount('expired@example.invalid');
  await db.query("UPDATE reach_accounts.accounts SET plan_id='plus',plan_name=$1,plan_version='qa',plan_expires=$2 WHERE id=$3",
    [PLUS_DEFAULTS.name,Date.now()-10000,a.id]);
  await setCredit({accountId:a.id,prepaid:90000,debt:0});
  assert.equal((await store.account(a.id)).allowedModels.length,0);
  await assert.rejects(store.reserveRequest(a.id,'after-expiry',pig,'test'),{code:'subscription_expired'});
  assert.equal((await store.account(a.id)).credit.balanceMicros,90000);
});

test('email sign-in, one-time exchange, remembered sessions, idle and absolute expiry',async()=>{
  const {store,clock}=await db.fresh({models,subscription});
  const day=86400000;
  clock.now=Date.now();
  async function login(name) {
    const verifier=randomBytes(32).toString('base64url'),state=randomBytes(32).toString('base64url');
    const flow=await store.startFlow(state,createHash('sha256').update(verifier).digest('base64url'));
    const id=randomBytes(32).toString('hex'),proof=emailCodeHash(id,'123456');
    await store.createEmailChallenge(flow.flowId,name+'@example.invalid',id,proof);
    const accountId=await store.verifyEmailChallenge(flow.flowId,id,proof);
    const session=await store.exchange(flow.flowId,state,verifier);
    assert.equal(session.account.id,accountId);
    assert.equal(Date.parse(session.expiresAt),clock.now+365*day);
    await assert.rejects(store.exchange(flow.flowId,state,verifier),{code:'flow_expired'});
    return session.accessToken;
  }
  const active=await login('active'), idle=await login('idle'), revoked=await login('revoked');
  await store.logout(revoked);
  await assert.rejects(store.authenticate(revoked),{code:'session_expired'});
  for (let n=0;n<18;n++) {
    clock.now+=20*day;
    assert.equal((await store.authenticate(active)).email,'active@example.invalid');
  }
  await assert.rejects(store.authenticate(idle),{code:'session_expired'});
  clock.now+=5*day;
  await assert.rejects(store.authenticate(active),{code:'session_expired'});
});
test('renewal isolates old chat usage, a late settlement and a released request from the new period',async()=>{
  const {store,clock}=await db.fresh({models,subscription});
  clock.now=Date.now();
  const a=await store.ensureEmailAccount('period@example.invalid');
  const pay=n=>store.applyPayment({provider:'stripe',eventId:'evt_000'+n,objectId:'in_000'+n,
    kind:'subscription_period',accountId:a.id,amountUsdMicros:15000000,periodEnd:clock.now+n*30*86400000});
  assert.equal((await pay(1)).status,'applied');
  const old=await store.reserveRequest(a.id,'previous-chat',pig,'v1');
  const held=await store.reserveRequest(a.id,'previous-embedding','bge-m3','v2');
  assert.equal((await pay(2)).status,'applied');
  await store.settleRequest(old.id,{contentType:'application/json; charset=utf-8',body:'{"ok":true}'},7);
  await store.releaseRequest(held.id);
  const current=await store.requestAllowance(a.id);
  assert.equal(current.chatOutputTokens,0);
  assert.equal(current.remaining,1500);
  assert.equal(current.reserved,0);
});

if (live) {
  for (const model of [pig,strata]) test('live customer tool exchange and accounting on '+model,async t=>{
    const f=await setup(t,{useGpu:true});
    await roundTrip(f,model);
    const plain=success(await f.request({...chat,model,tools:undefined,messages:[{role:'user',content:'Return exactly blue.'}]}));
    assert.equal(plain.reason,'stop');
    assert.match(plain.content,/blue/i);
    assert.equal(f.sent.at(-1).stream,true);
  });
  const routes=[
    ['embeddings',{model:'bge-m3',input:['blue','red']},j=>j.data.length===2 && j.data.every(x=>x.embedding.length===1024)],
    ['rerank',{model:'bge-reranker-v2-m3',query:'color blue',documents:['a blue shirt','a yellow chair'],top_n:1},j=>j.results[0].index===0],
    ['decisions',{model:'d3-nano',state:'The color is blue.',questions:{blue:{type:'noul',instructions:'Is the color blue?'}}},j=>!!j.answers.blue]
  ];
  for (const [route,body,check] of routes) test('live customer '+route+' with replay and metering',async t=>{
    const f=await setup(t,{useGpu:true}),id=randomUUID();
    const send=()=>f.request(body,id,'/v1/'+route);
    const r=await send();
    assert.equal(r.status,200,r.json?.error?.code);
    assert.ok(check(r.json));
    assert.equal((await send()).wire,r.wire);
    assert.equal(f.sent.length,1);
    assert.equal((await f.store.requestAllowance(f.account.id)).completed,1);
  });
}
