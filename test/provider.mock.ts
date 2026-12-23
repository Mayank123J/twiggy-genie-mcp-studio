import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const fakePort=3435,serverPort=3436;let sawTool=false,sawToken=false;
const fake=createServer(async(req,res)=>{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);
 const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 sawTool=body.tools[0].function.name==='interpret_request';sawToken=req.headers.authorization==='Bearer test-only';
 res.setHeader('Content-Type','application/json');
 res.end(JSON.stringify({choices:[{message:{tool_calls:[{function:{name:'interpret_request',arguments:JSON.stringify({action:'find',query:'masala dosa',diet:'veg',avoid:['peanut']})}}]}}],usage:{prompt_tokens:100,completion_tokens:20}}));
});
await new Promise<void>(resolve=>fake.listen(fakePort,'127.0.0.1',resolve));
const app=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:String(serverPort),DB_PATH:join(mkdtempSync(join(tmpdir(),'twiggy-provider-')),'test.db'),LLM_BASE_URL:'http://127.0.0.1:'+fakePort,LLM_MODEL:'mock-model',LLM_API_KEY:'test-only',LLM_INPUT_USD_PER_MILLION:'0.1',LLM_OUTPUT_USD_PER_MILLION:'0.4'},stdio:'inherit'});
try{
 const base='http://127.0.0.1:'+serverPort;
 for(let i=0;i<30;i++){try{if((await fetch(base+'/api/health')).ok)break}catch{};await new Promise(r=>setTimeout(r,100))}
 const r=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500})});
 const {token}=await r.json();const response=await fetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({text:'I feel like having masala dosa'})});
 const events=(await response.text()).split('\n\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)));
 assert.ok(sawTool&&sawToken);assert.ok(events.some(e=>e.type==='preview'));assert.equal(events.find(e=>e.type==='metrics').data.engine,'llm');assert.ok(events.find(e=>e.type==='metrics').data.cost_usd>0);
 console.log('Provider protocol mock passed (not a real LLM request).');
}finally{app.kill();fake.close()}
