import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
const url='https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip';
const target='data/official/twiggy_genie_v1';
const hash='c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f';
try{
 const r=await readFile(target+'/restaurants.json','utf8'),d=await readFile(target+'/dishes.json','utf8');
 if(JSON.parse(r).length===120&&JSON.parse(d).length===3000){console.log('Official catalogue present');process.exit(0)}
}catch{}
const response=await fetch(url,{signal:AbortSignal.timeout(30000)});
if(!response.ok)throw Error('Organizer dataset download failed: '+response.status);
const archive=new Uint8Array(await response.arrayBuffer());
if(createHash('sha256').update(archive).digest('hex')!==hash)throw Error('Organizer archive checksum changed. Review before using.');
const files=unzipSync(archive);await mkdir(target,{recursive:true});
for(const name of ['restaurants.json','dishes.json','intents.json','README.md']){
 const entry=files['twiggy_genie_v1/'+name];if(!entry)throw Error('Missing '+name);await writeFile(target+'/'+name,entry)
}
console.log('Organizer dataset ready');
