type Item=Record<string,unknown>;
const record=(v:unknown):v is Item=>typeof v==='object'&&v!==null&&!Array.isArray(v);
function developerText(item:Item){if(item.role!=='developer'||item.type!=='message'||!Array.isArray(item.content)||item.content.length!==1)return null;const p=item.content[0];return record(p)&&['input_text','text'].includes(String(p.type))&&typeof p.text==='string'?p.text:null;}
const replacement=(text:string)=>/^<model_instructions>\s*The current model is [^\n]+\.\s*The following instructions replace the previous base instructions:/u.test(text)&&/<\/model_instructions>\s*$/u.test(text);
const synchronization=(text:string)=>text.startsWith('<multi_agent_role>')||text.startsWith('<multi_agent_mode>')||text.startsWith('This is an incremental tools update. Previously declared tools remain available for direct calls unless explicitly marked unavailable.');
function mergeTools(lists:unknown[][]):unknown[]{
 const slots=new Map<string,Item>();
 for(const list of lists)for(const item of list){if(!record(item)||typeof item.type!=='string'||typeof item.name!=='string'||!item.name)throw Error('unknown tool schema');const key=item.name,previous=slots.get(key);if(previous&&(previous.type==='namespace')!==(item.type==='namespace'))throw Error('tool kind changed');
  if(item.type==='namespace'){if(!Array.isArray(item.tools)||previous&&!Array.isArray(previous.tools))throw Error('unknown namespace');slots.set(key,{...item,tools:mergeTools([...(previous?[previous.tools as unknown[]]:[]),item.tools])});}
  else if(['function','custom'].includes(item.type))slots.set(key,item);
  else throw Error('unknown tool type');
 }
 return [...slots.values()];
}
function toolNames(tools:unknown[],prefix=''):string[]{return tools.flatMap(t=>record(t)&&typeof t.name==='string'?t.type==='namespace'&&Array.isArray(t.tools)?toolNames(t.tools,prefix+t.name+'.'):[prefix+t.name]:[]);}
export function optimizeMainRequest(request:Item){
 const stats={removedModelInstructions:0,removedDuplicateSynchronizations:0,consolidatedToolUpdates:0,toolNamesBefore:0,toolNamesAfter:0,savedChars:0,skipReason:''};
 if(!Array.isArray(request.input)||request.previous_response_id){stats.skipReason='unsupported-or-server-history';return {request,stats};}
 const input=request.input;if(!input.every(record)){stats.skipReason='unknown-input-items';return {request,stats};}
 const remove=new Set<number>(),models=input.map((x,i)=>({i,text:developerText(x)})).filter(x=>x.text!==null&&replacement(x.text));
 // The provider explicitly says each such block REPLACES the previous base instructions.
 // Keep the latest one verbatim. Base instructions, permissions and project instructions are untouched.
 for(const m of models.slice(0,-1)){remove.add(m.i);stats.removedModelInstructions++;}
 const seen=new Set<string>();for(let i=input.length-1;i>=0;i--){if(remove.has(i))continue;const text=developerText(input[i]);if(text===null||!synchronization(text))continue;if(seen.has(text)){remove.add(i);stats.removedDuplicateSynchronizations++;}else seen.add(text);}
 const updates=input.map((item,i)=>({item,i})).filter(({item})=>item.role==='developer'&&item.type==='additional_tools'&&Array.isArray(item.tools));
 let consolidated:Item|undefined,lastTools=-1;
 if(updates.length>1){try{
  const merged=mergeTools(updates.map(x=>x.item.tools as unknown[]));
  const before=[...new Set(updates.flatMap(x=>toolNames(x.item.tools as unknown[])))].sort(),after=[...new Set(toolNames(merged))].sort();
  if(JSON.stringify(before)!==JSON.stringify(after))throw Error('tool inventory changed');
  // Incremental declarations retain earlier names; the last definition of each name wins.
  // Existing unavailable-tool notices and every historical call/result remain unchanged.
  const last=updates.at(-1)!;lastTools=last.i;consolidated={...last.item,tools:merged};stats.toolNamesBefore=before.length;stats.toolNamesAfter=after.length;
  for(const u of updates.slice(0,-1)){remove.add(u.i);stats.consolidatedToolUpdates++;}
 }catch{/* Unknown schema: keep all tool definitions without attempting a lossy rewrite. */}}
 const next=input.flatMap((item,i)=>remove.has(i)?[]:[i===lastTools&&consolidated?consolidated:item]);
 // All user/assistant messages, tool calls/results and configuration updates retain object identity and order.
 stats.savedChars=JSON.stringify(input).length-JSON.stringify(next).length;
 return {request:{...request,input:next},stats};
}
