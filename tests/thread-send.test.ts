import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {ComposerDraftSnapshot, PluginComposerApi} from '@get-bb/plugin-sdk/app';
import {clearAcceptedDraft,draftInput,runThreadSend,sendState} from '../thread-send';

test('переключение чата не отменяет отправку и не подменяет исходный черновик',async()=>{
  let finishChoice!: () => void;
  const choosing=new Promise<void>(resolve=>{finishChoice=resolve;});
  let first:ComposerDraftSnapshot={text:'Исходный запрос',mentions:[],attachments:[]};
  const second:ComposerDraftSnapshot={text:'Другой черновик',mentions:[],attachments:[]};
  const origin={replace:(update:(draft:ComposerDraftSnapshot)=>ComposerDraftSnapshot)=>{first=update(first);}} as PluginComposerApi;
  const accepted:string[]=[];
  const job=runThreadSend('thread-a',first.text,async({signal,progress,committing})=>{
    const snapshot=JSON.stringify(first);
    progress('Модель оценивает задачу');
    await choosing;
    assert.equal(signal.aborted,false);
    committing();
    accepted.push('thread-a');
    clearAcceptedDraft(origin,snapshot);
  });

  // A different composer appears while A is awaiting the routing decision.
  assert.equal(sendState('thread-b'),null);
  await runThreadSend('thread-a',first.text,async()=>assert.fail('Повторная отправка'));
  finishChoice();
  await job;

  assert.deepEqual(accepted,['thread-a']);
  assert.equal(first.text,'');
  assert.equal(second.text,'Другой черновик');
  assert.equal(sendState('thread-a'),null);
});

test('принятая отправка не стирает более новый черновик',()=>{
  const edited:ComposerDraftSnapshot={text:'Новый текст',mentions:[],attachments:[]};
  let saved=edited;
  const composer={replace:(update:(draft:ComposerDraftSnapshot)=>ComposerDraftSnapshot)=>{saved=update(saved);}} as PluginComposerApi;
  clearAcceptedDraft(composer,JSON.stringify({...edited,text:'Отправленный текст'}));
  assert.equal(saved,edited);
});

test('отправка сохраняет упоминания, источник вложения и размер',()=>{
  const input=draftInput({
    text:'@Файл',
    mentions:[{from:0,to:5,label:'Файл',kind:'plugin',pluginId:'files',provider:'paths',id:'file-id'}],
    attachments:[{type:'localFile',path:'docs/a.txt',name:'a.txt',sizeBytes:12,sourceProjectId:'proj-a'}],
  });
  assert.deepEqual(input,[
    {type:'text',text:'@Файл',mentions:[{start:0,end:5,resource:{kind:'plugin',label:'Файл',pluginId:'files',itemId:'file-id'}}]},
    {type:'localFile',path:'docs/a.txt',name:'a.txt',sizeBytes:12,sourceProjectId:'proj-a'},
  ]);
});


test('картинка без текста проходит RPC без undefined и сохраняет источник',async()=>{
 const {contract,routeInput}=await import('../contract');
 const input=draftInput({text:'',mentions:[],attachments:[{type:'localImage',path:'/tmp/test.png',name:'test.png'}]});
 const strictJson=(value:unknown):void=>{
  assert.notEqual(value,undefined);
  if(Array.isArray(value))value.forEach(strictJson);
  else if(value!==null&&typeof value==='object')Object.values(value).forEach(strictJson);
 };
 strictJson(input);
 const choice={model:'gpt-6.2-sol',reasoningLevel:'low',serviceTier:'default',modelAuto:true,effortAuto:true,reason:'Изображение'};
 assert.equal(contract.sendRouted.input.safeParse({threadId:'thr-a',decision:choice,input}).success,true);
 const request={threadId:'thr-a',projectId:null,environmentId:null,providerId:'codex',text:'',preferences:{model:'auto',effort:'auto',speed:'default'},attachments:[{name:'test.png',image:true}]};
 assert.equal(routeInput.safeParse(request).success,true);
 assert.equal(routeInput.safeParse({...request,attachments:[]}).success,false);
});
