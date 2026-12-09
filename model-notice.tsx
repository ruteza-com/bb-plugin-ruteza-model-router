import {useEffect} from 'react';
import {useSettings} from '@get-bb/plugin-sdk/app';

import {parseModelNotice} from './model-notice-parser';
export function ModelNotice(){
 const {values}=useSettings();
 useEffect(()=>{
  if(!values||values.enabled===false)return;
  const doc=document,win=doc.defaultView!;
  const patches=new Map<HTMLElement,HTMLElement>();
  let queued=false,stopped=false;
  const restore=(native:HTMLElement,custom:HTMLElement)=>{native.classList.remove('rz-model-notice-native');custom.remove();patches.delete(native);};
  const scan=()=>{
   queued=false;if(stopped)return;
   for(const [native,custom] of patches)if(!native.isConnected||!custom.isConnected||native.textContent!==custom.dataset.sourceNotice)restore(native,custom);
   for(const text of doc.querySelectorAll<HTMLElement>('span.whitespace-pre-wrap.text-foreground')){
    const models=parseModelNotice(text.textContent??'');if(!models)continue;
    if(text.closest('.prose,.markdown-body,pre,code,[contenteditable],[data-ruteza-model-notice]'))continue;
    let native:HTMLElement|null=text;
    for(let depth=0;native&&depth<5;depth++,native=native?.parentElement??null){
     if(!native.querySelector(':scope > svg[data-icon="AlertTriangle"]'))continue;
     if(patches.has(native)||!native.parentElement)break;
     const details=doc.createElement('details');details.dataset.rutezaModelNotice='';details.dataset.sourceNotice=native.textContent??'';details.className='rz-model-notice';details.setAttribute('translate','no');
     const summary=doc.createElement('summary');summary.textContent=`Модель изменена: ${models.previous.replace(/^gpt-/,'')} → ${models.current.replace(/^gpt-/,'')}`;
     const body=doc.createElement('span');body.className='rz-model-notice-body';body.textContent='Чат продолжается на другой модели. Это может повлиять на работу агента. Чтобы продолжать на прежней модели, выберите её вручную.';
     details.append(summary,body);native.after(details);native.classList.add('rz-model-notice-native');patches.set(native,details);break;
    }
   }
  };
  const schedule=()=>{if(!queued){queued=true;win.queueMicrotask(scan);}};
  const observer=new MutationObserver(schedule);observer.observe(doc.body,{subtree:true,childList:true,characterData:true});
  const close=(e:Event)=>{for(const custom of patches.values())if(e.type==='keydown'?(e as KeyboardEvent).key==='Escape':!e.composedPath().includes(custom))custom.removeAttribute('open');};
  doc.addEventListener('pointerdown',close,true);doc.addEventListener('keydown',close,true);scan();
  return()=>{stopped=true;observer.disconnect();doc.removeEventListener('pointerdown',close,true);doc.removeEventListener('keydown',close,true);for(const [native,custom]of patches)restore(native,custom);};
 },[Boolean(values),values?.enabled]);
 return null;
}
