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
