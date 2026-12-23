import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import {randomBytes,createHash,scryptSync,timingSafeEqual,randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {z} from 'zod';
import {profileSchema,cities} from './catalog.ts';
import {Commerce,type Profile,PolicyError} from './domain.ts';
const tokenHash=(token:string)=>createHash('sha256').update(token).digest('hex');
type Input=z.infer<typeof profileSchema>;
type Snapshot={cart?:any;confirmations?:any[];orders?:any[];group?:{hash:string;expires:number}};
const makeToken=()=> 'tg_'+randomBytes(32).toString('base64url');
function makeProfile(input:Input):Profile{
 const center=cities[input.city];return{id:randomUUID(),city:input.city,diet:input.diet,allergens:[...new Set(input.allergens)],budget:input.budget,address:input.address??input.city+' (demo centre)',lat:input.lat??center[0],lng:input.lng??center[1]};
}
function hashPassword(password?:string){if(!password)return null;const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(password,salt,64).toString('hex')}
function validPassword(password:string,stored?:string|null){const [salt,hash]=(stored??'invalid:'+('0'.repeat(128))).split(':');return timingSafeEqual(scryptSync(password,salt,64),Buffer.from(hash,'hex'))}
function isolated(catalog:Commerce,p:Profile,state:Snapshot):Commerce{
 const c=new Commerce([...catalog.restaurants.values()],[...catalog.dishes.values()]);
 if(state.cart)c.carts.set(p.id,state.cart);
 if(state.group)c.groupShares.set(p.id,state.group);
 for(const conf of state.confirmations??[])if(conf.userId===p.id)c.confirmations.set(conf.id,conf);
 for(const o of state.orders??[])if(o.userId===p.id)c.orders.set(o.id,o);
 return c;
}
function snapshot(c:Commerce,p:Profile):Snapshot{return{cart:c.carts.get(p.id),confirmations:[...c.confirmations.values()].filter(x=>x.userId===p.id),orders:[...c.orders.values()].filter(x=>x.userId===p.id),group:c.groupShares.get(p.id)}}
export interface Storage{
 create(input:Input,email?:string,password?:string):Promise<{token:string;profile:Profile}>;
 login(email:string,password:string):Promise<{token:string;profile:Profile}>;
 auth(token:string):Promise<Profile|undefined>;
 withCommerce<T>(p:Profile,mutates:boolean,fn:(c:Commerce)=>T):Promise<T>;
 getChat(p:Profile):Promise<any>;
 saveChat(p:Profile,state:any):Promise<void>;
 leaseChat(p:Profile):Promise<boolean>;
 releaseChat(p:Profile):Promise<void>;
 makeGroup(p:Profile):Promise<string>;
 revokeGroup(p:Profile):Promise<void>;
 groupAction<T>(code:string,mutates:boolean,fn:(c:Commerce,p:Profile)=>T):Promise<T>;
}
export class SqliteStore implements Storage{
 readonly db:DatabaseSync;
 constructor(file:string,privateCatalog:Commerce){
  this.catalog=privateCatalog;if(file!==':memory:')mkdirSync(dirname(file),{recursive:true});
  this.db=new DatabaseSync(file);
  this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS state(user_id TEXT PRIMARY KEY REFERENCES users(id),data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS chat_state(user_id TEXT PRIMARY KEY REFERENCES users(id),data TEXT NOT NULL,lease_until INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS group_links(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id));');
 }
 private readonly catalog:Commerce;
 private mint(userId:string){const token=makeToken();this.db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(tokenHash(token),userId,Date.now()+7*86400000);return token}
 async create(input:Input,email?:string,password?:string){
  const p=makeProfile(input);
  try{this.db.exec('BEGIN IMMEDIATE');this.db.prepare('INSERT INTO users VALUES (?,?,?,?)').run(p.id,email?.toLowerCase()??null,hashPassword(password),JSON.stringify(p));const token=this.mint(p.id);this.db.exec('COMMIT');return {token,profile:p}}
  catch(e){this.db.exec('ROLLBACK');if(String(e).includes('UNIQUE'))throw new PolicyError('ACCOUNT_EXISTS','That email is already registered.');throw e}
 }
 async login(email:string,password:string){
  const r=this.db.prepare('SELECT id,password,profile FROM users WHERE email=?').get(email.toLowerCase());
  const ok=validPassword(password,r?.password?String(r.password):null);
  if(!r||!ok)throw new PolicyError('INVALID_CREDENTIALS','Email or password is incorrect.');
  return{token:this.mint(String(r.id)),profile:JSON.parse(String(r.profile)) as Profile};
 }
 async auth(token:string){if(!token)return undefined;const r=this.db.prepare('SELECT u.profile FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.hash=? AND s.expires>?').get(tokenHash(token),Date.now());return r?JSON.parse(String(r.profile)) as Profile:undefined}
 async withCommerce<T>(p:Profile,mutates:boolean,fn:(c:Commerce)=>T):Promise<T>{
  if(mutates)this.db.exec('BEGIN IMMEDIATE');
  try{
   const r=this.db.prepare('SELECT data FROM state WHERE user_id=?').get(p.id);
   const c=isolated(this.catalog,p,r?JSON.parse(String(r.data)):{});
   const result=fn(c);
   if(mutates){this.db.prepare('INSERT INTO state VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(p.id,JSON.stringify(snapshot(c,p)));this.db.exec('COMMIT')}
   return result;
  }catch(e){if(mutates)this.db.exec('ROLLBACK');throw e}
 }
 async getChat(p:Profile){const r=this.db.prepare('SELECT data FROM chat_state WHERE user_id=?').get(p.id);return r?JSON.parse(String(r.data)):undefined}
 async saveChat(p:Profile,state:any){this.db.prepare('INSERT INTO chat_state VALUES (?,?,0) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(p.id,JSON.stringify(state))}
 async leaseChat(p:Profile){const now=Date.now();const r=this.db.prepare("INSERT INTO chat_state VALUES (?,'null',?) ON CONFLICT(user_id) DO UPDATE SET lease_until=excluded.lease_until WHERE chat_state.lease_until<?").run(p.id,now+120000,now);return Number(r.changes)>0}
 async releaseChat(p:Profile){this.db.prepare('UPDATE chat_state SET lease_until=0 WHERE user_id=?').run(p.id)}
 async makeGroup(p:Profile){
  const code=randomBytes(24).toString('base64url'),hash=tokenHash(code);
  await this.withCommerce(p,true,c=>{c.groupShares.set(p.id,{hash,expires:Date.now()+3600000});this.db.prepare('DELETE FROM group_links WHERE user_id=?').run(p.id);this.db.prepare('INSERT INTO group_links VALUES (?,?)').run(hash,p.id)});
  return code;
 }
 async revokeGroup(p:Profile){await this.withCommerce(p,true,c=>{c.groupShares.delete(p.id);this.db.prepare('DELETE FROM group_links WHERE user_id=?').run(p.id)})}
 async groupAction<T>(code:string,mutates:boolean,fn:(c:Commerce,p:Profile)=>T):Promise<T>{
  const hash=tokenHash(code),row=this.db.prepare('SELECT u.profile FROM group_links g JOIN users u ON g.user_id=u.id WHERE g.hash=?').get(hash);
  if(!row)throw new PolicyError('GROUP_NOT_FOUND','Group link is invalid or expired.');
  const p=JSON.parse(String(row.profile)) as Profile;
  return this.withCommerce(p,mutates,c=>{const group=c.groupShares.get(p.id);if(group?.hash!==hash||group.expires<=Date.now())throw new PolicyError('GROUP_NOT_FOUND','Group link is invalid or expired.');return fn(c,p)});
 }
}
const pgDDL=[
'CREATE TABLE IF NOT EXISTS twiggy_users(id uuid PRIMARY KEY,email text UNIQUE,password text,profile jsonb NOT NULL)',
'CREATE TABLE IF NOT EXISTS twiggy_sessions(hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES twiggy_users(id),expires bigint NOT NULL)',
'CREATE TABLE IF NOT EXISTS twiggy_state(user_id uuid PRIMARY KEY REFERENCES twiggy_users(id),data jsonb NOT NULL)',
'CREATE TABLE IF NOT EXISTS twiggy_chat_state(user_id uuid PRIMARY KEY REFERENCES twiggy_users(id),data jsonb NOT NULL,lease_until bigint NOT NULL DEFAULT 0)',
'CREATE TABLE IF NOT EXISTS twiggy_group_links(hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES twiggy_users(id))',
'ALTER TABLE twiggy_group_links ENABLE ROW LEVEL SECURITY',
'ALTER TABLE twiggy_users ENABLE ROW LEVEL SECURITY',
'ALTER TABLE twiggy_sessions ENABLE ROW LEVEL SECURITY',
'ALTER TABLE twiggy_state ENABLE ROW LEVEL SECURITY',
'ALTER TABLE twiggy_chat_state ENABLE ROW LEVEL SECURITY'
];
export class PostgresStore implements Storage{
 readonly pool:pg.Pool;private readonly catalog:Commerce;private ready:Promise<void>;
 constructor(connectionString:string,catalog:Commerce){this.catalog=catalog;this.pool=new pg.Pool({connectionString,max:5,connectionTimeoutMillis:8000,idleTimeoutMillis:15000});this.ready=this.initialize()}
 private async initialize(){const client=await this.pool.connect();try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(1507739212)');for(const sql of pgDDL)await client.query(sql);await client.query('COMMIT')}catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}}
 private async mint(id:string,client:pg.Pool|pg.PoolClient){const token=makeToken();await client.query('INSERT INTO twiggy_sessions VALUES ($1,$2,$3)',[tokenHash(token),id,Date.now()+7*86400000]);return token}
 async create(input:Input,email?:string,password?:string){
  await this.ready;const p=makeProfile(input),client=await this.pool.connect();
  try{await client.query('BEGIN');await client.query('INSERT INTO twiggy_users VALUES ($1,$2,$3,$4)',[p.id,email?.toLowerCase()??null,hashPassword(password),JSON.stringify(p)]);const token=await this.mint(p.id,client);await client.query('COMMIT');return{token,profile:p}}
  catch(e:any){await client.query('ROLLBACK');if(e.code==='23505')throw new PolicyError('ACCOUNT_EXISTS','That email is already registered.');throw e}finally{client.release()}
 }
 async login(email:string,password:string){await this.ready;const r=(await this.pool.query('SELECT id,password,profile FROM twiggy_users WHERE email=$1',[email.toLowerCase()])).rows[0];const ok=validPassword(password,r?.password);if(!r||!ok)throw new PolicyError('INVALID_CREDENTIALS','Email or password is incorrect.');return{token:await this.mint(r.id,this.pool),profile:r.profile as Profile}}
 async auth(token:string){if(!token)return undefined;await this.ready;const r=(await this.pool.query('SELECT u.profile FROM twiggy_sessions s JOIN twiggy_users u ON s.user_id=u.id WHERE s.hash=$1 AND s.expires>$2',[tokenHash(token),Date.now()])).rows[0];return r?.profile as Profile|undefined}
 async withCommerce<T>(p:Profile,mutates:boolean,fn:(c:Commerce)=>T):Promise<T>{
  await this.ready;
  if(!mutates){const r=(await this.pool.query('SELECT data FROM twiggy_state WHERE user_id=$1',[p.id])).rows[0];return fn(isolated(this.catalog,p,r?.data??{}))}
  const client=await this.pool.connect();
  try{
   await client.query('BEGIN');
   // Lock the owner row, even when no cart/state exists. Competing requests cannot redeem the same preview.
   await client.query('SELECT id FROM twiggy_users WHERE id=$1 FOR UPDATE',[p.id]);
   const r=(await client.query('SELECT data FROM twiggy_state WHERE user_id=$1',[p.id])).rows[0];
   const c=isolated(this.catalog,p,r?.data??{}),result=fn(c);
   await client.query('INSERT INTO twiggy_state VALUES ($1,$2) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data',[p.id,JSON.stringify(snapshot(c,p))]);await client.query('COMMIT');return result;
  }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
 }
 async getChat(p:Profile){await this.ready;const r=(await this.pool.query('SELECT data FROM twiggy_chat_state WHERE user_id=$1',[p.id])).rows[0];return r?.data}
 async saveChat(p:Profile,state:any){await this.ready;await this.pool.query('INSERT INTO twiggy_chat_state VALUES ($1,$2,0) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data',[p.id,JSON.stringify(state)])}
 async leaseChat(p:Profile){await this.ready;const now=Date.now();const r=await this.pool.query("INSERT INTO twiggy_chat_state VALUES ($1,'null',$2) ON CONFLICT(user_id) DO UPDATE SET lease_until=excluded.lease_until WHERE twiggy_chat_state.lease_until<$3 RETURNING user_id",[p.id,now+120000,now]);return !!r.rowCount}
 async releaseChat(p:Profile){await this.ready;await this.pool.query('UPDATE twiggy_chat_state SET lease_until=0 WHERE user_id=$1',[p.id])}
 async makeGroup(p:Profile){
  await this.ready;const code=randomBytes(24).toString('base64url'),hash=tokenHash(code);
  await this.withCommerce(p,true,c=>{c.groupShares.set(p.id,{hash,expires:Date.now()+3600000})});
  // An orphan index entry never grants access; the transactional owner snapshot validates the hash and expiration.
  await this.pool.query('DELETE FROM twiggy_group_links WHERE user_id=$1',[p.id]);await this.pool.query('INSERT INTO twiggy_group_links VALUES ($1,$2)',[hash,p.id]);return code;
 }
 async revokeGroup(p:Profile){await this.withCommerce(p,true,c=>{c.groupShares.delete(p.id)});await this.pool.query('DELETE FROM twiggy_group_links WHERE user_id=$1',[p.id])}
 async groupAction<T>(code:string,mutates:boolean,fn:(c:Commerce,p:Profile)=>T):Promise<T>{
  await this.ready;const hash=tokenHash(code),row=(await this.pool.query('SELECT u.profile FROM twiggy_group_links g JOIN twiggy_users u ON g.user_id=u.id WHERE g.hash=$1',[hash])).rows[0];
  if(!row)throw new PolicyError('GROUP_NOT_FOUND','Group link is invalid or expired.');
  const p=row.profile as Profile;
  return this.withCommerce(p,mutates,c=>{const group=c.groupShares.get(p.id);if(group?.hash!==hash||group.expires<=Date.now())throw new PolicyError('GROUP_NOT_FOUND','Group link is invalid or expired.');return fn(c,p)});
 }
}
export function createStore(catalog:Commerce){return process.env.DATABASE_URL?new PostgresStore(process.env.DATABASE_URL,catalog):new SqliteStore(process.env.DB_PATH??'data/twiggy.db',catalog)}
