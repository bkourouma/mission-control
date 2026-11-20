import copy
import json
import subprocess
import unittest
from workflow import SOURCES, ack_check, envelope_check, template

def evaluate(code,payload,request=None):
 runner="const fs=require('node:fs'),vm=require('node:vm');const v=JSON.parse(fs.readFileSync(0,'utf8'));const scope={$json:v.payload,$:()=>({first:()=>({json:{body:v.request}})})};process.stdout.write(JSON.stringify(vm.runInNewContext(v.code,scope,{timeout:1000})));"
 result=subprocess.run(['node','-e',runner],input=json.dumps({'code':code,'payload':payload,'request':request}),capture_output=True,text=True,check=True)
 return json.loads(result.stdout)

def envelope(source):
 lead={key:'RECETTE ISOLEE' for key in ['structure','volume','role','name','company','phone']}
 lead['email']='recette@example.test'
 if source['slug']=='clinique':lead['need']='RECETTE ISOLEE'
 return {'version':1,'submissionId':'43eb7560-b20f-4bec-8708-e457c79e8b57','submittedAt':'2026-11-20T21:00:00.000Z','source':source['sourceKey'],'locale':'fr','lead':lead}

def receipt(source,request,is_test=False):
 return {'statusCode':201,'body':{'version':1,'accepted':True,'sourceId':source['sourceId'],'submissionId':request['submissionId'],'receiptId':'cm-test-receipt-1','receivedAt':'2026-11-20T21:00:01.000Z','duplicate':False,'isTest':is_test}}

class WorkflowContractTests(unittest.TestCase):
 def test_actual_clinique_and_immo_fields_are_accepted(self):
  for source in SOURCES:self.assertTrue(evaluate(envelope_check(source),{'body':envelope(source)}))

 def test_public_test_flag_and_unknown_fields_are_refused(self):
  for source in SOURCES:
   for key in ['isTest','siteId','destination']:
    body=envelope(source);body[key]=True
    self.assertFalse(evaluate(envelope_check(source),{'body':body}))

 def test_wrong_source_bad_uuid_empty_and_oversized_leads_are_refused(self):
  source=SOURCES[0]
  invalid=[]
  for key,value in [('source',SOURCES[1]['sourceKey']),('submissionId','invalid'),('submittedAt','yesterday'),('locale','zz'),('version','1')]:
   body=envelope(source);body[key]=value;invalid.append(body)
  for key,value in [('email','invalid'),('name',''),('company','x'*201)]:
   body=envelope(source);body['lead'][key]=value;invalid.append(body)
  body=envelope(source);body['lead']['website']='hidden-injection';invalid.append(body)
  for body in invalid:self.assertFalse(evaluate(envelope_check(source),{'body':body}))

 def test_only_correlated_durable_receipt_matches_each_private_mode(self):
  for source in SOURCES:
   body=envelope(source)
   for mode,is_test in [('production',False),('test',True)]:
    response=receipt(source,body,is_test)
    self.assertTrue(evaluate(ack_check(source,mode),response,body))

 def test_uppercase_valid_uuid_accepts_the_canonical_lowercase_receipt(self):
  for source in SOURCES:
   body=envelope(source);body['submissionId']=body['submissionId'].upper()
   self.assertTrue(evaluate(envelope_check(source),{'body':body}))
   for mode,is_test in [('production',False),('test',True)]:
    response=receipt(source,body,is_test);response['body']['submissionId']=body['submissionId'].lower()
    self.assertTrue(evaluate(ack_check(source,mode),response,body))
    response['statusCode']=200;response['body']['duplicate']=True
    self.assertTrue(evaluate(ack_check(source,mode),response,body))

 def test_empty_200_and_wrong_mode_source_or_submission_never_acknowledge(self):
  source=SOURCES[0];body=envelope(source)
  self.assertFalse(evaluate(ack_check(source,'production'),{'statusCode':200,'body':{}},body))
  for key,value in [('accepted',False),('sourceId',SOURCES[1]['sourceId']),('submissionId','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),('receiptId',''),('receivedAt','invalid'),('duplicate','true'),('isTest',True)]:
   response=receipt(source,body);response['body'][key]=value
   self.assertFalse(evaluate(ack_check(source,'production'),response,body))
  for status in [302,400,500]:
   response=receipt(source,body);response['statusCode']=status
   self.assertFalse(evaluate(ack_check(source,'production'),response,body))

 def test_workflows_have_two_private_branches_no_notification_and_bounded_retries(self):
  ids=[]
  for source in SOURCES:
   workflow=template(source)
   self.assertFalse(workflow['active']);self.assertEqual(workflow['settings']['saveDataSuccessExecution'],'none');self.assertEqual(workflow['settings']['saveDataErrorExecution'],'none')
   self.assertFalse(workflow['settings']['saveExecutionProgress']);self.assertFalse(workflow['settings']['saveManualExecutions'])
   triggers=[node for node in workflow['nodes'] if node['type']=='n8n-nodes-base.webhook']
   requests=[node for node in workflow['nodes'] if node['type']=='n8n-nodes-base.httpRequest']
   self.assertEqual(len(triggers),2);self.assertEqual(len(requests),2)
   for node in workflow['nodes']:
    self.assertIn(node['type'],['n8n-nodes-base.webhook','n8n-nodes-base.if','n8n-nodes-base.httpRequest','n8n-nodes-base.respondToWebhook'])
    if node.get('credentials'):ids.append(node['credentials']['httpHeaderAuth']['id'])
   for node in triggers:self.assertEqual(node['parameters']['authentication'],'headerAuth');self.assertEqual(node['parameters']['responseMode'],'responseNode')
   for node in requests:
    self.assertEqual(node['parameters']['url'],'https://dashboard.allianceconsultants.net/api/ingest/site-forms/'+source['sourceId']);self.assertEqual(node['maxTries'],3);self.assertEqual(node['parameters']['options']['timeout'],4000)
    self.assertFalse(node['parameters']['options']['redirect']['redirect']['followRedirects'])
  self.assertEqual(len(set(ids)),8)

if __name__=='__main__':unittest.main()
