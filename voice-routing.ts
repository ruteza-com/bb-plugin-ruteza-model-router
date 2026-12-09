// BB's voice "send" bypasses DOM submit. Convert it to native transcription
// into the draft, then use the exact same routing pipeline as typed text.
export type VoiceSnapshot={key:string;text:string;blocked:boolean};
export async function awaitTranscript(before:VoiceSnapshot,read:()=>VoiceSnapshot,aborted:()=>boolean,wait:()=>Promise<void>,now=Date.now){
 const deadline=now()+120000;
 while(true){
  if(aborted())throw Error('Отправка записи отменена. Расшифрованный текст останется в черновике.');
  const current=read();
  if(current.key!==before.key)throw Error('Чат изменился. Голосовой запрос не отправлен.');
  if(current.text!==before.text&&current.text.trim()&&!current.blocked)return current.text;
  if(now()>=deadline)throw Error('Расшифровка не завершена. Проверьте голосовой ввод BB; запрос не отправлен.');
  await wait();
 }
}
const sendLabel=/^(Send voice input|Отправить голосовой ввод|Отправить голосовое сообщение|Отправить запись)$/i;
const stopLabel=/^(Stop and add to draft|Остановить и добавить в черновик|Остановить запись и добавить в черновик)$/i;
export function installVoiceRouting(box:HTMLElement,options:{snapshot:()=>VoiceSnapshot;pending:(active:boolean)=>void;send:()=>Promise<void>;error:(text:string)=>void;cancelled:()=>boolean;start:()=>void}){
 let disposed=false,active=false;
 const buttons=()=>Array.from(box.querySelectorAll<HTMLButtonElement>('button[aria-label]'));
 async function run(stop:HTMLButtonElement){
  if(active)return;active=true;options.start();const before=options.snapshot();options.pending(true);
  try{stop.click();await awaitTranscript(before,options.snapshot,()=>disposed||options.cancelled(),()=>new Promise(resolve=>setTimeout(resolve,80)));if(disposed)return;options.pending(false);await options.send();}
  catch(e){if(!disposed)options.error(String((e as Error).message));}
  finally{active=false;if(!disposed)options.pending(false);}
 }
 const intercept=(event:Event)=>{
  const target=event.target instanceof Element?event.target.closest('button'):null;
  const keyboard=event instanceof KeyboardEvent&&event.key==='Enter'&&!event.shiftKey&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.isComposing;
  if(!keyboard&&!(target&&sendLabel.test(target.getAttribute('aria-label')??'')))return;
  const stop=buttons().find(b=>!b.disabled&&stopLabel.test(b.getAttribute('aria-label')??''));if(!stop)return;
  event.preventDefault();event.stopImmediatePropagation();void run(stop);
 };
 // Register before the normal send handler, in the same composer only.
 box.addEventListener('click',intercept,true);box.addEventListener('keydown',intercept,true);
 return()=>{disposed=true;box.removeEventListener('click',intercept,true);box.removeEventListener('keydown',intercept,true);};
}
