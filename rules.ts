import type {Decision,RouteInput} from './contract';
import type {Model} from './engine';
import {allowedModels} from './semantic';
import {noUsage} from './usage';
// Explicitly selected, limited local heuristics. Never a fallback for smart-mode failures.
export function rulesDecision(input:RouteInput,models:readonly Model[]):Decision{
 const text=input.text.toLowerCase().trim();let family='sol',effort='medium',reason='Обычный режим: универсальная модель и средняя глубина по локальным правилам. Смысл истории не анализируется.';
 if(/^(переведи|translate|сократи|исправь опечатк|исправь пунктуаци)/.test(text)&&text.length<1200||/^(привет[!. ]*|спасибо[!. ]*|hi[!. ]*|hello[!. ]*)$/.test(text)){
  family='luna';effort='low';reason='Обычный режим: короткое текстовое преобразование или приветствие по локальным правилам.';
 }else if(input.attachments.some(a=>a.image)||/скриншот|дизайн|вёрстк|верстк|макет|screenshot|visual design|ui design/.test(text)){
  family='terra';effort='high';reason='Обычный режим: изображение или задача по интерфейсу по локальным признакам.';
 }else if(/архитектур|миграци|уязвим|безопасност|аудит|race condition|deadlock|security audit/.test(text)){
  family='astra';effort=text.length>6000?'xhigh':'high';reason='Обычный режим: повышенная глубина по локальным признакам сложной задачи. История не интерпретируется.';
 }
 const candidates=allowedModels(models,input.preferences),selected=candidates.find(m=>m.model.includes(family))??candidates.find(m=>m.isDefault)??candidates[0];
 if(!selected)throw Error('Нет модели с выбранной скоростью и глубиной. Измените настройки.');
 const supported=selected.supportedReasoningEfforts.map(e=>e.reasoningEffort),depth=input.preferences.effort!=='auto'?input.preferences.effort:supported.includes(effort)?effort:supported.includes('medium')?'medium':supported[0];
 return {model:selected.model,reasoningLevel:depth,serviceTier:input.preferences.speed,reason,modelAuto:input.preferences.model==='auto',effortAuto:input.preferences.effort==='auto',method:'rules',routingUsage:noUsage(),preparationUsage:noUsage()};
}
