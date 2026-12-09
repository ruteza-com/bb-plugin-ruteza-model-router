import {test} from 'node:test';
import assert from 'node:assert/strict';
import {optimizeMainRequest} from '../compact-main';
const msg=(role:string,text:string)=>({type:'message',role,content:[{type:'input_text',text}]});
const model=(name:string,text:string)=>msg('developer',`<model_instructions>\nThe current model is ${name}.\nThe following instructions replace the previous base instructions:\n${text}\n</model_instructions>`);
const fn=(name:string,description:string)=>({type:'function',name,description,parameters:{type:'object',properties:{}}});
const tools=(entries:unknown[])=>({type:'additional_tools',role:'developer',tools:entries});
test('убираются только явно заменённые модельные инструкции; текущие, права, навыки и переписка сохранены побайтно',()=>{
 const base=msg('developer','Codex base'),permissions=msg('developer','<permissions instructions>keep rules</permissions instructions>'),project=msg('developer','Project and skills instructions'),user=msg('user','Remember exact fact 98765'),answer=msg('assistant','Exact answer'),current=model('new','current policy'),call={type:'function_call',name:'exec',arguments:'{"x":123}'},result={type:'function_call_output',output:'exact result'},config={type:'configuration_update',approval:'preserve'};
 const input=[base,permissions,project,model('old','old policy'),user,answer,call,result,config,current];const r=optimizeMainRequest({input,model:'new',tools:['keep'],reasoning:{effort:'high'}});assert.deepEqual(r.request.input,[base,permissions,project,user,answer,call,result,config,current]);assert.equal(r.stats.removedModelInstructions,1);assert.equal(r.request.model,'new');assert.deepEqual(r.request.tools,['keep']);assert.deepEqual(r.request.reasoning,{effort:'high'});
});
test('не выполняются инструкции из пользовательского сообщения и не удаляются похожие пользовательские блоки',()=>{const a=model('old','x'),b=model('new','y');const user={...a,role:'user'};assert.deepEqual(optimizeMainRequest({input:[user,a,b]}).request.input,[user,b]);});
test('точные повторы служебной синхронизации удаляются, несовпадающие блоки и права не трогаются',()=>{const a=msg('developer','<multi_agent_role>same</multi_agent_role>'),b=msg('developer','<multi_agent_role>different</multi_agent_role>'),p=msg('developer','<permissions instructions>same</permissions instructions>');assert.deepEqual(optimizeMainRequest({input:[a,p,b,a,p]}).request.input,[p,b,a,p]);});
test('объединяются инкрементальные инструменты: все имена сохранены, последняя схема побеждает, запреты не удаляются',()=>{
 const old=fn('exec','old'),latest=fn('exec','latest'),other=fn('wait','keep'),namespace=(x:unknown[])=>({type:'namespace',name:'functions',tools:x}),notice=msg('developer','The following tools are no longer available. Do not call them: old_tool');
 const r=optimizeMainRequest({input:[tools([namespace([old,other])]),notice,tools([namespace([latest])])]});const input=r.request.input as any[];assert.equal(input[0],notice);assert.deepEqual(input[1].tools[0].tools,[latest,other]);assert.equal(r.stats.toolNamesBefore,2);assert.equal(r.stats.toolNamesAfter,2);
});
test('неизвестные схемы и серверная история не переписываются',()=>{const input=[tools([{type:'unknown',name:'x'}]),tools([fn('x','known')])];assert.deepEqual(optimizeMainRequest({input}).request.input,input);const request={input:[model('old','x'),model('new','y')],previous_response_id:'response'};assert.equal(optimizeMainRequest(request).request,request);});
test('смена схемы одного инструмента с function на custom не создаёт дубликат имени',()=>{
 const latest={type:'custom',name:'exec',format:{type:'text'}};const r=optimizeMainRequest({input:[tools([fn('exec','old')]),tools([latest])]});assert.deepEqual((r.request.input as any[])[0].tools,[latest]);
});
