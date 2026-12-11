import {compactEvaluate} from './compact';
import type {BbPluginApi} from '@get-bb/plugin-sdk';
import {contract} from './contract';
import {initial} from './engine';
import {createRouter} from './router';
import {registerMainRelay} from './main-relay';
import {bindAudits,inputHash} from './audit';
import type {Audit} from './contract';
export default function register(bb:BbPluginApi){
 const settings=bb.settings.define({allowLocalPoolAccess:{type:'boolean',label:'Разрешить умному выбору доступ к локальному пулу BB',description:'Нужен для короткой оценки через ваши подключённые аккаунты. Читает только машинный токен штатного Account Pool и использует его в памяти; не читает OAuth-файлы. Оценка расходует лимиты выбранного провайдера.',default:false},mainContextOptimization:{type:'boolean',label:'Убирать повторные инструкции',description:'Для основного компьютера сервера BB с Node.js и Codex CLI в PATH: убирает заменённые модельные инструкции и объединяет повторные объявления инструментов. Переписка, права и текущие инструкции сохраняются.',default:true},smartRouting:{type:'boolean',label:'Умный автовыбор',description:'Включён — модель оценивает задачу и контекст. Выключен — быстрые локальные правила без смыслового анализа истории и без служебной модели.',default:true},routerModel:{type:'string',label:'Модель оценки',description:'Служебная оценка задачи и контекста через подключённый пул Codex. Отдельно расходует лимиты.',default:'gpt-6.2-sol'},enabled:{type:'boolean',label:'Автовыбор включён',description:'Выключение возвращает штатное меню BB.',default:true}});
 const pendingSends=new Map<string,{decision:Audit['decision'];hash:string}>();
 const queuedSends=new Map<string,{decision:Audit['decision'];hash:string}>();
 const mainRelay=registerMainRelay(bb,async()=>(await settings.get()).mainContextOptimization!==false);
 const router=createRouter(bb,async()=>String((await settings.get()).routerModel),async()=>(await settings.get()).smartRouting!==false,async(...args)=>{if((await settings.get()).allowLocalPoolAccess!==true)throw Error('Умный выбор ещё не включён. Нажмите «Разрешить умный выбор» под полем запроса. Черновик сохранён.');return compactEvaluate(...args);});
 bb.rpc.register(contract,{
  sendRouted:async({threadId,decision,input,permissionMode,sendAt})=>{
   if(pendingSends.has(threadId))throw Error('Этот чат уже отправляет запрос.');
   const thread=await bb.sdk.threads.get({threadId});
   if(thread.providerId!=='codex')throw Error('Провайдер исходного чата изменился. Черновик сохранён.');
   if(pendingSends.has(threadId))throw Error('Этот чат уже отправляет запрос.');
   const item={decision,hash:inputHash(input.filter(block=>block.type==='text').map(block=>block.text).join(' '))};
   pendingSends.set(threadId,item);
   try{
    const sent=await bb.sdk.threads.send({threadId,input,...(permissionMode===undefined?{}:{permissionMode}),...(sendAt===undefined?{}:{sendAt}),mode:'queue-if-active',model:decision.model,reasoningLevel:decision.reasoningLevel,serviceTier:decision.serviceTier,pluginSubmission:{pluginId:bb.pluginId,data:{decision}}});
    if(sent.delivery==='queued'){
     queuedSends.set(sent.queuedMessage.id,item);
     if(queuedSends.size>1000)queuedSends.delete(queuedSends.keys().next().value!);
    }
    return {ok:true as const};
   }finally{
    if(pendingSends.get(threadId)===item)pendingSends.delete(threadId);
   }
  },
  inspectMain:()=>mainRelay.reports(),
  prepare:()=>router.prepare(),routeStart:input=>router.start(input),routeStatus:({id})=>router.status(id),routeCancel:({id})=>router.cancel(id),
  getPreferences:async({key})=>await bb.storage.kv.get('prefs:'+key)??initial,
  setPreferences:async({key,value})=>{await bb.storage.kv.set('prefs:'+key,value);return value;},
  audit:async({threadId})=>{const audits=await bb.storage.kv.get<Audit[]>('audit:'+threadId)??[];if(!audits.length)return [];const events=await bb.sdk.threads.events.list({threadId,types:['client/turn/requested'],order:'desc',limit:'100'});return bindAudits(audits,events.filter(e=>e.type==='client/turn/requested'));},
  recordSubmission:async({threadId,decision})=>{await bb.storage.kv.set('pending:'+threadId,decision);return {ok:true};},
 });
 bb.events.on('message.cancelled',({entry})=>{queuedSends.delete(entry.id);});
 bb.events.on('message.dispatched',({entry})=>{queuedSends.delete(entry.id);});
 // Admission hooks cannot amend execution. The composer applies the selection;
 // this hook records what BB actually received and never takes account routing over.
 bb.experimental_hooks.on('message.dispatch',async ctx=>{
  const sub=ctx.experimental_submission;
  const parsed=sub?.pluginId==='ruteza-auto-model'?contract.recordSubmission.input.shape.decision.safeParse((sub.data as any)?.decision):null;
  const pending=ctx.queuedMessages.length===1?queuedSends.get(ctx.queuedMessages[0].id)??pendingSends.get(ctx.thread.id):pendingSends.get(ctx.thread.id);
  const ownSend=ctx.originPluginId===bb.pluginId;
  const direct=pending&&ownSend&&pending.hash===inputHash(ctx.input.text)&&pending.decision.model===ctx.requestedExecution.model&&pending.decision.reasoningLevel===ctx.requestedExecution.reasoningLevel&&pending.decision.serviceTier===(ctx.requestedExecution.serviceTier??'default')?pending.decision:null;
  const decision=parsed?.success?parsed.data:direct??(ctx.initiator==='user'?await bb.storage.kv.get<Audit['decision']>('pending:'+ctx.thread.id):null);
  if(decision&&(ownSend||parsed?.success||ctx.initiator==='user')&&ctx.attempt==='start-turn'){
   const entries=await bb.storage.kv.get<Audit[]>('audit:'+ctx.thread.id)??[];
   entries.push({at:Date.now(),providerId:ctx.requestedExecution.providerId,decision,inputHash:inputHash(ctx.input.text),execution:{model:ctx.requestedExecution.model,reasoningLevel:ctx.requestedExecution.reasoningLevel,serviceTier:ctx.requestedExecution.serviceTier},status:'Параметры запроса сохранены; модель ответа проверяется по данным провайдера'});
   await bb.storage.kv.set('audit:'+ctx.thread.id,entries.slice(-100));
   if(!ownSend)await bb.storage.kv.delete('pending:'+ctx.thread.id);
  }
  return {action:'proceed'};
 });
}
