import {ModelNotice} from './model-notice';
import {createPortal} from 'react-dom';
import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type CSSProperties} from 'react';
import {UrlLink,definePluginApp,useComposer,useSdk,useRpc,useSettings,experimental_useProviders,experimental_Icon as Icon} from '@get-bb/plugin-sdk/app';
import type {ComposerSelection,PluginComposerApi,ExperimentalMessageMetadataProps} from '@get-bb/plugin-sdk/app';
import {contract} from './contract';
import {initial,effortNames,speedNames,tiers,type Model,type Preferences} from './engine';
import type {Decision} from './contract';
import {manualDecision} from './semantic';
import {formatUsage,usageForTurn,type UsageReport} from './usage';
import './style.css';
import {PluginInfo} from './info';
import {installVoiceRouting} from './voice-routing';
import {clearAcceptedDraft,draftInput,runThreadSend,sendState,subscribeToSends} from './thread-send';

type Panel='provider'|'model'|'effort'|'speed';
const titles={provider:'Провайдер',model:'Модель',effort:'Глубина рассуждений',speed:'Скорость работы'};
function familyHint(m:Model){return m.model.includes('astra')?'Сложный анализ и архитектура':m.model.includes('terra')?'Работа с интерфейсами':m.model.includes('luna')?'Короткие и простые задачи':'Повседневная работа с кодом';}
const short=(v:string)=>v.replace(/^gpt-/,'');
const Row=({name,description,active,onClick,disabled=false}:{name:string;description?:string;active:boolean;onClick:()=>void;disabled?:boolean})=><button type="button" className="rz-auto-row" aria-pressed={active} disabled={disabled} onClick={onClick}><span><span className="rz-auto-name">{name}</span>{description&&<span className="rz-auto-description">{description}</span>}</span><span className="rz-auto-check" aria-hidden="true">{active?'✓':''}</span></button>;

function composerBox(node:HTMLElement|null):HTMLElement|null{
 for(let parent=node,depth=0;parent&&depth<8;parent=parent.parentElement,depth++){
  if(parent.matches('[data-promptbox]'))return parent;
  const box=parent.querySelector<HTMLElement>('[data-promptbox]');if(box)return box;
 }
 return null;
}
function ActionMount(){return <div data-ruteza-action-mount="true" style={{minWidth:0,maxWidth:"100%"}}/>;}
function Controls(){
 const composer=useComposer();
 return <ControlsForComposer key={composer.key}/>;
}
function ControlsForComposer(){
 const composer=useComposer(),sdk=useSdk(),rpc=useRpc<typeof contract>(),{values}=useSettings(),directory=experimental_useProviders();
 const [prefs,setPrefs]=useState<Preferences>(initial),[loaded,setLoaded]=useState(false),[models,setModels]=useState<Model[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[panel,setPanel]=useState<Panel|null>(null),[busy,setBusy]=useState(false),[preview,setPreview]=useState(''),[stage,setStage]=useState('');
 const [readyProviders,setReadyProviders]=useState<string[]|null>(null);
 const feedbackRoot=useRef<HTMLDivElement>(null);
 const [actionTarget,setActionTarget]=useState<HTMLElement|null>(null);
 const [pendingText,setPendingText]=useState('');
 const menuRoot=useRef<HTMLElement>(null);
 const [menuPosition,setMenuPosition]=useState<CSSProperties>({visibility:'hidden'});
 const voicePending=useRef(false);
 const threadSend=useSyncExternalStore(subscribeToSends,()=>sendState(composer.key));
 const background=threadSend&&'pending' in threadSend?threadSend.pending:null;
 const feedbackError=threadSend&&'error' in threadSend?threadSend.error:error;
 const isBusy=busy||background!==null;
 useLayoutEffect(()=>{
  if(!background)return;
  composer.setInputLock(true);
  composer.setTextEffect({className:'rz-auto-draft-pending'});
  return()=>{composer.setInputLock(false);composer.setTextEffect(null);};
 },[composer,background!==null]);
 const routeJob=useRef<string|null>(null),cancelled=useRef(false),mounted=useRef(true),sending=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;cancelled.current=true;if(routeJob.current)void rpc.call('routeCancel',{id:routeJob.current}).catch(()=>{});};},[rpc]);
 async function cancelRoute(){cancelled.current=true;setStage('Отменяю оценку…');if(routeJob.current)await rpc.call('routeCancel',{id:routeJob.current}).catch(()=>{});}
 const root=useRef<HTMLDivElement>(null),latest=useRef({composer,prefs,models,loaded,loading});latest.current={composer,prefs,models,loaded,loading};
 useLayoutEffect(()=>{
  const node=root.current;if(!node)return;const box=node.closest<HTMLElement>('[data-promptbox]');if(!box)return;
  const measure=()=>{const available=Math.max(140,box.getBoundingClientRect().width-112);node.style.maxWidth=available+'px';node.dataset.compact=String(available<560);};
  measure();const observer=new ResizeObserver(measure);observer.observe(box);return()=>observer.disconnect();
 },[values?.enabled,composer.key,actionTarget]);
 useEffect(()=>{
  const box=composerBox(feedbackRoot.current);if(!box)return;
  const find=()=>setActionTarget(box.querySelector<HTMLElement>('[data-ruteza-action-mount]'));
  find();const observer=new MutationObserver(find);observer.observe(box,{childList:true,subtree:true});return()=>observer.disconnect();
 },[composer.key]);
 const ready=values?.enabled!==false,providerId=composer.selection?.providerId??'',provider=directory.providers.find(p=>p.id===providerId);
 const key=composer.key+'|'+providerId;
 useEffect(()=>{let alive=true;setLoaded(false);rpc.call('getPreferences',{key}).then(p=>{if(alive){setPrefs(p);setLoaded(true);}}).catch(()=>{if(alive)setError('Не удалось прочитать настройки автовыбора. Отправка с автовыбором остановлена.');});return()=>{alive=false;};},[key,rpc]);
 useEffect(()=>{
  if(!providerId)return;
  let alive=true;const abort=new AbortController();setModels([]);setLoading(true);setError('');
  const scope=composer.scope;
  const routing=scope.kind==='thread'&&scope.environmentId?{environmentId:scope.environmentId}:{projectId:scope.projectId??undefined};
  sdk.providers.models({providerId,...routing,signal:abort.signal}).then(result=>{if(!alive)return;if(result.modelLoadError){setError('Провайдер не готов: '+(result.modelLoadError.detail??result.modelLoadError.code));return;}setModels(result.models as Model[]);}).catch(e=>{if(alive&&!abort.signal.aborted)setError('Не удалось получить модели: '+String(e.message??e));}).finally(()=>{if(alive)setLoading(false);});
  return()=>{alive=false;abort.abort();};
 },[providerId,composer.scope.kind==='thread'?composer.scope.environmentId:composer.scope.projectId,sdk]);
 useEffect(()=>{
  if(panel!=='provider')return;let alive=true;const abort=new AbortController();setReadyProviders(null);
  const environmentId=composer.scope.kind==='thread'?composer.scope.environmentId:null;
  sdk.system.providerStates({...(environmentId?{environmentId}:{}),signal:abort.signal}).then(result=>{if(alive)setReadyProviders(result.providers.filter(p=>p.status==='ready').map(p=>p.providerId));}).catch(e=>{if(alive&&!abort.signal.aborted){setReadyProviders([]);setError('Не удалось проверить подключённые провайдеры.');}});
  return()=>{alive=false;abort.abort();};
 },[panel,composer.key,sdk]);
 async function change(next:Preferences){setPreview('');setPrefs(next);setPanel(null);setNotice('');try{await rpc.call('setPreferences',{key,value:next});}catch{setError('Не удалось сохранить выбор. Повторите изменение.');}}
 async function applyAndSend(options?:Parameters<PluginComposerApi['submit']>[0]){
  let cur=latest.current;const existing=sendState(cur.composer.key);if(sending.current||voicePending.current||(existing&&'pending' in existing))return;
  if(cur.composer.isEmpty)return;
  if(cur.composer.isSubmittingBlocked&&cur.loaded&&!cur.loading){setError(cur.composer.submittingBlockedReason??'Отправка пока недоступна.');return;}
  const origin=cur.composer;
  const scope=origin.scope;
  const initialSelection=origin.selection;
  if(scope.kind==='thread'&&initialSelection?.providerId==='codex'&&(!cur.loaded||cur.prefs.model==='auto'||cur.prefs.effort==='auto')){
   const draft=origin.draft,draftSnapshot=JSON.stringify(draft);
   const selectionSnapshot=JSON.stringify(initialSelection);
   const prefKey=origin.key+'|codex';
   setPanel(null);setError('');setNotice('');
   await runThreadSend(origin.key,draft.text,async({signal,progress,committing})=>{
    const thread=await sdk.threads.get({threadId:scope.threadId,signal});
    if(thread.providerId!=='codex'){
     signal.throwIfAborted();
     if(!mounted.current||JSON.stringify(origin.draft)!==draftSnapshot)throw Error('Для смены провайдера откройте исходный чат. Черновик сохранён.');
     committing();
     await sendInComposer(options);
     return;
    }
    const prefs=cur.loaded?cur.prefs:await rpc.call('getPreferences',{key:prefKey});
    let decision:Decision;
    if(prefs.model!=='auto'&&prefs.effort!=='auto'){
     const catalog=await sdk.providers.models({providerId:'codex',...(scope.environmentId?{environmentId:scope.environmentId}:{projectId:scope.projectId}),signal});
     if(catalog.modelLoadError)throw Error('Не удалось получить каталог Codex. Черновик сохранён.');
     decision=manualDecision(catalog.models as Model[],prefs);
    }else{
     signal.throwIfAborted();
     let state=await rpc.call('routeStart',{composerKey:origin.key,threadId:scope.threadId,projectId:scope.projectId,environmentId:scope.environmentId,providerId:'codex',text:draft.text,preferences:prefs,attachments:draft.attachments.map(a=>({name:a.name,image:a.type==='localImage'}))});
     try{
      while(state.status==='working'){
       signal.throwIfAborted();
       progress(state.stage);
       await new Promise(resolve=>setTimeout(resolve,150));
       state=await rpc.call('routeStatus',{id:state.id});
      }
      signal.throwIfAborted();
      if(state.status!=='done'||!state.decision)throw Error(state.error??'Оценка не завершена. Черновик сохранён.');
      decision=state.decision;
     }finally{
      if(state.status==='working')await rpc.call('routeCancel',{id:state.id}).catch(()=>{});
     }
    }
    if(JSON.stringify(origin.draft)!==draftSnapshot||JSON.stringify(origin.selection)!==selectionSnapshot)throw Error('Черновик или настройки исходного чата изменились. Запрос не отправлен.');
    committing();
    await rpc.call('sendRouted',{threadId:scope.threadId,decision,input:draftInput(draft),...(initialSelection.permissionMode===undefined?{}:{permissionMode:initialSelection.permissionMode}),...(options?.sendAt===undefined?{}:{sendAt:options.sendAt})});
    try{clearAcceptedDraft(origin,draftSnapshot);}catch{
     throw Error('BB принял запрос. Проверьте отправленное сообщение перед повторной отправкой черновика.');
    }
   });
   return;
  }
  await sendInComposer(options);
 }
 async function sendInComposer(options?:Parameters<PluginComposerApi['submit']>[0]){
  let cur=latest.current;
  sending.current=true;cancelled.current=false;setBusy(true);setError('');setStage(cur.prefs.model!=='auto'&&cur.prefs.effort!=='auto'?'Отправляю…':'Выбираю модель…');setPanel(null);setPendingText(cur.composer.text);
  cur.composer.setInputLock(true);cur.composer.setTextEffect({className:'rz-auto-draft-pending'});
  try{
   const waitingDraft=JSON.stringify(cur.composer.draft),waitingSelection=JSON.stringify(cur.composer.selection),waitingKey=cur.composer.key;
   const readyDeadline=Date.now()+15000;
   while(!cur.loaded||cur.loading){
    if(!mounted.current||cancelled.current)throw Error('Отправка отменена. Черновик сохранён.');
    if(Date.now()>readyDeadline)throw Error('Не удалось загрузить каталог моделей. Черновик сохранён.');
    setStage('Загружаю модели…');await new Promise(resolve=>setTimeout(resolve,100));cur=latest.current;
    if(cur.composer.key!==waitingKey||JSON.stringify(cur.composer.draft)!==waitingDraft||JSON.stringify(cur.composer.selection)!==waitingSelection)throw Error('Черновик или настройки изменились. Запрос не отправлен.');
   }
   const before=cur.composer.selection;
   if(!before?.providerId)throw Error('Сначала выберите провайдера.');
   if(before.providerId!=='codex'&&(cur.prefs.model==='auto'||cur.prefs.effort==='auto'))throw Error('На первом этапе автовыбор работает внутри Codex. Для этого провайдера выберите модель и глубину вручную.');
   const draftSnapshot=JSON.stringify(cur.composer.draft),selectionSnapshot=JSON.stringify(before);
   let decision:Decision;
   if(cur.prefs.model!=='auto'&&cur.prefs.effort!=='auto')decision=manualDecision(cur.models,cur.prefs);
   else{
    const scope=cur.composer.scope;
    let state=await rpc.call('routeStart',{composerKey:cur.composer.key,threadId:scope.kind==='thread'?scope.threadId:null,projectId:scope.projectId,environmentId:scope.kind==='thread'?scope.environmentId:null,providerId:'codex',text:cur.composer.text,preferences:cur.prefs,attachments:(cur.composer.draft.attachments??[]).map(a=>({name:a.path.split('/').pop()??'Вложение',image:/\.(png|jpe?g|webp|gif)$/i.test(a.path)}))});
    routeJob.current=state.id;
    while(state.status==='working'){
     if(!mounted.current||cancelled.current){await rpc.call('routeCancel',{id:state.id}).catch(()=>{});throw Error('Оценка отменена. Черновик сохранён.');}
     setStage(state.stage);await new Promise(resolve=>setTimeout(resolve,150));state=await rpc.call('routeStatus',{id:state.id});
    }
    routeJob.current=null;
    if(state.status!=='done'||!state.decision)throw Error(state.error??'Оценка не завершена. Основной запрос не отправлен.');
    decision=state.decision;
   }
   if(!mounted.current||cancelled.current)throw Error('Оценка отменена. Черновик сохранён.');
   if(JSON.stringify(cur.composer.draft)!==draftSnapshot||JSON.stringify(cur.composer.selection)!==selectionSnapshot)throw Error('Запрос или настройки изменились во время оценки. Отправьте актуальный черновик ещё раз.');
   setStage('Применяю выбранные параметры…');
   const applied=await cur.composer.setSelection({providerId:before.providerId,model:decision.model,reasoningLevel:decision.reasoningLevel,serviceTier:decision.serviceTier});
   if(applied.providerId!==before.providerId||applied.model!==decision.model||applied.reasoningLevel!==decision.reasoningLevel||(applied.serviceTier??'default')!==decision.serviceTier)throw Error('BB изменил выбранные параметры: они недоступны на этом аккаунте. Проверьте модель, глубину и скорость. Запрос не отправлен.');
   setPreview(short(applied.model)+' · '+(effortNames[applied.reasoningLevel]??applied.reasoningLevel)+' · '+(speedNames[applied.serviceTier??'default']??applied.serviceTier));
   if(cur.composer.scope.kind==='thread')await rpc.call('recordSubmission',{threadId:cur.composer.scope.threadId,decision});
   if(!mounted.current||cancelled.current||JSON.stringify(cur.composer.draft)!==draftSnapshot)throw Error('Черновик изменился или оценка отменена. Запрос не отправлен.');
   setStage('Отправляю…');cur.composer.setInputLock(false);
   await cur.composer.submit({...options,...(cur.composer.isRunning?{experimental_mode:'queue-if-active' as const}:{}),experimental_data:{decision}});
   setPanel(null);
  }catch(e){if(mounted.current)setError(String((e as Error).message??e));}
  finally{if(routeJob.current)void rpc.call('routeCancel',{id:routeJob.current}).catch(()=>{});routeJob.current=null;sending.current=false;cur.composer.setInputLock(false);cur.composer.setTextEffect(null);if(mounted.current){setBusy(false);setPendingText('');}}
 }
 const sendRef=useRef(applyAndSend);sendRef.current=applyAndSend;
 useEffect(()=>{
  if(!ready)return;const box=composerBox(feedbackRoot.current);if(!box)return;
  return installVoiceRouting(box,{snapshot:()=>({key:latest.current.composer.key,text:latest.current.composer.text,blocked:latest.current.composer.isSubmittingBlocked}),pending:(active)=>{voicePending.current=active;setBusy(active);setStage(active?'Расшифровываю запись…':'');},send:()=>sendRef.current(),error:setError,cancelled:()=>cancelled.current,start:()=>{cancelled.current=false;}});
 },[ready,composer.key]);
 useEffect(()=>{
  if(!ready||!feedbackRoot.current)return;
  const box=composerBox(feedbackRoot.current);if(!box){setError('Эта версия поля ввода BB не поддерживается. Используйте штатное меню.');return;}
  let touched:HTMLElement[]=[];
  const hideNative=()=>{box.querySelectorAll<HTMLButtonElement>('button[aria-label]').forEach(b=>{if(!root.current?.contains(b)&&/provider.*model|провайдер.*модел/i.test(b.getAttribute('aria-label')??'')){if(!b.classList.contains('rz-auto-native-hidden')){b.classList.add('rz-auto-native-hidden');touched.push(b);}}});};hideNative();
  const observer=new MutationObserver(hideNative);observer.observe(box,{childList:true,subtree:true});
  let intercepting=false;
  const send=(ev:Event)=>{ev.preventDefault();ev.stopImmediatePropagation();if(intercepting)return;intercepting=true;void sendRef.current().finally(()=>{intercepting=false;});};
  const click=(ev:Event)=>{const target=ev.target instanceof Element?ev.target:null;const submit=target?.closest('[data-promptbox-submit-action]');if(submit&&box.contains(submit)&&!(submit as HTMLButtonElement).disabled&&!/start voice|начать голос|stop run|остановить|прервать/i.test(submit.getAttribute('aria-label')??''))send(ev);};
  const enter=(ev:KeyboardEvent)=>{if(ev.key!=='Enter'||ev.shiftKey||ev.altKey||ev.ctrlKey||ev.metaKey||ev.isComposing||ev.repeat)return;const target=ev.target instanceof Element?ev.target:null;if(sending.current&&target?.closest('[contenteditable],textarea')){ev.preventDefault();ev.stopImmediatePropagation();return;}if(!target?.closest('[contenteditable=true],textarea')||root.current?.contains(target))return;if(box.querySelector('[data-promptbox-typeahead-menu]')||document.querySelector('[data-promptbox-typeahead-menu]'))return;if(composer.isEmpty)return;send(ev);};
  const form=(ev:Event)=>{if(box.contains(ev.target as Node)||ev.target===box)send(ev);};
  box.addEventListener('click',click,true);box.addEventListener('keydown',enter,true);box.addEventListener('submit',form,true);
  return()=>{observer.disconnect();touched.forEach(e=>e.classList.remove('rz-auto-native-hidden'));box.removeEventListener('click',click,true);box.removeEventListener('keydown',enter,true);box.removeEventListener('submit',form,true);};
 },[ready,composer]);
 useLayoutEffect(()=>{
  if(!panel||!root.current)return;
  const node=root.current,doc=node.ownerDocument,win=doc.defaultView;if(!win)return;
  const anchor=node.querySelector<HTMLElement>(`[data-rz-panel="${panel}"]`);if(!anchor)return;
  const place=()=>{
   const rect=anchor.getBoundingClientRect(),width=Math.min(320,Math.max(0,win.innerWidth-24));
   const above=Math.max(0,Math.min(win.innerHeight,rect.top)-20),below=Math.max(0,win.innerHeight-rect.bottom-20),up=above>=180||above>=below;
   setMenuPosition({visibility:'visible',left:Math.max(12,Math.min(rect.left,win.innerWidth-width-12)),width,maxHeight:Math.min(400,up?above:below),...(up?{bottom:Math.max(12,win.innerHeight-rect.top+8)}:{top:Math.max(12,rect.bottom+8)}),fontFamily:win.getComputedStyle(node).fontFamily});
  };
  const scroll=(e:Event)=>{if(!menuRoot.current?.contains(e.target as Node))place();};
  place();const observer=new ResizeObserver(place);observer.observe(node);observer.observe(anchor);
  win.addEventListener('resize',place);doc.addEventListener('scroll',scroll,true);
  return()=>{observer.disconnect();win.removeEventListener('resize',place);doc.removeEventListener('scroll',scroll,true);};
 },[panel]);
 useEffect(()=>{
  if(!panel||!root.current)return;const doc=root.current.ownerDocument;
  const outside=(e:PointerEvent)=>{const path=e.composedPath();if(!path.includes(root.current!)&&!path.includes(menuRoot.current!))setPanel(null);};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setPanel(null);root.current?.querySelector<HTMLButtonElement>(`[data-rz-panel="${panel}"]`)?.focus();}};
  doc.addEventListener('pointerdown',outside,true);doc.addEventListener('keydown',escape);
  return()=>{doc.removeEventListener('pointerdown',outside,true);doc.removeEventListener('keydown',escape);};
 },[panel]);
 async function enableSmartAccess(){setBusy(true);setError('');try{await sdk.plugins.updateSettings({pluginId:'ruteza-auto-model',values:{allowLocalPoolAccess:true}});setNotice('Умный выбор готов. Отправьте запрос — модель будет выбрана по его тексту и контексту.');}catch(e){setError('Не удалось включить умный выбор: '+String((e as Error).message));}finally{setBusy(false);}}
 async function setEnabled(enabled:boolean){setPanel(null);setBusy(true);try{
  if(!enabled&&prefs.model!=='auto'){
   const model=models.find(m=>m.id===prefs.model||m.model===prefs.model);
   if(model){const effort=prefs.effort==='auto'?composer.selection?.reasoningLevel:prefs.effort;const supported=model.supportedReasoningEfforts.some(e=>e.reasoningEffort===effort);await composer.setSelection({model:model.model,reasoningLevel:supported?effort:model.defaultReasoningEffort??model.supportedReasoningEfforts[0]?.reasoningEffort,serviceTier:tiers(model).includes(prefs.speed)?prefs.speed:'default'});}
  }
  await sdk.plugins.updateSettings({pluginId:'ruteza-auto-model',values:{enabled}});
 }catch(e){setError('Не удалось изменить режим: '+String((e as Error).message));}finally{setBusy(false);}}
 const needsPoolConsent=ready&&values?.smartRouting!==false&&values?.allowLocalPoolAccess!==true&&(prefs.model==='auto'||prefs.effort==='auto');
 const feedback=<div ref={feedbackRoot} className="rz-auto-feedback" style={{display:isBusy||feedbackError||notice||needsPoolConsent?'block':'none'}}>
  {isBusy?<div className="rz-auto-pending" role="status" aria-live="polite"><div><span className="rz-auto-progress" aria-hidden="true"/><span>{background?.stage??stage}</span>{background
   ?background.cancel&&<button type="button" onClick={background.cancel}>Отмена</button>
   :<button type="button" onClick={()=>void cancelRoute()}>Отмена</button>}</div><p>{background?.text??pendingText}</p></div>:(feedbackError||notice)&&<div className="rz-auto-send-error" role={feedbackError?'alert':'status'}>{feedbackError||notice}</div>}
  {!isBusy&&needsPoolConsent&&<div className="rz-auto-setup" role="status"><strong>Включить умный выбор?</strong><p>Модель оценит ваш запрос и контекст чата через подключённые аккаунты BB. Оценка расходует их лимиты. Доступ используется только на этом сервере BB, без копирования токенов входа.</p><div className="rz-auto-setup-actions"><button type="button" onClick={()=>void enableSmartAccess()}>Разрешить умный выбор</button><button type="button" onClick={()=>void setEnabled(false)}>Выбирать вручную</button></div></div>}
 </div>;
 if(!composer.selection)return feedback;
 if(!ready)return <>{feedback}{actionTarget&&createPortal(<div ref={root} className="rz-auto rz-auto-off-state"><button type="button" className="rz-auto-enable" disabled={isBusy} onClick={()=>void setEnabled(true)}>Включить автовыбор</button></div>,actionTarget)}</>;
 const selected=models.find(m=>m.id===prefs.model||m.model===prefs.model);
 const effortOptions=selected?.supportedReasoningEfforts??Array.from(new Map(models.flatMap(m=>m.supportedReasoningEfforts).map(e=>[e.reasoningEffort,e])).values());
 const speedOptions=selected?tiers(selected):Array.from(new Set(models.flatMap(tiers)));
 const allSpeedOptions=Array.from(new Set([...speedOptions,...(provider?.serviceTiers??[]).map(t=>t.id)]));
 const open=(p:Panel)=>{setPanel(panel===p?null:p);};
 const chooseProvider=async(id:string)=>{setPanel(null);if(id===providerId)return;setBusy(true);try{const result=await composer.setSelection({providerId:id});if(result.providerId!==id)throw Error('Этот провайдер недоступен. Настройте его в BB.');}catch(e){setError(String((e as Error).message));}finally{setBusy(false);}};
 function modelChange(value:string){let next={...prefs,model:value};const m=models.find(m=>m.id===value);if(m&&!tiers(m).includes(next.speed)){next.speed='default';setNotice('У этой модели нет выбранного ускорения. Установлена обычная скорость.');}void change(next);}

 return <>{feedback}{actionTarget&&createPortal(<div ref={root} className="rz-auto" translate="no" data-ruteza-auto="0.3.1">
  <div className="rz-auto-controls" aria-label="Выбор модели Рутезы">
   {(['provider','model','effort','speed'] as const).map(p=><button type="button" key={p} data-rz-panel={p} aria-label={'Выбрать '+({provider:'провайдера',model:'модель',effort:'рассуждения',speed:'скорость'}[p])} aria-expanded={panel===p} disabled={isBusy} onClick={()=>open(p)}>{p==='speed'&&<Icon name="Gauge" className="rz-auto-icon"/>}<span className="rz-auto-label">{p==='model'?'Модель':p==='effort'?'Рассуждения':p==='speed'?'Скорость':null}</span><span>{p==='provider'?(provider?.displayName??providerId):p==='model'?(prefs.model==='auto'?'Авто':short(selected?.displayName??prefs.model)):p==='effort'?(effortNames[prefs.effort]??prefs.effort):(speedNames[prefs.speed]??prefs.speed)}</span><Icon name="ChevronDown" className="rz-auto-chevron"/></button>)}
  </div>
  {panel&&root.current&&createPortal(<section key={panel} ref={menuRoot} className="rz-auto-menu" translate="no" style={menuPosition} aria-label={titles[panel]}><header><strong>{titles[panel]}</strong><span>{panel==='provider'?'Вручную':provider?.displayName}</span></header><div className="rz-auto-list">
   {panel==='provider'&&readyProviders===null&&<p className="rz-auto-status">Проверяю подключения…</p>}
   {panel==='provider'&&readyProviders?.length===0&&<p className="rz-auto-status">Нет подключённых провайдеров</p>}
   {panel==='provider'&&directory.providers.filter(p=>p.available&&readyProviders?.includes(p.id)).map(p=><Row key={p.id} name={p.displayName} active={p.id===providerId} description={p.id==='codex'?'Подключённые аккаунты':undefined} disabled={!p.available} onClick={()=>void chooseProvider(p.id)}/>)}
   {panel!=='provider'&&loading&&<p className="rz-auto-status">Загрузка каталога…</p>}
   {panel==='model'&&<><Row name="Авто" description={values?.smartRouting===false?'Быстрые локальные правила без смыслового анализа истории':'Оценивать задачу и контекст через модель'} active={prefs.model==='auto'} disabled={providerId!=='codex'} onClick={()=>void change({...prefs,model:'auto'})}/><div className="rz-auto-section">Выбрать вручную</div>{models.map(m=><Row key={m.id} name={m.displayName} description={familyHint(m)} active={prefs.model===m.id||prefs.model===m.model} onClick={()=>modelChange(m.id)}/>)}</>}
   {panel==='effort'&&<><Row name="Авто" description={values?.smartRouting===false?'Выбирать глубину по локальным правилам':'Оценивать глубину с учётом контекста'} active={prefs.effort==='auto'} disabled={providerId!=='codex'} onClick={()=>void change({...prefs,effort:'auto'})}/><div className="rz-auto-section">Выбрать вручную</div>{effortOptions.map(e=><Row key={e.reasoningEffort} name={effortNames[e.reasoningEffort]??e.reasoningEffort} active={prefs.effort===e.reasoningEffort} onClick={()=>void change({...prefs,effort:e.reasoningEffort})}/>)}</>}
   {panel==='speed'&&allSpeedOptions.map(id=>{const available=speedOptions.includes(id);const compatible=models.filter(m=>tiers(m).includes(id)).map(m=>m.displayName).join(', ');return <Row key={id} name={(speedNames[id]??id)+(id==='fast'?' · Fast':id==='ultrafast'?' · Ultrafast':'')} active={prefs.speed===id} disabled={!available} description={!available?'Нет у выбранной модели'+(compatible?'. Доступно для: '+compatible:''):id==='default'?'Стандартный режим':id==='ultrafast'?'Самый быстрый режим этой модели':'Ускорение; расход лимитов может быть выше'} onClick={()=>void change({...prefs,speed:id})}/>;})}
  </div><footer><span>{panel==='provider'?'Аккаунт определяет пул BB':'Выбор в этом чате'}</span><button type="button" className="rz-auto-off" onClick={()=>void setEnabled(false)}>Отключить автовыбор</button></footer></section>,root.current.ownerDocument.body)}
 </div>,actionTarget)}</>;
}

function MessageMetadata({message}:ExperimentalMessageMetadataProps){
 const metadataRoot=useRef<HTMLSpanElement>(null);
 const sdk=useSdk(),rpc=useRpc<typeof contract>();const [text,setText]=useState(''),[reason,setReason]=useState(''),[consumption,setConsumption]=useState<{answer:UsageReport;choice?:UsageReport;preparation?:UsageReport}|null>(null),[details,setDetails]=useState(false);
 useEffect(()=>{
  if(message.role!=='assistant'||!message.turnId)return;
  let live=true;
  async function load(){try{
   // Read only executions of messages sent with this plugin. Old messages
   // without a matching plugin audit cause no history read.
   const audits=await rpc.call('audit',{threadId:message.threadId});
   if(!live||!audits.length)return;
   const events=await sdk.threads.events.list({threadId:message.threadId,types:['client/turn/requested','turn/input/accepted','provider/modelFallback','thread/contextWindowUsage/updated','thread/tokenUsage/updated','turn/started','turn/completed','thread/context/cleared'],limit:'100',order:'desc'});
   const rows=events.filter(e=>e.scope.kind==='turn'&&e.scope.turnId===message.turnId);
   const accepted=rows.find(e=>e.type==='turn/input/accepted');
   const requestId=accepted?.type==='turn/input/accepted'?accepted.data.clientRequestId:null;
   const audit=audits.find(a=>a.requestId===requestId);
   if(!audit){if(live)setText('');return;}
   const executionEvent=events.find(e=>e.type==='client/turn/requested'&&e.data.requestId===requestId);
   const execution=executionEvent?.type==='client/turn/requested'?executionEvent.data.execution:null;
   const fallback=rows.find(e=>e.type==='provider/modelFallback');
   const usage=rows.find(e=>e.type==='thread/contextWindowUsage/updated');
   const confirmed=fallback?.type==='provider/modelFallback'?fallback.data.fallbackModel:usage?.type==='thread/contextWindowUsage/updated'?usage.data.contextWindowUsage.snapshot?.model:null;
   const model=confirmed??execution?.model??audit.execution.model??audit.decision.model;
   if(!live)return;
   setText(short(model)+' · '+(effortNames[execution?.reasoningLevel??audit.execution.reasoningLevel??audit.decision.reasoningLevel]??'')+' · '+(speedNames[execution?.serviceTier??audit.execution.serviceTier??'default']??''));
   setConsumption({answer:usageForTurn(events,message.turnId!),choice:audit.decision.routingUsage,preparation:audit.decision.preparationUsage});
   setReason(audit.decision.reason+(audit.decision.elapsedMs!==undefined?' · '+(audit.decision.elapsedMs/1000).toFixed(1)+' с':'')+(audit.decision.cached?' · из кэша':'')+(audit.decision.contextTruncated?' · оценка по сокращённому контексту':''));
  }catch{/* metadata failure must never break the message */}}
  void load();const timer=setInterval(load,5000);return()=>{live=false;clearInterval(timer);};
 },[message.id,message.turnId,message.role,rpc,sdk]);
 useEffect(()=>{
  if(!details)return;
  const root=metadataRoot.current;if(!root)return;
  const doc=root.ownerDocument;
  const outside=(event:PointerEvent)=>{if(!event.composedPath().includes(root))setDetails(false);};
  doc.addEventListener('pointerdown',outside,true);
  return()=>doc.removeEventListener('pointerdown',outside,true);
 },[details]);
 if(!text)return null;const detailsId='rz-auto-details-'+message.id;
 return <span ref={metadataRoot} className="rz-auto-message" translate="no" onKeyDown={e=>{if(e.key==='Escape'&&details){setDetails(false);e.stopPropagation();e.currentTarget.querySelector<HTMLButtonElement>('button')?.focus();}}}><button className="rz-auto-summary" type="button" onClick={()=>setDetails(!details)} aria-expanded={details} aria-controls={detailsId} title="Модель запроса, причина выбора и расход токенов"><span>{text}</span></button>{details&&<span id={detailsId} className="rz-auto-details" role="region" aria-label="Сведения об ответе"><span className="rz-auto-brand">Подготовлено Рутезой <UrlLink href="https://ruteza.com/">ruteza.com</UrlLink></span><span>{reason}</span>{consumption&&<TokenDetails {...consumption}/>}</span>}</span>;
}

function TokenDetails({answer,choice,preparation}:{answer:UsageReport;choice?:UsageReport;preparation?:UsageReport}){
 const fmt=(n:number)=>new Intl.NumberFormat('ru-RU').format(n);
 const reports=[{name:'Ответ',report:answer},{name:'Выбор модели',report:choice},{name:'Подготовка',report:preparation}];
 const complete=reports.every(r=>r.report?.coverage==='turn'||r.report?.coverage==='none');
 const total=complete?reports.reduce((sum,r)=>sum+(r.report?.counts?.totalTokens??0),0):null;
 return <span className="rz-auto-tokens"><span>Токены</span>{reports.filter(r=>r.name!=='Подготовка'||(r.report?.counts?.totalTokens??0)>0).map(({name,report})=><span className="rz-auto-token-row" key={name}><span className="rz-auto-token-title"><span>{name}</span><span>{formatUsage(report)}</span></span>{report?.counts&&<span className="rz-auto-token-breakdown">Вход: {fmt(report.counts.inputTokens)} · из кэша: {fmt(report.counts.cachedInputTokens)} · выход: {fmt(report.counts.outputTokens)}{report.counts.reasoningOutputTokens>0&&<> · рассуждения: {fmt(report.counts.reasoningOutputTokens)}</>}</span>}</span>)}{total!==null&&<span className="rz-auto-token-title"><span>Всего за запрос</span><span>{fmt(total)} токенов</span></span>}<span className="rz-auto-token-note">Кэш — часть входа. Токены не равны списанию подписки.</span></span>;
}

function Settings(){return <PluginInfo/>;}
export default definePluginApp(app=>{app.slots.experimental_appOverlay({id:'ruteza-model-notice',component:ModelNotice});app.composer.customize({id:'ruteza-model-controls',scopes:['thread','new-thread'],actions:[{id:'selection',component:ActionMount}],banners:[{id:'send-feedback',chrome:'bare',component:Controls}]});app.slots.experimental_messageMetadata({id:'ruteza-selection-metadata',placement:'above',component:MessageMetadata});app.slots.settingsSection({id:'ruteza-auto-info',title:'Ruteza Model Router',component:Settings});});
