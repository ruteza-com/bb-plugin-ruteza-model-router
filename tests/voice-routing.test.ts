import {test} from 'node:test';
import assert from 'node:assert/strict';
import {awaitTranscript} from '../voice-routing';
const before={key:'chat-1',text:'Исходный черновик',blocked:true};
test('голосовой выбор ждёт готовый текст, включая снятие блокировки транскрипции',async()=>{
 let count=0,current=before;
 const result=await awaitTranscript(before,()=>current,()=>false,async()=>{count++;current=count===1?{...before,text:'Исходный черновик. Переведи token'}:{...current,blocked:false};});
 assert.equal(count,2);assert.equal(result,'Исходный черновик. Переведи token');
});
test('пустая расшифровка и старый черновик не отправляются',async()=>{
 let count=0;await assert.rejects(awaitTranscript(before,()=>({...before,blocked:false}),()=>count>=2,async()=>{count++;}),/отменена/);assert.equal(count,2);
});
test('переход в другой чат отменяет голосовую отправку',async()=>{
 await assert.rejects(awaitTranscript(before,()=>({...before,key:'chat-2',text:'новый текст',blocked:false}),()=>false,async()=>{}),/Чат изменился/);
});
test('ошибка/таймаут транскрипции не отправляет сохранённый текст',async()=>{
 let clock=0;await assert.rejects(awaitTranscript(before,()=>before,()=>false,async()=>{clock=120001;},()=>clock),/не завершена/);
});

test('кнопка голосовой отправки вызывает расшифровку и ровно одну общую отправку',async()=>{
 const {installVoiceRouting}=await import('../voice-routing');
 class FakeElement{closest(){return this;}}
 class FakeKey extends Event{key='';shiftKey=false;ctrlKey=false;altKey=false;metaKey=false;isComposing=false;}
 const previousElement=globalThis.Element,previousKey=globalThis.KeyboardEvent;
 (globalThis as any).Element=FakeElement;(globalThis as any).KeyboardEvent=FakeKey;
 let snapshot={...before},stops=0,sends=0,pending=false;
 class Button extends FakeElement{disabled=false;constructor(readonly label:string,readonly action=()=>{}){super();}getAttribute(){return this.label;}click(){this.action();}}
 const stop=new Button('Остановить и добавить в черновик',()=>{stops++;snapshot={...before,text:'Голосовая задача',blocked:false};}),send=new Button('Отправить голосовой ввод');
 class Box extends EventTarget{querySelectorAll(){return [stop,send];}}
 const box=new Box();const errors:string[]=[];
 const dispose=installVoiceRouting(box as any,{snapshot:()=>snapshot,start(){},cancelled:()=>false,pending:v=>{pending=v;},send:async()=>{assert.equal(snapshot.text,'Голосовая задача');assert.equal(pending,false);sends++;},error:e=>errors.push(e)});
 try{
  const click=()=>{const event=new Event('click',{cancelable:true});Object.defineProperty(event,'target',{value:send});box.dispatchEvent(event);return event;};
  assert.equal(click().defaultPrevented,true);click();await new Promise(r=>setImmediate(r));
  assert.equal(stops,1);assert.equal(sends,1);assert.deepEqual(errors,[]);
  dispose();click();assert.equal(sends,1);
 }finally{dispose();globalThis.Element=previousElement;globalThis.KeyboardEvent=previousKey;}
});
