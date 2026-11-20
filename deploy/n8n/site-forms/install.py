"""Stage or publish only the two owned N8N workflows. Run on the VPS as deployer.

All credentials are read through Docker into memory and written only to private,
short-lived files in the N8N volume. CLI arguments and stdout never contain keys.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import uuid
from urllib.parse import urlparse
from workflow import SOURCES, build_workflow

PROJECT='gemo55BhUYCY5Mkg'
PRIVATE='/home/node/.n8n/form-reception-private'
LEDGER='/app/data/form-reception-private/credentials.json'

def run(args,stdin=None):
 result=subprocess.run(args,input=stdin,text=True,capture_output=True)
 if result.returncode:raise RuntimeError('COMMAND_FAILED_'+str(result.returncode))
 return result.stdout

def node(code):
 return run(['docker','exec','-i','n8n','node','--input-type=module','-'],code)

def snapshot():
 return json.loads(node("""import{DatabaseSync}from'node:sqlite';import{createHash}from'node:crypto';
const db=new DatabaseSync('/home/node/.n8n/database.sqlite',{readOnly:true});
const workflows=db.prepare('SELECT id,name,active,versionId,activeVersionId,nodes,connections,settings FROM workflow_entity ORDER BY id').all().map(w=>({...w,nodes:JSON.parse(w.nodes),connections:JSON.parse(w.connections),settings:JSON.parse(w.settings??'{}')}));
const credentials=db.prepare('SELECT id,name,type FROM credentials_entity ORDER BY id').all();
const projects=db.prepare('SELECT id,type FROM project').all();
const shares=db.prepare('SELECT workflowId,projectId,role FROM shared_workflow').all();
const credentialShares=db.prepare('SELECT credentialsId,projectId,role FROM shared_credentials').all();
console.log(JSON.stringify({workflows,credentials,projects,shares,credentialShares}));db.close();"""))

def private_file(data):
 path=PRIVATE+'/temporary/'+str(uuid.uuid4())+'.json'
 code="""const fs=require('node:fs'),path=require('node:path');process.umask(0o077);const p=process.argv[1];const root='/home/node/.n8n/form-reception-private';if(!p.startsWith(root+'/temporary/')||!/^[-a-f0-9]+\\.json$/.test(path.basename(p)))throw Error('Invalid private target');fs.mkdirSync(root,{recursive:true,mode:0o700});fs.chmodSync(root,0o700);const d=path.dirname(p);fs.mkdirSync(d,{recursive:true,mode:0o700});if(fs.lstatSync(root).isSymbolicLink()||fs.lstatSync(d).isSymbolicLink())throw Error('Symlink refused');fs.chmodSync(d,0o700);fs.writeFileSync(p,fs.readFileSync(0),{flag:'wx',mode:0o600});"""
 run(['docker','exec','-i','n8n','node','-e',code,path],json.dumps(data))
 return path

def remove_private(path):
 if not path.startswith(PRIVATE+'/temporary/') or not re.fullmatch(r'[-a-f0-9]+\.json',path.rsplit('/',1)[-1]):raise RuntimeError('TEMPORARY_PATH_INVALID')
 run(['docker','exec','n8n','node','-e',"require('node:fs').unlinkSync(process.argv[1])",path])

def cli(*args):
 return run(['docker','exec','n8n','n8n',*args])

def stable(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True)
def fingerprint(value):return hashlib.sha256(stable(value).encode()).hexdigest()
def shape(workflow):return {key:workflow[key] for key in ['id','name','nodes','connections','settings']}

def ledger():
 value=json.loads(run(['docker','exec','mission-control','cat',LEDGER]))
 if value.get('version')!=1 or value.get('projectId')!=PROJECT or len(value.get('sources',[]))!=2:raise RuntimeError('LEDGER_SCOPE_INVALID')
 result=[];tokens=[]
 for expected in SOURCES:
  matches=[s for s in value['sources'] if s.get('sourceId')==expected['sourceId']]
  if len(matches)!=1:raise RuntimeError('LEDGER_SOURCE_INVALID')
  source=matches[0]
  if any(source.get(k)!=v for k,v in expected.items()):raise RuntimeError('LEDGER_SOURCE_SCOPE_CONFLICT')
  for mode in ['production','test']:
   data=source[mode];url=urlparse(data['webhookUrl']);short='prod' if mode=='production' else 'test'
   if url.scheme!='https' or url.netloc!='n8n.allianceconsultants.net' or url.query or url.fragment or not re.fullmatch('/webhook/mc-forms-'+source['slug']+'-'+short+'-[a-f0-9]{32}',url.path):raise RuntimeError('LEDGER_WEBHOOK_INVALID')
   data['webhookPath']=url.path.removeprefix('/webhook/')
   prefix=source['credentialPrefix']+('Prod' if mode=='production' else 'Test')
   if data['credentialIds']!={'inbound':prefix+'In','outbound':prefix+'Out'}:raise RuntimeError('LEDGER_CREDENTIAL_SCOPE_INVALID')
   for name in ['n8nToken','mcToken']:
    if not re.fullmatch(r'[A-Za-z0-9_-]{43}',data[name]):raise RuntimeError('LEDGER_KEY_INVALID')
    tokens.append(data[name])
  result.append(source)
 if len(set(tokens))!=8:raise RuntimeError('LEDGER_KEYS_NOT_INDEPENDENT')
 return result

def credential_list(sources):
 rows=[]
 for source in sources:
  for mode in ['production','test']:
   label='PROD' if mode=='production' else 'RECETTE'
   for side,secret in [('inbound','n8nToken'),('outbound','mcToken')]:
    rows.append({'id':source[mode]['credentialIds'][side],'name':'MC Forms '+source['slug']+' '+label+' '+side,'type':'httpHeaderAuth','data':{'name':'Authorization','value':'Bearer '+source[mode][secret]}})
 return rows

def verify_credential(expected):
 path=private_file([])
 try:
  cli('export:credentials','--id',expected['id'],'--decrypted','--output',path)
  actual=json.loads(run(['docker','exec','n8n','cat',path]))
  if len(actual)!=1 or any(actual[0].get(k)!=expected[k] for k in ['id','name','type','data']):raise RuntimeError('EXISTING_CREDENTIAL_CONFLICT')
 finally:remove_private(path)

def stage(update_unpublished=False):
 sources=ledger();expected_workflows=[build_workflow(s) for s in sources];expected_ids={w['id'] for w in expected_workflows}
 before=snapshot()
 if not any(p['id']==PROJECT and p['type']=='personal' for p in before['projects']):raise RuntimeError('N8N_PROJECT_MISMATCH')
 preserved={w['id']:fingerprint(w) for w in before['workflows'] if w['id'] not in expected_ids}
 credentials=credential_list(sources);known={c['id']:c for c in before['credentials']};missing=[]
 for credential in credentials:
  if credential['id'] in known:
   if any(known[credential['id']][k]!=credential[k] for k in ['name','type']):raise RuntimeError('CREDENTIAL_ID_COLLISION')
   verify_credential(credential)
  else:missing.append(credential)
 if missing:
  path=private_file(missing)
  try:cli('import:credentials','--input',path,'--projectId',PROJECT)
  finally:remove_private(path)
  for credential in missing:verify_credential(credential)
 known_workflows={w['id']:w for w in before['workflows']};to_import=[]
 for expected in expected_workflows:
  existing=known_workflows.get(expected['id'])
  if existing and stable(shape(existing))==stable(shape(expected)):
   if not any(s['workflowId']==expected['id'] and s['projectId']==PROJECT and s['role']=='workflow:owner' for s in before['shares']):raise RuntimeError('WORKFLOW_PROJECT_CONFLICT')
   continue
  if existing and (not update_unpublished or existing['active'] or existing['activeVersionId'] or existing['name']!=expected['name']):raise RuntimeError('WORKFLOW_ID_OR_CONTENT_CONFLICT')
  to_import.append(expected)
 if to_import:
  path=private_file(to_import)
  try:cli('import:workflow','--input',path,'--projectId',PROJECT)
  finally:remove_private(path)
 after=snapshot();after_by_id={w['id']:w for w in after['workflows']}
 if any(fingerprint(after_by_id.get(identifier))!=value for identifier,value in preserved.items()):raise RuntimeError('UNRELATED_WORKFLOW_CHANGED_NO_AUTOMATIC_RESTORE')
 for credential in credentials:
  if not any(share['credentialsId']==credential['id'] and share['projectId']==PROJECT and share['role']=='credential:owner' for share in after['credentialShares']):raise RuntimeError('CREDENTIAL_PROJECT_MISMATCH')
 for expected in expected_workflows:
  actual=after_by_id.get(expected['id'])
  if actual is None or stable(shape(actual))!=stable(shape(expected)):raise RuntimeError('WORKFLOW_IMPORT_MISMATCH')
  if not any(s['workflowId']==expected['id'] and s['projectId']==PROJECT and s['role']=='workflow:owner' for s in after['shares']):raise RuntimeError('WORKFLOW_PROJECT_MISMATCH')
 return {'state':'WORKFLOWS_STAGED','workflowsImported':len(to_import),'credentialsImported':len(missing),'credentialsVerifiedAgainstPrivateLedger':8,'credentialProjectBindingsVerified':8,'unrelatedWorkflowsPreserved':len(preserved),'workflows':[{'id':w['id'],'active':bool(w['active']),'activeVersionId':w['activeVersionId'],'shapeSha256':fingerprint(shape(w)),'nodes':len(w['nodes'])} for w in after['workflows'] if w['id'] in expected_ids]}

def publish():
 sources=ledger();state=snapshot();known={w['id']:w for w in state['workflows']};ids={s['workflowId'] for s in sources}
 preserved={w['id']:fingerprint(w) for w in state['workflows'] if w['id'] not in ids}
 for source in sources:
  expected=build_workflow(source);actual=known.get(source['workflowId'])
  if not actual or stable(shape(expected))!=stable(shape(actual)):raise RuntimeError('PUBLISH_CONTENT_NOT_STAGED')
  if not actual['active'] or actual['activeVersionId']!=actual['versionId']:cli('publish:workflow','--id',source['workflowId'])
 after=snapshot();by_id={w['id']:w for w in after['workflows']}
 if any(fingerprint(by_id.get(identifier))!=value for identifier,value in preserved.items()):raise RuntimeError('UNRELATED_WORKFLOW_CHANGED_NO_AUTOMATIC_RESTORE')
 return {'state':'WORKFLOWS_PUBLISHED_DATABASE','requiresWebhookRegistrationCheck':True,'unrelatedWorkflowsPreserved':len(preserved),'workflows':[{'id':w['id'],'active':bool(w['active']),'activeVersionId':w['activeVersionId']} for w in after['workflows'] if w['id'] in ids]}

def main():
 parser=argparse.ArgumentParser();group=parser.add_mutually_exclusive_group(required=True);group.add_argument('--stage',action='store_true');group.add_argument('--publish',action='store_true');parser.add_argument('--update-unpublished',action='store_true');args=parser.parse_args()
 try:result=stage(args.update_unpublished) if args.stage else publish();print(json.dumps(result))
 except Exception as error:
  # Never print a subprocess body, command containing input data or arbitrary exception detail.
  code=str(error);safe=code if re.fullmatch(r'[A-Z0-9_]+',code) else type(error).__name__
  print(json.dumps({'state':'INSTALLATION_FAILED','errorCode':safe,'noSecretsPrinted':True}));sys.exit(1)

if __name__=='__main__':main()
