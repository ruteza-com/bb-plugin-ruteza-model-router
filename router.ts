import {randomUUID,createHash} from 'node:crypto';
import type {BbPluginApi} from '@get-bb/plugin-sdk';
import type {RouteInput,RouteState} from './contract';
import type {Model} from './engine';
import {boundedContext,makeRoutingPrompt,validateRoutingReply,type ContextMessage} from './semantic';
import {noUsage,type UsageReport} from './usage';
import {rulesDecision} from './rules';
import {compactEvaluate} from './compact';
type TimelineRow={kind:string;id?:string;role?:'user'|'assistant';text?:string;sourceSeqEnd?:number;children?:TimelineRow[]|null};
type Job={state:RouteState;abort:AbortController;finishedAt?:number;done?:Promise<void>};
type Evaluator=(bb:BbPluginApi,prompt:string,model:string,effort:string,affinity:string,signal:AbortSignal,scope?:{threadId:string|null;projectId:string|null})=>Promise<{output:string;usage:UsageReport}>;
function conversations(rows:readonly TimelineRow[]):ContextMessage[]{return rows.flatMap(r=>r.kind==='conversation'&&r.id&&r.role&&typeof r.text==='string'&&typeof r.sourceSeqEnd==='number'?[{id:r.id,role:r.role,text:r.text,seq:r.sourceSeqEnd}]:r.kind==='turn'&&r.children?conversations(r.children):[]);}
export function createRouter(bb:BbPluginApi,routerModel:()=>Promise<string>,smart:()=>Promise<boolean>=async()=>true,evaluate:Evaluator=compactEvaluate){
 const jobs=new Map<string,Job>(),lifecycle=new AbortController();
 const cache=new Map<string,{at:number;decision:NonNullable<RouteState['decision']>}>();
 async function run(job:Job,input:RouteInput){
  const began=Date.now(),signal=job.abort.signal,deadline=setTimeout(()=>job.abort.abort(),90000);
  try{
   if(lifecycle.signal.aborted)throw Error('Плагин перезагружается.');
   let projectId=input.projectId,environmentId=input.environmentId;
   if(input.threadId){const thread=await bb.sdk.threads.get({threadId:input.threadId,signal});if(thread.providerId!=='codex')throw Error('Автовыбор пока доступен только внутри Codex.');projectId=thread.projectId;environmentId=thread.environmentId;}
   const isSmart=await smart();
   job.state.stage=isSmart?'Читаю актуальный контекст этого чата…':'Выбираю по локальным правилам…';
   const [catalog,context]=await Promise.all([
    bb.sdk.providers.models({providerId:'codex',...(environmentId?{environmentId}:projectId?{projectId}:{}),signal}),
    (async()=>{
     if(!isSmart||!input.threadId)return boundedContext([]);
     const [page,clears]=await Promise.all([bb.sdk.threads.timeline({threadId:input.threadId,segmentLimit:'12',includeNestedRows:'true',deferContent:'false',signal}),bb.sdk.threads.events.list({threadId:input.threadId,types:['thread/context/cleared'],order:'desc',limit:'1',signal})]);
     const result=boundedContext(conversations(page.rows),clears[0]?.seq??0);if(page.timelinePage.olderCursor)result.truncated=true;return result;
    })(),
   ]);
   if(catalog.modelLoadError)throw Error('Не удалось получить каталог Codex.');
   const models=catalog.models as Model[];
   if(signal.aborted)throw Error('Оценка отменена.');
   if(!isSmart){job.state={...job.state,status:'done',stage:'Параметры выбраны по локальным правилам',decision:{...rulesDecision(input,models),elapsedMs:Date.now()-began}};return;}
   const preferred=await routerModel(),evaluator=models.find(m=>m.id===preferred||m.model===preferred);
   if(!evaluator)throw Error('Модель оценки отсутствует в каталоге Codex.');
   const effort=evaluator.supportedReasoningEfforts.some(e=>e.reasoningEffort==='low')?'low':evaluator.defaultReasoningEffort??'medium';
   const prompt=makeRoutingPrompt(input,models,context),key=input.threadId?'thread:'+input.threadId:'composer:'+(input.composerKey??'new');
   const fingerprint=createHash('sha256').update(JSON.stringify([key,prompt,evaluator.model,effort])).digest('hex'),hit=cache.get(fingerprint);
   if(hit&&Date.now()-hit.at<120000){job.state={...job.state,status:'done',stage:'Использую проверенный выбор для того же запроса и контекста',decision:{...hit.decision,elapsedMs:Date.now()-began,cached:true,routingUsage:noUsage(),preparationUsage:noUsage()}};return;}
   job.state.stage='Модель оценивает задачу и контекст…';
   const result=await evaluate(bb,prompt,evaluator.model,effort,key,signal,{threadId:input.threadId??null,projectId:projectId??null});
   if(signal.aborted)throw Error('Оценка отменена.');
   const decision={...validateRoutingReply(result.output,models,input.preferences),routerModel:evaluator.model,contextMessages:context.messages.length,contextTruncated:context.truncated||input.text.length>18000,elapsedMs:Date.now()-began,cached:false,routingUsage:result.usage,preparationUsage:noUsage()};
   cache.set(fingerprint,{at:Date.now(),decision});for(const [hash,value] of cache)if(Date.now()-value.at>=120000||cache.size>32)cache.delete(hash);
   bb.log.info('Короткая оценка: '+JSON.stringify({model:evaluator.model,contextMessages:context.messages.length,elapsedMs:decision.elapsedMs,tokens:decision.routingUsage.counts?.totalTokens??null}));
   job.state={...job.state,status:'done',stage:'Параметры выбраны по задаче и контексту',decision};
  }catch(e){job.state={...job.state,status:signal.aborted?'cancelled':'error',stage:'Оценка остановлена',error:signal.aborted?'Оценка отменена. Черновик сохранён.':String((e as Error).message??e)};}
  finally{clearTimeout(deadline);job.finishedAt=Date.now();}
 }
 bb.background.service('semantic-router-lifecycle',{start:signal=>new Promise<void>(resolve=>{signal.addEventListener('abort',()=>{lifecycle.abort();for(const job of jobs.values())job.abort.abort();cache.clear();void Promise.allSettled([...jobs.values()].map(j=>j.done)).then(()=>resolve());},{once:true});})});
 function get(id:string){const job=jobs.get(id);if(!job)throw Error('Оценка уже завершена или плагин перезагружен. Повторите отправку.');return job;}
 return {
  // Compatibility with already-open 0.2.2 composers: no-op, never an inference.
  prepare:()=>({ok:true}),
  start(input:RouteInput){for(const [id,job] of jobs)if(job.finishedAt&&Date.now()-job.finishedAt>300000)jobs.delete(id);if([...jobs.values()].filter(j=>j.state.status==='working').length>=3)throw Error('Уже выполняются три оценки. Дождитесь завершения или отмените одну.');const id=randomUUID(),job:Job={state:{id,status:'working',stage:'Готовлю оценку…',decision:null,error:null},abort:new AbortController()};jobs.set(id,job);job.done=run(job,input);return job.state;},
  status(id:string){return get(id).state;},
  cancel(id:string){const job=get(id);if(job.state.status==='working'){job.abort.abort();job.state={...job.state,status:'cancelled',stage:'Оценка отменена',error:'Оценка отменена. Черновик сохранён.'};}return job.state;},
 };
}
