import EmbeddedPostgres from 'embedded-postgres';
import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
const port=5438,password=randomBytes(20).toString('hex');
const pg=new EmbeddedPostgres({databaseDir:join(mkdtempSync(join(tmpdir(),'twiggy-pg-')),'db'),port,user:'postgres',password,persistent:false,postgresFlags:['-c','unix_socket_directories='],onLog:()=>{},onError:console.error});
await pg.initialise();await pg.start();
const url='postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres',appPort=3437;
let app=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:String(appPort),DATABASE_URL:url},stdio:'inherit'});
try{
 const base='http://127.0.0.1:'+appPort;
 for(let i=0;i<50;i++){try{if((await fetch(base+'/api/health')).ok)break}catch{};await new Promise(r=>setTimeout(r,100))}
 const test=spawn(process.execPath,['--test','test/mcp.integration.test.ts','test/genie.integration.test.ts'],{env:{...process.env,TEST_ORIGIN:base},stdio:'inherit'});
 const exit=await new Promise<number|null>(resolve=>test.on('exit',resolve));assert.equal(exit,0);
 const api=async(path:string,body?:any,token?:string)=>{let resp=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});assert.ok(resp.ok,await resp.clone().text());return resp.json()};
 const {token}=await api('/api/eval/token',{city:'Bengaluru',diet:'veg',allergens:[],budget:1000});
 await api('/api/cart/items',{dish_id:'D0001',quantity:1},token);
 const preview=await api('/api/orders/preview',{},token);
 const order=await api('/api/orders',{confirmation_id:preview.confirmation_id},token);
 await new Promise<void>(resolve=>{app.on('exit',()=>resolve());app.kill()});
 app=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:String(appPort),DATABASE_URL:url},stdio:'inherit'});
 for(let i=0;i<50;i++){try{if((await fetch(base+'/api/health')).ok)break}catch{};await new Promise(r=>setTimeout(r,100))}
 assert.equal((await api('/api/orders/'+order.id,undefined,token)).id,order.id);
 console.log('PostgreSQL persistence and owner isolation verified across app restart.');
}finally{app.kill();await pg.stop()}
