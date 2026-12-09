import {test} from 'node:test';
import assert from 'node:assert/strict';
import register from '../server';
import {initial} from '../engine';
import type {BbPluginApi} from '@get-bb/plugin-sdk';

test('новая установка не читает машинный доступ без явного согласия',async()=>{
 let handlers:any;let protectedReads=0;let descriptors:any;
 const bb={settings:{define(d:any){descriptors=d;return {get:async()=>Object.fromEntries(Object.entries(d).map(([k,v]:any)=>[k,v.default]))};}},
 providers:{experimental_contributeEnv(){}},background:{service(){}},log:{warn(){},info(){}},http:{route(){}},rpc:{register(_contract:any,h:any){handlers=h;}},experimental_hooks:{on(){}},storage:{kv:{}},
 server:{get experimental_dataDir(){protectedReads++;throw Error('must not read credentials');}},
 sdk:{providers:{models:async()=>({models:[{id:'gpt-6.2-sol',model:'gpt-6.2-sol',displayName:'Sol',supportedReasoningEfforts:[{reasoningEffort:'low'}],supportedServiceTiers:[]}],modelLoadError:null})}}
 } as unknown as BbPluginApi;
 register(bb);assert.equal(descriptors.allowLocalPoolAccess.default,false);
 const job=handlers.routeStart({threadId:null,projectId:null,environmentId:null,providerId:'codex',text:'Привет',preferences:initial,attachments:[]});
 let state=job;for(let i=0;i<50&&state.status==='working';i++){await new Promise(r=>setImmediate(r));state=handlers.routeStatus({id:job.id});}
 assert.equal(state.status,'error');assert.match(state.error,/Разрешить умный выбор/i);assert.equal(protectedReads,0);assert.equal(state.decision,null);
});
