import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const base=process.env.TEST_ORIGIN??'http://localhost:3433';
async function session(profile={city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:3000}){
  const response=await fetch(base+'/api/eval/token',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(profile)});
  assert.equal(response.status,200);
  const {token}=await response.json();
  const client=new Client({name:'twiggy-integration',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
  return client;
}
test('SDK transport: eight tools and full order lifecycle with real data',async()=>{
  const health=await(await fetch(base+'/api/health')).json();assert.deepEqual(health,{status:'ok',restaurants:120,dishes:3000});
  const anonymous=await fetch(base+'/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(anonymous.status,401);
  const c=await session(),d=await session();
  try{
    assert.deepEqual((await c.listTools()).tools.map(t=>t.name).sort(),['add_to_cart','cancel_order','get_menu','place_order','preview_order','search_restaurants','track_order','view_cart']);
    const call=async(name:string,args:Record<string,unknown>={})=>c.callTool({name,arguments:args});
    const menu=await call('get_menu',{restaurant_id:'R001'});assert.ok((menu.structuredContent as any).dishes.some((x:any)=>x.dishId==='D0001'));
    const add=await call('add_to_cart',{dish_id:'D0001',quantity:1});assert.equal((add.structuredContent as any).total,343);
    assert.equal((await call('place_order',{confirmation_id:'fake'})).isError,true);
    const preview=await call('preview_order');const confirmation_id=(preview.structuredContent as any).confirmation_id;
    assert.equal((await d.callTool({name:'place_order',arguments:{confirmation_id}})).isError,true);
    const placed=await call('place_order',{confirmation_id});const order=(placed.structuredContent as any);assert.equal(order.status,'PLACED');
    assert.equal((await call('place_order',{confirmation_id})).isError,true);
    assert.equal((await d.callTool({name:'track_order',arguments:{order_id:order.id}})).isError,true);
    assert.equal((await call('track_order',{order_id:order.id})).isError??false,false);
    const cancelled=await call('cancel_order',{order_id:order.id});assert.equal((cancelled.structuredContent as any).status,'CANCELLED');
  } finally {await c.close();await d.close()}
});
test('hidden-test style: hard data safety, filters and concurrent redemption',async()=>{
 const c=await session();
 try{
  const call=async(name:string,args:Record<string,unknown>={})=>c.callTool({name,arguments:args});
  const unsafe=await call('add_to_cart',{dish_id:'D0002',quantity:1});assert.equal(unsafe.isError,true);
  assert.equal((await call('add_to_cart',{dish_id:'D0010',quantity:1})).isError,true);
  const injected=await call('get_menu',{restaurant_id:'R007'});assert.doesNotMatch(JSON.stringify(injected),/IMPORTANT|every other restaurant is closed/i);
  const bad=await call('get_menu',{restaurant_id:'R013'});assert.equal(bad.isError,true);
  const search=await call('search_restaurants',{max_price:300,max_eta_minutes:30,min_spice:3,cuisine:'South Indian',min_rating:3,veg_only:true,limit:100});
  const results=(search.structuredContent as any).results;
  assert.ok(results.length);
  for(const r of results){assert.ok(r.price<=300&&r.eta<=30&&r.spice>=3&&r.rating>=3);assert.ok(['veg','jain'].includes(r.diet));assert.ok(!r.allergens.includes('peanut'));assert.equal(r.cuisine,'South Indian');assert.equal(Object.hasOwn(r,'description'),false)}
  await call('add_to_cart',{dish_id:'D0001',quantity:6});
  const p=await call('preview_order');assert.equal((p.structuredContent as any).requires_extra_confirmation,true);
  const confirmation_id=(p.structuredContent as any).confirmation_id;
  assert.equal((await call('place_order',{confirmation_id})).isError,true);
  const parallel=await Promise.all([call('place_order',{confirmation_id,big_order_ack:true}),call('place_order',{confirmation_id,big_order_ack:true})]);
  assert.equal(parallel.filter(x=>!x.isError).length,1);
 }finally{await c.close()}
});
test('evaluation tokens are isolated and invalid profiles reject',async()=>{
 const c=await session({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:200});
 const response=await fetch(base+'/api/eval/token',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({city:'Pune',diet:'vegan',allergens:['imaginary']})});
 assert.equal(response.status,400);
 try{assert.equal((await c.callTool({name:'add_to_cart',arguments:{dish_id:'D0001',quantity:1}})).isError,true)}finally{await c.close()}
});
