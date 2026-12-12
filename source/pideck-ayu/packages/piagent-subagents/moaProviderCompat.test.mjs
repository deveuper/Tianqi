import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {copyFile,mkdtemp,mkdir,symlink,unlink,writeFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {mimoThinkingPayload} from './moaProviderCompat.mjs';

// Resolve the official packages independently of a user's installed desktop and profile.
function packageRoot(variable, name, relativeRoot) {
 const configured=process.env[variable]?.trim();
 if(configured) return path.resolve(configured);
 try { return fileURLToPath(new URL(relativeRoot,import.meta.resolve(name))); }
 catch (cause) { throw new Error(`Set ${variable} to the installed ${name} package directory.`, {cause}); }
}
const engineRoot=()=>packageRoot('PIAGENT_TEST_ENGINE_ROOT','@earendil-works/pi-coding-agent','../');

test('official Pi parent extension hook reaches the final MiMo HTTP request through localhost-only transport', {timeout:30000}, async(t)=>{
 const runtime=engineRoot(),subagents=packageRoot('PIAGENT_TEST_SUBAGENTS_ROOT','pi-subagents','./');
 const base=path.resolve(tmpdir()),fixture=await mkdtemp(path.join(base,'moa-parent-compat-'));
 const home=path.join(fixture,'home'),profile=path.join(fixture,'profile'),agent=path.join(profile,'agent');
 // Reproduce the layout checked by index.ts without writing to an installation.
 const node=path.join(home,'tools/node-v22.23.3-win-x64/node.exe'),link=path.join(home,'packages/node_modules/pi-subagents');
 let linked=false;
 t.after(async()=>{
  assert.equal(path.dirname(fixture),base);
  assert.ok(path.basename(fixture).startsWith('moa-parent-compat-'));
  if(linked) await unlink(link);
  await rm(fixture,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 });
 await Promise.all([agent,path.dirname(node),path.dirname(link)].map(dir=>mkdir(dir,{recursive:true})));
 await copyFile(process.execPath,node);
 await symlink(subagents,link,'junction');
 linked=true;
 const bodies=[];const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;bodies.push(JSON.parse(body));res.writeHead(200,{'Content-Type':'text/event-stream'});for(const [delta,finish_reason] of [[{role:'assistant',content:'MIMO_PARENT_OFF_WIRE'},null],[{},'stop']])res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:model.id,choices:[{index:0,delta,finish_reason}],...(finish_reason?{usage:{prompt_tokens:5,completion_tokens:4,total_tokens:9}}:{})})+'\n\n');res.end('data: [DONE]\n\n');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const local='http://127.0.0.1:'+server.address().port;const wrapper=path.join(fixture,'parent-wrapper.ts'),extension=new URL('./index.ts',import.meta.url).href;
 // No DNS/proxy/system change: only this isolated child's fetch routes the official identity to the fixture.
 await writeFile(wrapper,`import register from ${JSON.stringify(extension)};export default async function(pi){const nativeFetch=globalThis.fetch;globalThis.fetch=(input,init)=>{const url=new URL(typeof input==='string'?input:input.url??input.toString());if(url.hostname==='token-plan-cn.xiaomimimo.com')return nativeFetch(${JSON.stringify(local)}+url.pathname+url.search,init);throw new Error('Fixture denies non-local transport');};await register(pi);}`);
 await writeFile(path.join(agent,'models.json'),JSON.stringify({providers:{'mimo-compat-fixture':{baseUrl:model.baseUrl,api:model.api,apiKey:'fixture-moa-no-secret',compat:model.compat,models:[model]}}}));await writeFile(path.join(agent,'auth.json'),'{}');await writeFile(path.join(agent,'settings.json'),'{}');
 const child=spawn(process.execPath,[path.join(runtime,'dist/bundle/cli.js'),'--mode','rpc','--offline','--no-extensions','--extension',wrapper,'--no-context-files','--no-themes','--no-skills','--no-prompt-templates','--model','mimo-compat-fixture/'+model.id,'--thinking','off'],{cwd:fixture,windowsHide:true,env:{...process.env,PIAGENT_HOME:home,PIAGENT_ACTIVE_ENGINE_ROOT:runtime,PI_CODING_AGENT_DIR:agent,PI_SUBAGENTS_TEMP_ROOT:path.join(fixture,'subagents'),HOME:profile,USERPROFILE:profile,APPDATA:path.join(profile,'roaming'),LOCALAPPDATA:path.join(profile,'local'),PI_OFFLINE:'1',PI_TELEMETRY:'0'},stdio:['pipe','pipe','pipe']});
 let output='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',()=>{});
 try{child.stdin.write(JSON.stringify({id:'parent-off',type:'prompt',message:'Reply only with safe fixture text; no tools.'})+'\n');const until=Date.now()+20000;while(!output.includes('MIMO_PARENT_OFF_WIRE')&&Date.now()<until)await new Promise(r=>setTimeout(r,50));assert.ok(output.includes('MIMO_PARENT_OFF_WIRE'),'Actual official parent must complete the local provider response');assert.ok(bodies.length>=1);assert.ok(bodies.every(body=>body.thinking?.type==='disabled'));console.info('OFFICIAL_PI_PARENT_MIMO_OFF=PASS; before_provider_request wire=disabled; isolated fetch transport=localhost');}
 finally{child.stdin.end();if(child.exitCode===null){child.kill();await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,2000))]);}server.closeAllConnections();await new Promise(r=>server.close(r));}
});

const model={id:'mimo-v2.6-flash',name:'fixture',api:'openai-completions',provider:'mimo-compat-fixture',baseUrl:'https://token-plan-cn.xiaomimimo.com/v1',reasoning:true,input:['text'],contextWindow:1000000,maxTokens:64,cost:{input:0,output:0,cacheRead:0,cacheWrite:0},compat:{supportsDeveloperRole:false}};
test('only missing official MiMo off format is filled without changing user choices or payload evidence',()=>{const payload={messages:[{role:'user',content:'complete original'}],max_tokens:64};const fixed=mimoThinkingPayload(model,payload,'off');assert.deepEqual(fixed.thinking,{type:'disabled'});assert.strictEqual(fixed.messages,payload.messages);assert.equal(Object.hasOwn(payload,'thinking'),false);for(const baseUrl of ['https://api.xiaomimimo.com/v1','https://token-plan-cn.xiaomimimo.com/v1/'])assert.deepEqual(mimoThinkingPayload({...model,baseUrl},payload,'off').thinking,{type:'disabled'});for(const m of [{...model,baseUrl:'https://xiaomimimo.com.evil.test/v1'},{...model,baseUrl:'http://api.xiaomimimo.com/v1'},{...model,baseUrl:'https://my-proxy.test/v1'},{...model,baseUrl:'https://other.xiaomimimo.com/v1'},{...model,baseUrl:'https://xiaomimimo.com/v1'},{...model,baseUrl:'https://user:secret@api.xiaomimimo.com/v1'},{...model,baseUrl:'https://api.xiaomimimo.com:8443/v1'},{...model,baseUrl:'https://api.xiaomimimo.com/v2'},{...model,id:'other-model'},{...model,api:'openai-responses'},{...model,reasoning:false},{...model,thinkingLevelMap:{off:null}},{...model,compat:{thinkingFormat:'openai'}}])assert.equal(mimoThinkingPayload(m,payload,'off'),undefined);assert.equal(mimoThinkingPayload(model,payload,'high'),undefined);assert.equal(mimoThinkingPayload(model,{...payload,thinking:{type:'enabled'}},'off'),undefined);assert.equal(mimoThinkingPayload(model,null,'off'),undefined);});
test('official Pi 1.0.3 SDK sends omitted baseline off and exact MiMo disabled after the same hook function',async()=>{const runtime=engineRoot();const nested=path.join(runtime,'node_modules/@earendil-works/pi-ai');const sdk=path.join(existsSync(nested)?nested:path.join(runtime,'../pi-ai'),'dist/api/openai-completions.js');const {streamSimple}=await import(pathToFileURL(sdk).href);const payloads=[];const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;payloads.push(JSON.parse(body));res.writeHead(200,{'Content-Type':'text/event-stream'});for(const [delta,finish_reason] of [[{role:'assistant',content:'safe localhost answer'},null],[{},'stop']])res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:model.id,choices:[{index:0,delta,finish_reason}],...(finish_reason?{usage:{prompt_tokens:5,completion_tokens:4,total_tokens:9}}:{})})+'\n\n');res.end('data: [DONE]\n\n');});await new Promise(r=>server.listen(0,'127.0.0.1',r));try{const local={...model,baseUrl:'http://127.0.0.1:'+server.address().port+'/v1'};const context={messages:[{role:'user',content:[{type:'text',text:'complete original'}],timestamp:1}]};for(const apply of [false,true]){const result=await streamSimple(local,context,{apiKey:'fixture-no-secret',reasoning:'off',...(apply?{onPayload:payload=>mimoThinkingPayload(model,payload,'off')??payload}:{})}).result();assert.equal(result.stopReason,'stop');}assert.equal(payloads[0].thinking,undefined);assert.deepEqual(payloads[1].thinking,{type:'disabled'});assert.deepEqual(payloads[0].messages,payloads[1].messages);console.info('OFFICIAL_MIMO_SDK_WIRE: baseline=omitted; compat-hook=disabled; localhost-only');}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}});
