import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compactRequest,completedResult,readCompactResponse,responseUsage} from '../compact';
const completed={type:'response.completed',response:{status:'completed',output:[{type:'reasoning'},{type:'message',content:[{type:'output_text',text:'{"model":"sol"}'}]}],usage:{input_tokens:1234,output_tokens:50,total_tokens:1284,input_tokens_details:{cached_tokens:1000},output_tokens_details:{reasoning_tokens:10}}}};
test('короткий запрос сохраняет инструкции и весь текущий контекст, не запускает агентские инструменты',()=>{const p='instructions\nDATA={"history":["full context"],"task":"continue"}',r=compactRequest(p,'sol','low','private-id');assert.equal(r.instructions,'instructions');assert.equal(r.input[0].content[0].text,'DATA={"history":["full context"],"task":"continue"}');assert.deepEqual(r.tools,[]);assert.equal(r.store,false);assert.equal(r.reasoning.effort,'low');assert.ok(!r.prompt_cache_key.includes('private-id'));assert.ok(!('previous_response_id' in r));});
test('расход извлекается из одного завершённого ответа, кэш и reasoning не прибавляются повторно',()=>{const r=completedResult(completed);assert.equal(r.usage.counts?.totalTokens,1284);assert.equal(r.usage.counts?.cachedInputTokens,1000);assert.equal(r.usage.counts?.reasoningOutputTokens,10);});
test('дробление SSE по произвольным границам не повреждает JSON',async()=>{const data='event: response.completed\r\ndata: '+JSON.stringify(completed)+'\r\n\r\n';const bytes=new TextEncoder().encode(data);const response=new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));c.close();}}));const r=await readCompactResponse(response,new AbortController().signal);assert.equal(r.output,'{"model":"sol"}');});
test('вызовы инструментов, неполное завершение и HTTP-ошибки отклоняются',async()=>{assert.throws(()=>completedResult({...completed,response:{...completed.response,output:[{type:'function_call'}]}}));await assert.rejects(readCompactResponse(new Response('data: {"type":"response.incomplete"}\n\n'),new AbortController().signal));await assert.rejects(readCompactResponse(new Response('secret-like provider body',{status:401}),new AbortController().signal),e=>String(e).includes('подтвердить доступ')&&!String(e).includes('secret-like'));});
test('нет показателей — неизвестно, а не ноль',()=>assert.equal(responseUsage(undefined).coverage,'unavailable'));


test('evaluator uses the enabled Ruteza project pool and does not fall back on failure',async()=>{
 const {machinePoolAccess}=await import('../compact');let input:unknown;
 const bb={server:{loopbackBaseUrl:'http://127.0.0.1:38886'},sdk:{plugins:{list:async()=>({plugins:[{id:'ruteza-account-router',enabled:true}]}),callRpc:async(args:any)=>{input=args.input;return {url:'http://127.0.0.1:38886/api/v1/plugins/ruteza-account-router/http/v1/responses',token:'per-chat-demo'};}}}} as any;
 const scope={threadId:'thr_example',projectId:'proj_example'};
 assert.equal((await machinePoolAccess(bb,scope)).token,'per-chat-demo');assert.deepEqual(input,scope);
 bb.sdk.plugins.callRpc=async()=>{throw Error('Pool paused');};await assert.rejects(machinePoolAccess(bb,scope),/Pool paused/);
 bb.sdk.plugins.callRpc=async()=>({url:'https://outside.invalid',token:'demo'});await assert.rejects(machinePoolAccess(bb,scope),/маршрут/);
});

test('различает отсутствие подключений и исчерпание лимитов',async()=>{
 const signal=new AbortController().signal;
 for(const [code,expected] of [['pool_no_connected_accounts',/Нет подключённых аккаунтов/],['pool_rate_limited',/достигли лимита/]] as const){
  await assert.rejects(readCompactResponse(new Response('provider detail',{status:429,headers:{'x-ruteza-pool-error':code}}),signal),expected);
 }
});
