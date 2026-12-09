import {test} from 'node:test';
import assert from 'node:assert/strict';
import {usageForTurn,formatUsage,noUsage,unavailable} from '../usage';
const counts=(input:number,output=10,cached=0,reasoning=2)=>({inputTokens:input,outputTokens:output,cachedInputTokens:cached,reasoningOutputTokens:reasoning,totalTokens:input+output});
const event=(seq:number,type:string,turnId:string,data:unknown={})=>({seq,type,scope:{kind:'turn',turnId},data});
const usage=(seq:number,turnId:string,total=counts(500),last=counts(100),providerThreadId='provider-a')=>event(seq,'thread/tokenUsage/updated',turnId,{providerThreadId,tokenUsage:{total,last}});
test('расход всего запроса — разность накопленных счётчиков относительно предыдущего завершённого хода',()=>{
 const events=[usage(2,'previous',counts(100,10,80,2)),event(3,'turn/completed','previous'),event(4,'turn/started','current'),usage(6,'current',counts(150,30,110,7)),usage(7,'current',counts(210,50,160,12)),event(8,'turn/completed','current')];
 const result=usageForTurn(events,'current');assert.equal(result.coverage,'turn');assert.deepEqual(result.counts,counts(110,40,80,10));
});
test('дубли обновлений не удваивают расход',()=>{const events=[usage(2,'p',counts(100)),event(3,'turn/completed','p'),event(4,'turn/started','c'),usage(5,'c',counts(200)),usage(6,'c',counts(200))];assert.equal(usageForTurn(events,'c').counts?.inputTokens,100);});
test('без подтверждённого начала отсчёта показывается только последний вызов, а не весь чат',()=>{const r=usageForTurn([event(4,'turn/started','c'),usage(7,'c',counts(10000),counts(100,20))],'c');assert.equal(r.coverage,'last-call');assert.equal(r.counts?.totalTokens,120);});
test('пропуск предыдущего хода и смена сеанса провайдера не дают ложной разности',()=>{
 const before=[usage(1,'old'),event(2,'turn/completed','old'),event(3,'turn/completed','missing'),event(4,'turn/started','c'),usage(5,'c')];assert.equal(usageForTurn(before,'c').coverage,'last-call');
 const reset=[usage(1,'p'),event(2,'turn/completed','p'),event(3,'turn/started','c'),usage(4,'c',counts(900),counts(100),'provider-b')];assert.equal(usageForTurn(reset,'c').coverage,'last-call');
});
test('отрицательная разность после сброса не считается расходом запроса',()=>{assert.equal(usageForTurn([usage(1,'p',counts(900)),event(2,'turn/completed','p'),event(3,'turn/started','c'),usage(4,'c',counts(100))],'c').coverage,'last-call');});
test('новый одноразовый служебный сеанс учитывается целиком',()=>{const r=usageForTurn([usage(4,'c',counts(200,20,180,4))],'c',true);assert.equal(r.coverage,'turn');assert.equal(r.counts?.totalTokens,220);});
test('чужой ход и отсутствующие данные не превращаются в ноль; явное отсутствие вызова — ноль',()=>{
 assert.equal(usageForTurn([usage(4,'other')],'c').coverage,'unavailable');assert.equal(formatUsage(unavailable()),'Провайдер не передал данные');assert.equal(formatUsage(noUsage()),'0 токенов · без запроса к модели');
});
test('явная очистка контекста запрещает вычитать старый счётчик даже при положительной разности',()=>{
 const events=[usage(1,'p',counts(100)),event(2,'turn/completed','p'),event(3,'thread/context/cleared','p'),event(4,'turn/started','c'),usage(5,'c',counts(300))];assert.equal(usageForTurn(events,'c').coverage,'last-call');
});
