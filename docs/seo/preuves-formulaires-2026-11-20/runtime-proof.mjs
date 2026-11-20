// Read-only production proof. Run inside Mission Control with: <exact SHA> [staged|active|closed].
// Never emits tokens, token hashes, contact fields, source config, or event payloads.
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync} from 'node:fs';

const expected = process.argv[2], phase = process.argv[3] ?? 'closed';
const LEDGER = '/app/data/form-reception-private/credentials.json';
const TARGETS = [
  {sourceId:'site-form-clinique-v1',siteId:'cmvhona6x000f20n4dvwtrj2a',domain:'cliniquepro-web.allianceconsultants.net',sourceKey:'site-vitrine-cliniquepro',workflowId:'mcFormCliniqueV1'},
  {sourceId:'site-form-immotopia-v1',siteId:'cmvhona74000h20n44gfs2631',domain:'immotopia.cloud',sourceKey:'site-vitrine',workflowId:'mcFormImmotopiaV1'},
];
const RECIPE_EMAILS = ['clinique-recette-20261120@example.invalid','immotopia-recette-20261120@example.invalid'];
const hash = value => createHash('sha256').update(value).digest('hex');
const output = value => process.stdout.write(JSON.stringify(value)+'\n');
const previousConsole = {};
for (const key of ['log','info','warn','error','debug']) { previousConsole[key]=console[key]; console[key]=()=>{}; }
let prisma;
try {
  if (!/^[a-f0-9]{40}$/.test(expected??'') || expected!==process.env.GIT_COMMIT_SHA || !['staged','active','closed'].includes(phase)) throw Error('SHA_OR_PHASE_INVALID');
  const metadata=lstatSync(LEDGER);
  if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o077)!==0) throw Error('PRIVATE_LEDGER_INVALID');
  const ledger=JSON.parse(readFileSync(LEDGER,'utf8'));
  const since=new Date(ledger.createdAt), now=new Date();
  if (ledger.version!==1 || !Array.isArray(ledger.sources) || ledger.sources.length!==2 || !Number.isFinite(since.getTime()) || since>now) throw Error('LEDGER_SCOPE_INVALID');
  const expectedEntries=TARGETS.map(target=>{
    const entry=ledger.sources.find(row=>row.sourceId===target.sourceId);
    if (!entry || ['siteId','domain','sourceKey','workflowId'].some(key=>entry[key]!==target[key]) || !['production','test'].every(mode=>/^[A-Za-z0-9_-]{43}$/.test(entry[mode]?.mcToken??'')) || entry.production.mcToken===entry.test.mcToken) throw Error('LEDGER_SCOPE_INVALID');
    return {...target,productionHash:hash(entry.production.mcToken),testHash:hash(entry.test.mcToken)};
  });
  ({prisma}=await import('/app/src/lib/db.ts'));
  const proof=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT 1`;
    const migrations=await tx.$queryRaw`SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations WHERE migration_name = '20261120210000_site_form_reception'`;
    const migration=migrations.length===1 && migrations[0].finished_at!==null && migrations[0].rolled_back_at===null;
    const heartbeat=await tx.systemHeartbeat.findFirst({where:{source:'worker'},orderBy:{receivedAt:'desc'},select:{receivedAt:true,status:true}});
    const heartbeatAgeMs=heartbeat ? now.getTime()-heartbeat.receivedAt.getTime() : null;
    const workerOnline=heartbeat?.status==='ONLINE' && heartbeatAgeMs!==null && heartbeatAgeMs>=0 && heartbeatAgeMs<300000;
    const recipeContacts=await tx.contact.count({where:{email:{in:RECIPE_EMAILS}}});
    const recipeContactsCreatedSince=await tx.contact.count({where:{email:{in:RECIPE_EMAILS},createdAt:{gte:since}}});
    const sites=[];
    for (const expectedSource of expectedEntries) {
      const source=await tx.siteFormSource.findUnique({where:{id:expectedSource.sourceId},select:{id:true,siteId:true,domain:true,sourceKey:true,workflowId:true,enabled:true,tokenHash:true,testTokenHash:true,testEnabledUntil:true,site:{select:{domain:true,archivedAt:true}}}});
      if (!source) throw Error('SOURCE_MISSING');
      const scopeMatches=['siteId','domain','sourceKey','workflowId'].every(key=>source[key]===expectedSource[key]) && source.site.domain===expectedSource.domain && source.site.archivedAt===null;
      const productionCredentialActive=source.tokenHash===expectedSource.productionHash;
      const testCredentialMatches=source.testTokenHash===expectedSource.testHash;
      const testExpired=!!source.testEnabledUntil && source.testEnabledUntil<=now;
      const testWithinWindow=!!source.testEnabledUntil && source.testEnabledUntil>now && source.testEnabledUntil.getTime()<=now.getTime()+4*3600000;
      const testWhere={sourceId:source.id,isTest:true,receivedAt:{gte:since}};
      const recipeCount=await tx.siteFormRequest.count({where:testWhere});
      const receipts=await tx.siteFormRequest.findMany({where:testWhere,orderBy:{receivedAt:'asc'},take:100,select:{id:true,submissionId:true,workflowId:true,workflowExecutionId:true,receivedAt:true,isTest:true,status:true}});
      const invalidProvenance=receipts.some(row=>row.workflowId!==expectedSource.workflowId || !/^[A-Za-z0-9_-]{1,100}$/.test(row.workflowExecutionId));
      const realRequests=await tx.siteFormRequest.count({where:{sourceId:source.id,isTest:false}});
      const realRequestsSince=await tx.siteFormRequest.count({where:{sourceId:source.id,isTest:false,receivedAt:{gte:since}}});
      // Count only the two explicit, reserved recipe addresses; no actual lead values are selected.
      // SQL JSON extraction is SELECT-only, bound, and avoids loading real prospect payloads.
      const leakedRecipeRows=await tx.$queryRaw`SELECT COUNT(*) AS count FROM SiteFormRequest WHERE sourceId=${source.id} AND isTest=0 AND json_extract(lead,'$.email') IN (${RECIPE_EMAILS[0]},${RECIPE_EMAILS[1]})`;
      const recipeRowsInRealInbox=Number(leakedRecipeRows[0]?.count??0);
      const businessSources=await tx.seoBusinessSource.findMany({where:{siteId:expectedSource.siteId,metric:'FORM_SUBMISSIONS'},select:{id:true,kind:true,metric:true,eventName:true,enabled:true}});
      const seo=[];
      for (const business of businessSources) {
        const receiptsTotal=await tx.seoBusinessReceipt.count({where:{sourceId:business.id}});
        const receiptsSince=await tx.seoBusinessReceipt.count({where:{sourceId:business.id,receivedAt:{gte:since}}});
        // The site hashes receiptId; MC then hashes sourceId + NUL + that eventId.
        // Verify recipes never entered the real receipt ledger, without emitting either hash.
        const recipeEventHashes=receipts.map(row=>hash(business.id+'\0'+hash(row.id)));
        const recipeReceiptMatches=recipeEventHashes.length ? await tx.seoBusinessReceipt.count({where:{sourceId:business.id,eventHash:{in:recipeEventHashes}}}) : 0;
        const observations=await tx.seoBusinessObservation.groupBy({by:['isTest'],where:{sourceId:business.id},_count:{_all:true},_sum:{count:true}});
        const observationsSince=await tx.seoBusinessObservation.groupBy({by:['isTest'],where:{sourceId:business.id,observedAt:{gte:since}},_count:{_all:true},_sum:{count:true}});
        seo.push({...business,receiptsTotal,receiptsSince,recipeReceiptMatches,observations:observations.map(row=>({isTest:row.isTest,rows:row._count._all,eventCount:row._sum.count??0})),observationsSince:observationsSince.map(row=>({isTest:row.isTest,rows:row._count._all,eventCount:row._sum.count??0}))});
      }
      const modeValid=phase==='staged' ? !productionCredentialActive && testWithinWindow : phase==='active' ? productionCredentialActive && testWithinWindow : productionCredentialActive && testExpired;
      sites.push({sourceId:source.id,siteId:source.siteId,workflowId:source.workflowId,enabled:source.enabled,scopeMatches,productionCredentialActive,testCredentialMatches,testExpired,testWithinWindow,modeValid,recipeCount,receiptsTruncated:recipeCount>receipts.length,receipts:receipts.map(({id,...row})=>({receiptId:id,...row})),provenanceValid:!invalidProvenance,realRequests,realRequestsSince,recipeRowsInRealInbox,seo});
    }
    const constraints={migrationApplied:migration,workerOnline,recipeContactsZero:recipeContacts===0,recipeContactsCreatedSinceZero:recipeContactsCreatedSince===0,eachSourceScopedEnabled:sites.every(site=>site.scopeMatches&&site.enabled),credentialsAndModeValid:sites.every(site=>site.testCredentialMatches&&site.modeValid),eachSiteHasDurableRecipe:sites.every(site=>site.recipeCount>=1&&site.provenanceValid&&!site.receiptsTruncated),recipeRowsInRealInboxZero:sites.every(site=>site.recipeRowsInRealInbox===0),recipeSeoReceiptMatchesZero:sites.every(site=>site.seo.every(business=>business.recipeReceiptMatches===0)),seoTestObservationRowsSinceZero:sites.every(site=>site.seo.every(business=>business.observationsSince.every(row=>!row.isTest||row.rows===0)))};
    return {state:Object.values(constraints).every(Boolean)?'RECEPTION_RUNTIME_PROOF_PASSED':'RECEPTION_RUNTIME_PROOF_INCOMPLETE',runtimeSha:expected,phase,checkedAt:now.toISOString(),windowStart:since.toISOString(),database:'CONNECTED',worker:{status:heartbeat?.status??'ABSENT',lastHeartbeatAt:heartbeat?.receivedAt??null,ageMs:heartbeatAgeMs},migration:{name:'20261120210000_site_form_reception',applied:migration},recipeContacts,recipeContactsCreatedSince,constraints,sites,secretsPrinted:false,payloadsPrinted:false,readOnly:true};
  }, {timeout:15000});
  output(proof);
  if (proof.state!=='RECEPTION_RUNTIME_PROOF_PASSED') process.exitCode=2;
} catch (error) {
  const allowed=new Set(['SHA_OR_PHASE_INVALID','PRIVATE_LEDGER_INVALID','LEDGER_SCOPE_INVALID','SOURCE_MISSING']);
  output({state:'RECEPTION_RUNTIME_PROOF_FAILED',reason:allowed.has(error?.message)?error.message:'UNAVAILABLE',secretsPrinted:false,payloadsPrinted:false,readOnly:true});
  process.exitCode=1;
} finally {
  try { await prisma?.$disconnect(); } finally { for (const [name,method] of Object.entries(previousConsole)) console[name]=method; }
}
