import {test} from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.TEST_ORIGIN??'http://127.0.0.1:3434';
async function init(budget=5000){
 const response=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget})});
 const {token}=await response.json();const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 return {async chat(text:string){const response=await fetch(base+'/api/chat',{method:'POST',headers,body:JSON.stringify({text})});assert.equal(response.status,200);return(await response.text()).split('\n\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)))},async get(path:string){return(await fetch(base+path,{headers})).json()}};
}
test('agent: ambiguous yes cannot order, edits stale preview, confirmation and tracking',async()=>{
 const t=await init();
 let result=await t.chat('yes');assert.match(result.find(x=>x.type==='message').data,/no current preview/i);
 result=await t.chat('something nice');assert.ok(result.some(x=>x.type==='message'&&x.data.endsWith('?')));
 result=await t.chat('order masala dosa');const p=result.find(x=>x.type==='preview');assert.ok(p);
 result=await t.chat('make it two');const edit=result.find(x=>x.type==='preview');assert.ok(edit);assert.equal(edit.data.lines[0].quantity,2);
 await t.chat('yes, but what else?');assert.equal((await t.get('/api/orders')).length,0);
 await t.chat('review cart');await t.chat('yes');assert.equal((await t.get('/api/orders')).length,1);
 const track=await t.chat('track order');assert.ok(track.some(e=>e.type==='order'));
 const usual=await t.chat('my usual');assert.ok(usual.some(e=>e.type==='choices'));
});
test('agent refuses requested allergy and preserves strict profile budget',async()=>{
 const t=await init(400);
 const r=await t.chat('order 10 paneer biryanis');assert.ok(r.some(e=>e.type==='message'&&/within|budget|exact safe match/i.test(e.data)));
 assert.equal((await t.get('/api/cart')).total,0);assert.equal((await t.get('/api/orders')).length,0);
});
test('group link only adds safe items; placement closes sharing',async()=>{
 const prof={city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500};
 const t=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(prof)});
 const {token}=await t.json(),headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const group=await(await fetch(base+'/api/group/create',{method:'POST',headers})).json();
 const root=base+'/api/group/'+group.code;
 const d=await(await fetch(root)).json();assert.ok(d.options.length);assert.equal(Object.hasOwn(d,'profile'),false);assert.equal(Object.hasOwn(d,'address'),false);
 const add=(dish_id:string,quantity=1)=>fetch(root+'/add',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dish_id,quantity})});
 assert.equal((await add('D0010')).status,400);
 assert.equal((await add('D0002')).status,400);
 assert.equal((await add('D0001')).status,200);
 assert.equal((await add('D0001')).status,400);
 const cart=await(await fetch(base+'/api/cart',{headers})).json();assert.equal(cart.total,343);
 const chat=async(text:string)=>(await(await fetch(base+'/api/chat',{method:'POST',headers,body:JSON.stringify({text})})).text());
 assert.match(await chat('review cart'),/preview/);assert.match(await chat('yes'),/Order placed/);
 assert.equal((await add('D0001')).status,400);
});
test('signup and login with isolated demo account',async()=>{
 const email='eval-'+Date.now()+'@example.test',password='DemoPassForTest-123',profile={city:'Pune',diet:'jain',allergens:['gluten'],budget:500,address:'Fictional test address'};
 const post=(path:string,body:any)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const sign=await post('/api/auth/signup',{email,password,profile});assert.equal(sign.status,201);const initial=await sign.json();
 const wrong=await post('/api/auth/login',{email,password:'WrongPassword123'});assert.equal(wrong.status,400);
 const login=await post('/api/auth/login',{email,password});assert.equal(login.status,200);const fresh=await login.json();
 assert.equal(initial.profile.id,fresh.profile.id);assert.notEqual(initial.token,fresh.token);
 const read=await fetch(base+'/api/profile',{headers:{Authorization:'Bearer '+fresh.token}});assert.equal((await read.json()).address,'Fictional test address');
});
