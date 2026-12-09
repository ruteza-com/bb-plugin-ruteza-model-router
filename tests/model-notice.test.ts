import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseModelNotice} from '../model-notice-parser';
const notice='This session was recorded with model `gpt-6.2-sol` but is resuming with `gpt-6-luna`. Consider switching back to `gpt-6.2-sol` as it may affect Codex performance.';
test('matches the complete advisory and preserves model identities',()=>assert.deepEqual(parseModelNotice(notice),{previous:'gpt-6.2-sol',current:'gpt-6-luna'}));
test('does not replace errors, mixed content, or other warnings',()=>{for(const text of ['Rate limit exceeded',notice+' Important error',notice.replace('switching back to `gpt-6.2-sol`','switching back to `another-model`')])assert.equal(parseModelNotice(text),null);});
