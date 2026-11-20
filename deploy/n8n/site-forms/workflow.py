"""Secret-free workflow factory. Runtime paths and credential values belong only to the private ledger."""
import json
import uuid
from pathlib import Path

SOURCES=[
 {'sourceId':'site-form-clinique-v1','siteId':'cmvhona6x000f20n4dvwtrj2a','domain':'cliniquepro-web.allianceconsultants.net','sourceKey':'site-vitrine-cliniquepro','workflowId':'mcFormCliniqueV1','slug':'clinique','credentialPrefix':'mcFormClinique'},
 {'sourceId':'site-form-immotopia-v1','siteId':'cmvhona74000h20n44gfs2631','domain':'immotopia.cloud','sourceKey':'site-vitrine','workflowId':'mcFormImmotopiaV1','slug':'immotopia','credentialPrefix':'mcFormImmotopia'},
]

def stable_id(workflow, name):
 return str(uuid.uuid5(uuid.NAMESPACE_URL,workflow+':'+name))

def expression(code):
 return '={{ '+code+' }}'

def condition(workflow,name,code):
 return {'conditions':{'options':{'caseSensitive':True,'leftValue':'','typeValidation':'strict','version':2},'conditions':[{'id':stable_id(workflow,name+':condition'),'leftValue':expression(code),'rightValue':True,'operator':{'type':'boolean','operation':'true','singleValue':True}}],'combinator':'and'},'options':{}}

def envelope_check(source):
 fields=['structure','volume','role','name','company','email','phone']
 if source['slug']=='clinique': fields.insert(2,'need')
 return """(() => { const b=$json.body; const keys=['version','submissionId','submittedAt','source','locale','lead']; const fields=FIELDS;
return !!b && typeof b==='object' && !Array.isArray(b) && Object.keys(b).length===keys.length && Object.keys(b).every(k=>keys.includes(k))
&& b.version===1 && b.source===SOURCE && ['fr','en'].includes(b.locale)
&& typeof b.submissionId==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.submissionId)
&& typeof b.submittedAt==='string' && b.submittedAt.length<=40 && /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?(?:Z|[+-]\\d{2}:\\d{2})$/.test(b.submittedAt) && Number.isFinite(Date.parse(b.submittedAt))
&& !!b.lead && typeof b.lead==='object' && !Array.isArray(b.lead) && Object.keys(b.lead).length===fields.length && Object.keys(b.lead).every(k=>fields.includes(k))
&& fields.every(k=>typeof b.lead[k]==='string' && b.lead[k].trim().length>0 && b.lead[k].length<=200)
&& /^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(b.lead.email); })()""".replace('FIELDS',json.dumps(fields)).replace('SOURCE',json.dumps(source['sourceKey']))

def ack_check(source,mode):
 trigger='Webhook_'+('PROD' if mode=='production' else 'RECETTE')
 return """(() => { const r=$json; const b=r.body; const request=$('TRIGGER').first().json.body; const keys=['version','accepted','sourceId','submissionId','receiptId','receivedAt','duplicate','isTest'];
return [200,201].includes(r.statusCode) && !!b && typeof b==='object' && !Array.isArray(b) && Object.keys(b).length===keys.length && Object.keys(b).every(k=>keys.includes(k))
&& b.version===1 && b.accepted===true && b.sourceId===SOURCE && b.submissionId===request.submissionId.toLowerCase() && b.isTest===TEST
&& typeof b.receiptId==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(b.receiptId)
&& typeof b.receivedAt==='string' && b.receivedAt.length<=40 && Number.isFinite(Date.parse(b.receivedAt)) && typeof b.duplicate==='boolean'; })()""".replace('TRIGGER',trigger).replace('SOURCE',json.dumps(source['sourceId'])).replace('TEST','true' if mode=='test' else 'false')

def build_workflow(source):
 workflow=source['workflowId']; nodes=[]; connections={}
 def add(name,kind,version,parameters,x,y,**extra):
  value={'id':stable_id(workflow,name),'name':name,'type':'n8n-nodes-base.'+kind,'typeVersion':version,'position':[x,y],'parameters':parameters};value.update(extra);nodes.append(value);return name
 def edge(name,outputs):
  connections[name]={'main':[[{'node':target,'type':'main','index':0} for target in targets] for targets in outputs]}
 for index,mode in enumerate(['production','test']):
  config=source[mode]; label='PROD' if mode=='production' else 'RECETTE'; y=index*520
  creds=lambda side:{'httpHeaderAuth':{'id':config['credentialIds'][side],'name':'MC Forms '+source['slug']+' '+label+' '+side}}
  trigger=add('Webhook_'+label,'webhook',2.1,{'httpMethod':'POST','path':config['webhookPath'],'authentication':'headerAuth','responseMode':'responseNode','options':{}},0,y,credentials=creds('inbound'),webhookId=stable_id(workflow,'webhook:'+mode))
  validate=add('Valider_'+label,'if',2.3,condition(workflow,'Valider_'+label,envelope_check(source)),220,y)
  store=add('Recevoir_MC_'+label,'httpRequest',4.4,{'method':'POST','url':'https://dashboard.allianceconsultants.net/api/ingest/site-forms/'+source['sourceId'],'authentication':'genericCredentialType','genericAuthType':'httpHeaderAuth','sendHeaders':True,'headerParameters':{'parameters':[{'name':'x-mc-n8n-workflow','value':expression('$workflow.id')},{'name':'x-mc-n8n-execution','value':expression('$execution.id')}]},'sendBody':True,'specifyBody':'json','jsonBody':expression('$json.body'),'options':{'response':{'response':{'fullResponse':True,'neverError':False,'responseFormat':'json'}},'timeout':4000,'redirect':{'redirect':{'followRedirects':False}}}},450,y,credentials=creds('outbound'),retryOnFail=True,maxTries=3,waitBetweenTries=1000,onError='continueRegularOutput')
  ack=add('Verifier_recu_'+label,'if',2.3,condition(workflow,'Verifier_recu_'+label,ack_check(source,mode)),700,y)
  reply=add('Recu_durable_'+label,'respondToWebhook',1.5,{'respondWith':'json','responseBody':expression('{version:$json.body.version,accepted:true,sourceId:$json.body.sourceId,submissionId:$json.body.submissionId,receiptId:$json.body.receiptId,receivedAt:$json.body.receivedAt,duplicate:$json.body.duplicate,isTest:$json.body.isTest}'),'options':{'responseCode':200,'responseHeaders':{'entries':[{'name':'Cache-Control','value':'no-store'}]}}},940,y)
  bad=add('Refus_payload_'+label,'respondToWebhook',1.5,{'respondWith':'json','responseBody':json.dumps({'version':1,'accepted':False,'error':'FORM_PAYLOAD_INVALID'}),'options':{'responseCode':400}},450,y+180)
  unavailable=add('Refus_reception_'+label,'respondToWebhook',1.5,{'respondWith':'json','responseBody':json.dumps({'version':1,'accepted':False,'error':'DURABLE_RECEIPT_UNAVAILABLE'}),'options':{'responseCode':502}},940,y+180)
  edge(trigger,[[validate]]);edge(validate,[[store],[bad]]);edge(store,[[ack]]);edge(ack,[[reply],[unavailable]])
 return {'id':workflow,'name':'Réception '+('CliniquePro' if source['slug']=='clinique' else 'ImmoTopia')+' — Mission Control','active':False,'nodes':nodes,'connections':connections,'settings':{'executionOrder':'v1','executionTimeout':40,'saveDataErrorExecution':'none','saveDataSuccessExecution':'none','saveManualExecutions':False,'saveExecutionProgress':False,'callerPolicy':'workflowsFromSameOwner','timezone':'Africa/Abidjan'},'staticData':None,'pinData':{},'tags':[],'versionId':stable_id(workflow,'version:2')}

def template(source):
 source=dict(source)
 for mode in ['production','test']:
  prefix=source['credentialPrefix']+('Prod' if mode=='production' else 'Test')
  source[mode]={'webhookPath':'__PRIVATE_'+source['slug'].upper()+'_'+mode.upper()+'_WEBHOOK_PATH__','credentialIds':{'inbound':prefix+'In','outbound':prefix+'Out'}}
 return build_workflow(source)

if __name__=='__main__':
 for source in SOURCES:
  (Path(__file__).parent/(source['slug']+'.workflow.template.json')).write_text(json.dumps(template(source),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
 print('Two secret-free workflow templates generated; no production mutation.')
