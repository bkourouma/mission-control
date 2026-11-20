// Run inside the Mission Control container via stdin. Secrets never leave its private volume.
import {randomBytes,randomUUID} from 'node:crypto';
import {chmodSync,closeSync,existsSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';

export const SOURCES=[
  {sourceId:'site-form-clinique-v1',siteId:'cmvhona6x000f20n4dvwtrj2a',domain:'cliniquepro-web.allianceconsultants.net',sourceKey:'site-vitrine-cliniquepro',workflowId:'mcFormCliniqueV1',slug:'clinique',credentialPrefix:'mcFormClinique'},
  {sourceId:'site-form-immotopia-v1',siteId:'cmvhona74000h20n44gfs2631',domain:'immotopia.cloud',sourceKey:'site-vitrine',workflowId:'mcFormImmotopiaV1',slug:'immotopia',credentialPrefix:'mcFormImmotopia'},
];
const DIRECTORY='/app/data/form-reception-private';
const FILE=DIRECTORY+'/credentials.json';
const LOCK=DIRECTORY+'/provision.lock';
const token=()=>randomBytes(32).toString('base64url');
const validToken=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
function save(value){
 const temporary=FILE+'.'+randomUUID()+'.tmp';const fd=openSync(temporary,'wx',0o600);
 try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd);}finally{closeSync(fd);}
 renameSync(temporary,FILE);chmodSync(FILE,0o600);
 const directory=openSync(DIRECTORY,'r');try{fsyncSync(directory);}finally{closeSync(directory);}
}
function acquire(){
 if(existsSync(LOCK)){
  if(lstatSync(LOCK).isSymbolicLink()||!lstatSync(LOCK).isFile())throw new Error('LEDGER_LOCK_INVALID');
  const previous=JSON.parse(readFileSync(LOCK,'utf8'));let alive=false;
  try{if(Number.isSafeInteger(previous.pid)&&previous.pid>0){process.kill(previous.pid,0);alive=true;}}catch{}
  if(alive)throw new Error('LEDGER_LOCK_HELD');
  renameSync(LOCK,LOCK+'.stale-'+randomUUID());
 }
 const nonce=randomUUID();const fd=openSync(LOCK,'wx',0o600);
 try{writeFileSync(fd,JSON.stringify({pid:process.pid,nonce,at:new Date().toISOString()}));fsyncSync(fd);}finally{closeSync(fd);}
 return ()=>{if(existsSync(LOCK)&&JSON.parse(readFileSync(LOCK,'utf8')).nonce===nonce)unlinkSync(LOCK);};
}
function checkMode(mode,source,name){
 const prefix=source.credentialPrefix+(name==='production'?'Prod':'Test');
 const url=new URL(mode?.webhookUrl??'invalid:');
 if(url.protocol!=='https:'||url.hostname!=='n8n.allianceconsultants.net'||url.port||url.username||url.password||url.search||url.hash||!new RegExp('^/webhook/mc-forms-'+source.slug+'-'+(name==='production'?'prod':'test')+'-[a-f0-9]{32}$').test(url.pathname))throw new Error('LEDGER_WEBHOOK_SCOPE_INVALID');
 if(!validToken(mode?.n8nToken)||!validToken(mode?.mcToken)||mode.n8nToken===mode.mcToken||mode.credentialIds?.inbound!==prefix+'In'||mode.credentialIds?.outbound!==prefix+'Out')throw new Error('LEDGER_MODE_INVALID');
}
function provision(){
 process.umask(0o077);mkdirSync(DIRECTORY,{recursive:true,mode:0o700});
 if(lstatSync(DIRECTORY).isSymbolicLink()||!lstatSync(DIRECTORY).isDirectory())throw new Error('LEDGER_DIRECTORY_INVALID');
 chmodSync(DIRECTORY,0o700);
 if(existsSync(FILE)&&(!lstatSync(FILE).isFile()||lstatSync(FILE).isSymbolicLink()))throw new Error('LEDGER_FILE_INVALID');
 const release=acquire();try{
 const now=new Date();
 const ledger=existsSync(FILE)?JSON.parse(readFileSync(FILE,'utf8')):{version:1,createdAt:now.toISOString(),testExpiresAt:new Date(now.getTime()+4*3600000).toISOString(),projectId:'gemo55BhUYCY5Mkg',sources:[]};
 if(ledger.version!==1||ledger.projectId!=='gemo55BhUYCY5Mkg'||!Array.isArray(ledger.sources)||!Number.isFinite(Date.parse(ledger.testExpiresAt)))throw new Error('LEDGER_FORMAT_INVALID');
 if(new Set(ledger.sources.map(s=>s.sourceId)).size!==ledger.sources.length||ledger.sources.some(s=>!SOURCES.some(expected=>expected.sourceId===s.sourceId)))throw new Error('LEDGER_SCOPE_INVALID');
 let changed=false;
 for(const expected of SOURCES){
  let source=ledger.sources.find(s=>s.sourceId===expected.sourceId);
  if(!source){
   source={...expected,recipeAuthToken:token(),recipeExpiresAt:ledger.testExpiresAt};
   for(const name of ['production','test']){
    const short=name==='production'?'prod':'test';const prefix=expected.credentialPrefix+(name==='production'?'Prod':'Test');
    source[name]={webhookUrl:'https://n8n.allianceconsultants.net/webhook/mc-forms-'+expected.slug+'-'+short+'-'+randomBytes(16).toString('hex'),n8nToken:token(),mcToken:token(),credentialIds:{inbound:prefix+'In',outbound:prefix+'Out'},expiresAt:name==='test'?ledger.testExpiresAt:null};
   }
   ledger.sources.push(source);changed=true;
  }
  for(const key of ['sourceId','siteId','domain','sourceKey','workflowId','slug','credentialPrefix'])if(source[key]!==expected[key])throw new Error('LEDGER_SOURCE_CONFLICT');
  if(!validToken(source.recipeAuthToken)||source.recipeExpiresAt!==ledger.testExpiresAt)throw new Error('LEDGER_RECIPE_INVALID');
  checkMode(source.production,expected,'production');checkMode(source.test,expected,'test');
 }
 const secrets=ledger.sources.flatMap(s=>[s.recipeAuthToken,s.production.n8nToken,s.production.mcToken,s.test.n8nToken,s.test.mcToken]);
 if(new Set(secrets).size!==10)throw new Error('LEDGER_KEYS_NOT_INDEPENDENT');
 if(changed)save(ledger);else chmodSync(FILE,0o600);
 return {state:changed?'LEDGER_CREATED_OR_COMPLETED':'LEDGER_EXISTING_PRESERVED',privateFile:FILE,privateMode:'0600',testExpiresAt:ledger.testExpiresAt,sources:ledger.sources.map(s=>({sourceId:s.sourceId,siteId:s.siteId,workflowId:s.workflowId,credentialIds:{production:s.production.credentialIds,test:s.test.credentialIds},privateWebhookUrlsConfigured:true}))};
 }finally{release();}
}
const expected=process.argv[2];
if(!/^[a-f0-9]{40}$/.test(expected??'')||process.env.GIT_COMMIT_SHA!==expected){process.stdout.write('{"state":"SHA_MISMATCH_NO_CHANGE"}\n');process.exitCode=1;}
else{try{process.stdout.write(JSON.stringify(provision())+'\n');}catch{process.stdout.write('{"state":"LEDGER_PROVISION_FAILED_NO_SECRET_OUTPUT"}\n');process.exitCode=1;}}
