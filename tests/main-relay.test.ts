import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {BbPluginApi} from '@get-bb/plugin-sdk';
import {inspectableBody,registerMainRelay} from '../main-relay';
test('большое вложение передаётся потоком без обрезки',async()=>{
 const bytes=new Uint8Array(5*1024*1024+57).fill(37);const request=new Request('http://localhost/test',{method:'POST',body:bytes});const r=await inspectableBody(request);assert.equal(r.raw,null);const output=new Uint8Array(await new Response(r.body as BodyInit).arrayBuffer());assert.deepEqual(output,bytes);
});
test('малый запрос доступен для проверки без потери байтов',async()=>{const text='{"input":[],"unicode":"Проверка"}';const r=await inspectableBody(new Request('http://localhost/test',{method:'POST',body:text}));assert.equal(new TextDecoder().decode(r.raw!),text);});
test('при выключении очистки исходное тело и авторизация идут только в штатный локальный пул',async()=>{
 const routes=new Map<string,(c:{req:{raw:Request}})=>Promise<Response>>();const bb={providers:{experimental_contributeEnv(){}},storage:{kv:{get:async()=>true}},server:{loopbackBaseUrl:'http://127.0.0.1:38886'},http:{route(_method:string,path:string,handler:unknown){routes.set(path,handler as any);}}} as unknown as BbPluginApi;
 registerMainRelay(bb,async()=>false);const originalFetch=globalThis.fetch;let called=false;const text='{"input": [1,2],"keep":"exact spacing"}';
 globalThis.fetch=async(url,options)=>{called=true;assert.equal(String(url),'http://127.0.0.1:38886/api/v1/plugins/account-pool/http/v1/responses');assert.equal(new Headers(options?.headers).get('authorization'),'Bearer synthetic-test-value');assert.equal(new Headers(options?.headers).has('x-ruteza-bb-thread'),false);assert.equal(new TextDecoder().decode(options?.body as Uint8Array),text);assert.equal(options?.redirect,'error');return new Response('data: test\n\n');};
 try{const response=await routes.get('/main/v1/responses')!({req:{raw:new Request('http://127.0.0.1:38886/test',{method:'POST',headers:{authorization:'Bearer synthetic-test-value','x-ruteza-bb-thread':'thr_test'},body:text})}});assert.equal(await response.text(),'data: test\n\n');assert.ok(called);}finally{globalThis.fetch=originalFetch;}
});
test('процесс без чата и удалённый компьютер не получают локальный запускатель',async()=>{
 let resolveEnv:((c:any)=>Promise<unknown[]>)|undefined;const bb={providers:{experimental_contributeEnv(_id:string,fn:typeof resolveEnv){resolveEnv=fn;}},sdk:{system:{config:async()=>({primaryHostId:'this-mac'})}},http:{route(){}}} as unknown as BbPluginApi;
 registerMainRelay(bb,async()=>true);assert.deepEqual(await resolveEnv!({threadId:null,hostId:'this-mac'}),[]);assert.deepEqual(await resolveEnv!({threadId:'thr_other',hostId:'remote-server'}),[]);
});

test('Ruteza account authentication stays on the Ruteza route; unknown routes are rejected',async()=>{
 const routes=new Map<string,any>();
 registerMainRelay({providers:{experimental_contributeEnv(){}},server:{loopbackBaseUrl:'http://127.0.0.1:38886'},http:{route(_m:string,p:string,h:any){routes.set(p,h);}}} as any,async()=>false);
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(String(url),'http://127.0.0.1:38886/api/v1/plugins/ruteza-account-router/http/v1/responses');const h=new Headers(options?.headers);assert.equal(h.get('authorization'),'Bearer per-chat-demo');assert.equal(h.has('x-ruteza-bb-pool'),false);return new Response('ok');};
 try{
  const send=(pool:string)=>routes.get('/main/v1/responses')({req:{raw:new Request('http://127.0.0.1/test',{method:'POST',headers:{authorization:'Bearer per-chat-demo','x-ruteza-bb-pool':pool},body:'{}'})}});
  assert.equal(await (await send('ruteza-account-router')).text(),'ok');
  assert.equal((await send('https://outside.invalid')).status,400);assert.equal(calls,1);
  const scoped='thr_example.'+'x'.repeat(43);
  globalThis.fetch=async(url,options)=>{assert.match(String(url),/plugins\/ruteza-account-router\/http/);assert.equal(new Headers(options?.headers).get('authorization'),'Bearer '+scoped);return new Response('legacy-ok');};
  const legacy=await routes.get('/main/v1/responses')({req:{raw:new Request('http://127.0.0.1/test',{method:'POST',headers:{authorization:'Bearer '+scoped},body:'{}'})}});
  assert.equal(await legacy.text(),'legacy-ok');
 }finally{globalThis.fetch=original;}
});

test('web search reaches the assigned account router with its original payload',async()=>{
 const routes=new Map<string,(c:{req:{raw:Request}})=>Promise<Response>>();
 const bb={providers:{experimental_contributeEnv(){}},server:{loopbackBaseUrl:'http://127.0.0.1:38886'},http:{route(_method:string,path:string,handler:unknown){routes.set(path,handler as (c:{req:{raw:Request}})=>Promise<Response>);}}} as unknown as BbPluginApi;
 registerMainRelay(bb,async()=>true);
 const original=globalThis.fetch;
 const body='{"query": "example search"}';
 globalThis.fetch=async(url,options)=>{
  assert.match(String(url),/ruteza-account-router\/http\/v1\/alpha\/search$/);
  assert.equal(new TextDecoder().decode(options?.body as Uint8Array),body);
  return new Response('search result');
 };
 try {
  const request=new Request('http://127.0.0.1/test',{method:'POST',headers:{'x-ruteza-bb-pool':'ruteza-account-router','x-ruteza-bb-thread':'thr_test'},body});
  const response=await routes.get('/main/v1/alpha/search')!({req:{raw:request}});
  assert.equal(await response.text(),'search result');
 } finally {globalThis.fetch=original;}
});
