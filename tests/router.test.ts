import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {BbPluginApi} from '@get-bb/plugin-sdk';
import {createRouter} from '../router';
import {initial} from '../engine';
import {noUsage,type UsageReport} from '../usage';
import type {RouteInput} from '../contract';
const input:RouteInput={threadId:'source',projectId:'personal',environmentId:null,providerId:'codex',text:'Продолжай',preferences:initial,attachments:[]};
function fixture(){
 let history='Earlier complex task',reply=JSON.stringify({model:'gpt-6.2-sol',reasoningLevel:'high',reason:'Продолжение сложной задачи'}),failure=false;
 const calls={prompts:[] as string[],historyReads:0},usage:UsageReport={coverage:'turn',counts:{inputTokens:1500,cachedInputTokens:1000,outputTokens:50,reasoningOutputTokens:5,totalTokens:1550}};
 const bb={background:{service(){}},log:{warn(){},info(){}},sdk:{providers:{models:async()=>({models:[{id:'gpt-6.2-sol',model:'gpt-6.2-sol',displayName:'Sol',supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}],supportedServiceTiers:[]}],modelLoadError:null})},threads:{
  get:async()=>({providerId:'codex',projectId:'personal',environmentId:null}),
  timeline:async()=>{calls.historyReads++;return {rows:[{kind:'conversation',id:'m1',role:'user',text:history,sourceSeqEnd:1}],timelinePage:{olderCursor:null}};},events:{list:async()=>[]},
  spawn:async()=>{throw Error('must never spawn helper');},send:async()=>{throw Error('must never send a preparation request');},
 }}} as unknown as BbPluginApi;
 const evaluate=async(_bb:BbPluginApi,prompt:string)=>{calls.prompts.push(prompt);if(failure)throw Error('Pool unavailable');return {output:reply,usage};};
 return {bb,calls,evaluate,usage,history:(value:string)=>{history=value;},reply:(value:string)=>{reply=value;},fail:()=>{failure=true;}};
}
async function settled(router:ReturnType<typeof createRouter>,id:string){for(let i=0;i<100;i++){await new Promise(r=>setTimeout(r,5));const state=router.status(id);if(state.status!=='working')return state;}throw Error('test timeout');}
test('один короткий запрос сохраняет свежий контекст, подготовки и агентского сеанса нет',async()=>{
 const f=fixture(),r=createRouter(f.bb,async()=>'gpt-6.2-sol',async()=>true,f.evaluate);r.prepare();
 const first=await settled(r,r.start(input).id);assert.equal(first.status,'done');assert.ok(f.calls.prompts[0].includes('Earlier complex task'));assert.deepEqual(first.decision?.routingUsage,f.usage);assert.deepEqual(first.decision?.preparationUsage,noUsage());
 f.history('Changed task context');await settled(r,r.start({...input,text:'Сравни варианты'}).id);assert.equal(f.calls.prompts.length,2);assert.ok(f.calls.prompts[1].includes('Changed task context'));
});
test('точный повтор не расходует токены; изменение контекста требует новой оценки',async()=>{
 const f=fixture(),r=createRouter(f.bb,async()=>'gpt-6.2-sol',async()=>true,f.evaluate);await settled(r,r.start(input).id);
 const repeat=await settled(r,r.start(input).id);assert.equal(repeat.decision?.cached,true);assert.equal(f.calls.prompts.length,1);assert.deepEqual(repeat.decision?.routingUsage,noUsage());
 f.history('New context');assert.equal((await settled(r,r.start(input).id)).decision?.cached,false);assert.equal(f.calls.prompts.length,2);
});
test('ручные ограничения и доступные кандидаты проверяются после короткого запроса',async()=>{
 const f=fixture(),r=createRouter(f.bb,async()=>'gpt-6.2-sol',async()=>true,f.evaluate);const result=await settled(r,r.start({...input,preferences:{...initial,effort:'low'}}).id);assert.equal(result.status,'error');assert.equal(result.decision,null);
});
test('ошибка пула не вызывает дорогой агентский сеанс и не подменяется правилами',async()=>{
 const f=fixture();f.fail();const r=createRouter(f.bb,async()=>'gpt-6.2-sol',async()=>true,f.evaluate),result=await settled(r,r.start(input).id);assert.equal(result.status,'error');assert.equal(result.decision,null);assert.equal(f.calls.prompts.length,1);
});
test('некорректный JSON не выдаётся за решение',async()=>{const f=fixture();f.reply('not JSON');const r=createRouter(f.bb,async()=>'gpt-6.2-sol',async()=>true,f.evaluate),result=await settled(r,r.start(input).id);assert.equal(result.status,'error');assert.equal(result.decision,null);});
test('отмена сохраняет отсутствие основного запроса',async()=>{const f=fixture(),r=createRouter(f.bb,async()=>'gpt-6.2-sol',async()=>true,f.evaluate),job=r.start(input);r.cancel(job.id);const result=await settled(r,job.id);assert.equal(result.status,'cancelled');assert.equal(result.decision,null);});
test('обычный режим не читает историю и не вызывает оценщик, включая prepare',async()=>{
 const f=fixture(),r=createRouter(f.bb,async()=>{throw Error('must not read evaluator settings');},async()=>false,f.evaluate);r.prepare();const result=await settled(r,r.start({...input,text:'Переведи hello'}).id);assert.equal(result.status,'done');assert.equal(result.decision?.method,'rules');assert.equal(f.calls.historyReads,0);assert.equal(f.calls.prompts.length,0);
});
test('отмена уже работающего сетевого оценщика возвращает понятную ошибку и не выдаёт решение',async()=>{
 const f=fixture();let entered!:()=>void;const enteredPromise=new Promise<void>(resolve=>{entered=resolve;});
 const evaluate=async(_bb:BbPluginApi,_prompt:string,_model:string,_effort:string,_affinity:string,signal:AbortSignal)=>{entered();return new Promise<never>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('Native AbortError')),{once:true}));};
 const r=createRouter(f.bb,async()=>'gpt-6.2-sol',async()=>true,evaluate),job=r.start(input);await enteredPromise;r.cancel(job.id);await new Promise(resolve=>setImmediate(resolve));const result=await settled(r,job.id);assert.equal(result.status,'cancelled');assert.equal(result.decision,null);assert.equal(result.error,'Оценка отменена. Черновик сохранён.');
});
