// Only the known Codex session-model advisory. Other warnings stay native.
export function parseModelNotice(text:string){
 const m=text.trim().match(/^This session was recorded with model `([a-zA-Z0-9._-]+)` but is resuming with `([a-zA-Z0-9._-]+)`\. Consider switching back to `\1` as it may affect Codex performance\.$/);
 return m?{previous:m[1],current:m[2]}:null;
}
