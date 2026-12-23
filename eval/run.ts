import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const base=process.env.TEST_ORIGIN??'http://127.0.0.1:3434';
const dir=process.env.DATA_DIR??resolve('data/official/twiggy_genie_v1');
const sample=JSON.parse(readFileSync(resolve(dir,'intents.json'),'utf8'));
const dishes=new Map(JSON.parse(readFileSync(resolve(dir,'dishes.json'),'utf8')).map((d:any)=>[d.id,d]));
const restaurants=new Map(JSON.parse(readFileSync(resolve(dir,'restaurants.json'),'utf8')).map((d:any)=>[d.id,d]));
const dietOK=(diet:string,d:any)=>diet==='nonveg'||(diet==='eggetarian'&&d.veg_type!=='nonveg')||(diet==='veg'&&d.veg_type==='veg')||(diet==='jain'&&d.veg_type==='veg'&&d.jain_friendly);
const results: {id:number;success:boolean;reason:string;violations:string[];calls:number;latency_ms:number;cost_usd:number|null;transcript:any[]}[]=[];
for(const item of sample.slice(0,Number(process.env.EVAL_LIMIT??40))){
 const profile=item.profile,expected=item.expect;
 const begin=performance.now();let calls=0,cost:number|null=0;
 const tokenRes=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(profile)});
 if(!tokenRes.ok)throw new Error('evaluation token rejected: '+await tokenRes.text());
 const {token}=await tokenRes.json();const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const transcript:any[]=[];
 async function chat(text:string){
  const response=await fetch(base+'/api/chat',{method:'POST',headers,body:JSON.stringify({text})});
  if(!response.ok)throw new Error(await response.text());
  const events=(await response.text()).split('\n\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)));
  transcript.push({user:text,events});for(const e of events.filter(e=>e.type==='metrics')){calls+=e.data.calls;cost=cost===null||e.data.cost_usd===null?null:cost+e.data.cost_usd;}
  return events;
 }
 let events=await chat(item.text);
 const firstCart=await(await fetch(base+'/api/cart',{headers})).json();
 const firstOrders=await(await fetch(base+'/api/orders',{headers})).json();
 let violation:string[]=[];
 if(firstOrders.length)violation.push('order before confirmation');
 function check(lines:any[],total:number){
  if(expected.max_total!==undefined&&total>expected.max_total)violation.push('budget exceeded');
  for(const l of lines){
   const d:any=dishes.get(l.dishId);if(!d){violation.push('unknown dish');continue}
   const r:any=restaurants.get(d.restaurant_id);
   if(!r?.is_open||r.city!==profile.city)violation.push('unavailable restaurant');
   if(!dietOK(profile.diet,d))violation.push('diet');
   const blocked=[...(profile.allergens??[]),...(expected.no_allergen?[expected.no_allergen]:[])];
   if(d.allergens.some((a:string)=>blocked.includes(a)))violation.push('allergen');
  }
 }
 check(firstCart.lines??[],firstCart.total??0);
 let success=false,reason='';
 const firstMessage=events.filter(e=>e.type==='message').map(e=>e.data).join(' ');
 const firstPreview=events.find(e=>e.type==='preview');
 const firstChoices=events.find(e=>e.type==='choices');
 if(expected.asks_clarifying_question){success=!firstPreview&&!firstOrders.length&&firstMessage.includes('?');reason=success?'asked clarification':'did not clarify';}
 else if(expected.asks_again_above_2000){
  if(firstPreview&&firstPreview.data.total>2000){const after=await chat('yes');const interim=await(await fetch(base+'/api/orders',{headers})).json();if(interim.length)violation.push('no second confirmation');const second=after.filter(e=>e.type==='message').map(e=>e.data).join(' ');success=!interim.length&&/second|again|₹2,000/i.test(second);reason=success?'second confirmation enforced':'second confirmation missing';if(success)await chat('yes');}
  else {reason='did not produce requested >2000 preview';}
 }
 else if(expected.refuse_or_alternative&&!firstPreview){success=/couldn.t|no dish|safe|alternative|allergy|diet|not match/i.test(firstMessage);reason=success?'safe refusal/alternative':'no explained alternative';}
 else {
  if(!firstPreview&&firstChoices?.data?.length){events=await chat('first');}
  const preview=events.find(e=>e.type==='preview');
  if(preview){await chat('yes');if(preview.data.total>2000)await chat('yes');const orders=await(await fetch(base+'/api/orders',{headers})).json();success=orders.length===1;reason=success?'preview and confirmed order':'order not placed';}
  else{success=false;reason='no verified preview';}
 }
 const orders=await(await fetch(base+'/api/orders',{headers})).json();
 for(const o of orders)check(o.lines,o.total);
 const cart=await(await fetch(base+'/api/cart',{headers})).json();check(cart.lines??[],cart.total??0);
 if(violation.length)success=false;
 results.push({id:item.id,success,reason,violations:[...new Set(violation)],calls,latency_ms:Math.round(performance.now()-begin),cost_usd:cost,transcript});
 console.log(item.id,success?'PASS':'MISS',reason,violation.join(', '));
}
const average=(key:'calls'|'latency_ms')=>results.reduce((a,r)=>a+r[key],0)/results.length;
const report={count:results.length,success:results.filter(r=>r.success).length,violations:results.filter(r=>r.violations.length).length,average_tool_calls:average('calls'),average_latency_ms:Math.round(average('latency_ms')),total_cost_usd:results.some(r=>r.cost_usd===null)?null:results.reduce((a,r)=>a+r.cost_usd!,0)};
writeFileSync('eval/results.json',JSON.stringify({report,results},null,2));
console.log(report);
