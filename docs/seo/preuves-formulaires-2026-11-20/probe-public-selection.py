"""Read-only OCI guard + isolated Node subprocess. Input JSON contains public probe code.

After coordinator review/activation, run with --execute. Without it only import is tested.
No secret values leave the deployed container; code is piped through stdin, never persisted.
"""
import argparse, datetime, json, subprocess, sys

parser = argparse.ArgumentParser()
parser.add_argument('--execute', action='store_true')
args = parser.parse_args()
code = json.load(sys.stdin)['code']
targets = [
    ('cliniquepro-site', '814ff64a3e6a9897faa26a874be21cc41785660c', 'site-form-clinique-v1', 'https://cliniquepro-web.allianceconsultants.net'),
    ('immotopia-site', '6d78f1ded30519764d7221a29d6cef4cb04de03d', 'site-form-immotopia-v1', 'https://immotopia.cloud'),
]
results = []
for container, expected, source, origin in targets:
    inspected = json.loads(subprocess.check_output(['docker', 'inspect', container], text=True))[0]
    # Execute on the immutable inspected container ID, never a name that a concurrent
    # deployment could replace between the guard and docker exec.
    container_id = inspected.get('Id', '')
    image_id = inspected.get('Image', '')
    image = json.loads(subprocess.check_output(['docker', 'image', 'inspect', image_id], text=True))[0]
    sha = image.get('Config', {}).get('Labels', {}).get('org.opencontainers.image.revision')
    container_sha = inspected.get('Config', {}).get('Labels', {}).get('org.opencontainers.image.revision')
    valid_container_id = len(container_id) == 64 and all(char in '0123456789abcdef' for char in container_id)
    if sha != expected or container_sha != expected or not valid_container_id or not inspected.get('State', {}).get('Running'):
        results.append({'container': container, 'pass': False, 'failure': 'OCI_SHA_GUARD'})
        continue
    command = ['docker', 'exec', '-i', '-e', 'MC_PROBE_EXPECTED_SHA=' + expected, '-e', 'MC_PROBE_ATTESTED_IMAGE_SHA=' + sha, '-e', 'MC_PROBE_SOURCE_ID=' + source, '-e', 'MC_PROBE_ORIGIN=' + origin, '-e', 'MC_PROBE_EXECUTE=' + ('1' if args.execute else '0'), container_id, 'node', '--input-type=module', '-']
    child = subprocess.run(command, input=code, text=True, capture_output=True, timeout=20)
    try:
        result = json.loads(child.stdout)
    except (ValueError, TypeError):
        result = {'pass': False, 'failure': 'SANITIZED_PROBE_NO_RESULT'}
    result['container'] = container
    result['containerId'] = container_id
    result['imageId'] = image_id
    result['subprocessExit'] = child.returncode
    results.append(result)
print(json.dumps({'observedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'executed': args.execute, 'scope': 'Isolated compiled production route selection only; no network request or durable reception', 'sites': results}, indent=2))
sys.exit(0 if all(item.get('pass') for item in results) else 1)
