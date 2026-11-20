// Run inside the deployed Mission Control container with its exact SHA and stage|activate|revoke-tests.
// Credentials remain in the private volume. Only IDs, modes and aggregate counts are emitted.
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {chmodSync,closeSync,existsSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
const expected=process.argv[2],operation=process.argv[3];
const DIR='/app/data/form-reception-private',LEDGER=DIR+'/credentials.json',STATE=DIR+'/activation.json',LOCK=DIR+'/activation.lock';
const TARGETS=[
 {sourceId:'site-form-clinique-v1',siteId:'cmvhona6x000f20n4dvwtrj2a',domain:'cliniquepro-web.allianceconsultants.net',sourceKey:'site-vitrine-cliniquepro',workflowId:'mcFormCliniqueV1',label:'CliniquePro'},
 {sourceId:'site-form-immotopia-v1',siteId:'cmvhona74000h20n44gfs2631',domain:'immotopia.cloud',sourceKey:'site-vitrine',workflowId:'mcFormImmotopiaV1',label:'ImmoTopia'},
];
const hash=value=>createHash('sha256').update(value).digest('hex');
const report=value=>process.stdout.write(JSON.stringify(value)+'\n');
function privateJson(path){
 if(lstatSync(path).isSymbolicLink()||!lstatSync(path).isFile())throw Error('PRIVATE_FILE_INVALID');
 chmodSync(path,0o600);return JSON.parse(readFileSync(path,'utf8'));
}
function save(path,value){
 if(existsSync(path)&&(!lstatSync(path).isFile()||lstatSync(path).isSymbolicLink()))throw Error('PRIVATE_FILE_INVALID');
 const temporary=path+'.'+randomUUID()+'.tmp',fd=openSync(temporary,'wx',0o600);
 try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd);}finally{closeSync(fd);}
 renameSync(temporary,path);chmodSync(path,0o600);
 const directory=openSync(DIR,'r');try{fsyncSync(directory);}finally{closeSync(directory);}
}
function lock(){
 if(existsSync(LOCK)){
  const previous=privateJson(LOCK);let alive=false;
  try{if(Number.isSafeInteger(previous.pid)&&previous.pid>0){process.kill(previous.pid,0);alive=true;}}catch{}
  if(alive)throw Error('ACTIVATION_LOCK_HELD');
  renameSync(LOCK,LOCK+'.stale-'+randomUUID());
 }
 const nonce=randomUUID(),fd=openSync(LOCK,'wx',0o600);
 try{writeFileSync(fd,JSON.stringify({pid:process.pid,nonce,at:new Date().toISOString()}));fsyncSync(fd);}finally{closeSync(fd);}
 return ()=>{if(existsSync(LOCK)&&privateJson(LOCK).nonce===nonce)unlinkSync(LOCK);};
}
async function main(){
 let prisma,release=()=>{};
 const previous={log:console.log,info:console.info,warn:console.warn,error:console.error};
 for(const name of Object.keys(previous))console[name]=()=>{};
 try{
  ({prisma}=await import('/app/src/lib/db.ts'));
  if(!prisma.siteFormSource||!prisma.siteFormRequest)throw Error('RECEPTION_MIGRATION_REQUIRED');
  mkdirSync(DIR,{recursive:true,mode:0o700});
  if(lstatSync(DIR).isSymbolicLink())throw Error('PRIVATE_DIRECTORY_INVALID');
  chmodSync(DIR,0o700);release=lock();
  const ledger=privateJson(LEDGER);
  if(ledger.version!==1||ledger.sources?.length!==2)throw Error('LEDGER_SCOPE_INVALID');
  const sources=TARGETS.map(target=>{
   const entry=ledger.sources.find(s=>s.sourceId===target.sourceId);
   if(!entry||['siteId','domain','sourceKey','workflowId'].some(key=>entry[key]!==target[key]))throw Error('LEDGER_SOURCE_CONFLICT');
   for(const mode of ['production','test'])if(!/^[A-Za-z0-9_-]{43}$/.test(entry[mode]?.mcToken??''))throw Error('LEDGER_KEY_INVALID');
   if(entry.production.mcToken===entry.test.mcToken)throw Error('LEDGER_MODES_NOT_DISTINCT');
   return {...target,productionHash:hash(entry.production.mcToken),testHash:hash(entry.test.mcToken)};
  });
  const now=new Date(),expires=new Date(ledger.testExpiresAt);
  if(operation==='stage'&&(!Number.isFinite(expires.getTime())||expires<=now||expires.getTime()>now.getTime()+4*3600000))throw Error('RECIPE_WINDOW_EXPIRED_OR_INVALID');
  let state=existsSync(STATE)?privateJson(STATE):{version:1,createdAt:now.toISOString(),sources:sources.map(s=>({sourceId:s.sourceId,stagedHash:hash(randomBytes(32)),state:'PREPARED'}))};
  if(state.version!==1||state.sources?.length!==2||sources.some(s=>!state.sources.some(t=>t.sourceId===s.sourceId&&/^[a-f0-9]{64}$/.test(t.stagedHash??''))))throw Error('ACTIVATION_STATE_INVALID');
  // Write preallocated staging identities before the DB transaction, so an interrupted run can resume.
  if(!existsSync(STATE))save(STATE,state);
  const result=await prisma.$transaction(async tx=>{
   const rows=[];
   for(const source of sources){
    const site=await tx.site.findUnique({where:{id:source.siteId},select:{domain:true,archivedAt:true}});
    if(!site||site.archivedAt||site.domain!==source.domain)throw Error('SITE_SCOPE_CHANGED');
    const staged=state.sources.find(s=>s.sourceId===source.sourceId);
    let current=await tx.siteFormSource.findUnique({where:{id:source.sourceId}});
    if(current&&(['siteId','domain','sourceKey','workflowId'].some(key=>current[key]!==source[key])||current.testTokenHash!==source.testHash||![staged.stagedHash,source.productionHash].includes(current.tokenHash)))throw Error('EXISTING_SOURCE_CONFLICT');
    if(current&&!current.enabled)throw Error('EXPLICIT_SOURCE_PAUSE_PRESERVED');
    if(operation==='stage'){
     if(!current)current=await tx.siteFormSource.create({data:{id:source.sourceId,siteId:source.siteId,label:source.label,domain:source.domain,sourceKey:source.sourceKey,workflowId:source.workflowId,tokenHash:staged.stagedHash,testTokenHash:source.testHash,testEnabledUntil:expires,enabled:true}});
    }else{
     if(!current)throw Error('SOURCE_MUST_BE_STAGED');
     if(operation==='activate'){
      const recipe=await tx.siteFormRequest.count({where:{sourceId:source.sourceId,isTest:true,workflowId:source.workflowId,receivedAt:{gte:new Date(ledger.createdAt)}}});
      if(recipe<1)throw Error('DURABLE_RECIPE_REQUIRED_FOR_EACH_SITE');
      current=await tx.siteFormSource.update({where:{id:current.id},data:{tokenHash:source.productionHash}});
     }else current=await tx.siteFormSource.update({where:{id:current.id},data:{testEnabledUntil:new Date(now.getTime()-1000)}});
    }
    rows.push({sourceId:source.sourceId,workflowId:source.workflowId,enabled:current.enabled,productionCredentialActive:current.tokenHash===source.productionHash,testEnabledUntil:current.testEnabledUntil});
   }
   return rows;
  });
  state={...state,operation,updatedAt:new Date().toISOString(),sources:state.sources.map(s=>({...s,state:result.find(r=>r.sourceId===s.sourceId)?.productionCredentialActive?'ACTIVE':'TEST_READY'}))};
  save(STATE,state);
  report({state:'SOURCE_CONFIGURATION_CONFIRMED',operation,runtimeSha:expected,sources:result,credentialsPrinted:false});
 }finally{try{await prisma?.$disconnect();}finally{for(const[name,method]of Object.entries(previous))console[name]=method;release();}}
}
if(!/^[a-f0-9]{40}$/.test(expected??'')||process.env.GIT_COMMIT_SHA!==expected||!['stage','activate','revoke-tests'].includes(operation)){
 report({state:'SHA_OR_OPERATION_INVALID_NO_CHANGE'});process.exitCode=1;
}else{try{await main();}catch(error){
 const reasons=new Set(['RECEPTION_MIGRATION_REQUIRED','PRIVATE_DIRECTORY_INVALID','ACTIVATION_LOCK_HELD','LEDGER_SCOPE_INVALID','LEDGER_SOURCE_CONFLICT','LEDGER_KEY_INVALID','LEDGER_MODES_NOT_DISTINCT','RECIPE_WINDOW_EXPIRED_OR_INVALID','ACTIVATION_STATE_INVALID','SITE_SCOPE_CHANGED','EXISTING_SOURCE_CONFLICT','EXPLICIT_SOURCE_PAUSE_PRESERVED','SOURCE_MUST_BE_STAGED','DURABLE_RECIPE_REQUIRED_FOR_EACH_SITE','PRIVATE_FILE_INVALID']);
 report({state:'SOURCE_CONFIGURATION_FAILED_PRIVATE_STATE_RETAINED',reason:error instanceof Error&&reasons.has(error.message)?error.message:'UNAVAILABLE'});process.exitCode=1;
}}
