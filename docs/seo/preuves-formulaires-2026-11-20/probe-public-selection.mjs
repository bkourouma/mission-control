/* Scratch-only isolated subprocess probe. Never a production application module.
 * Invoke only through probe-public-selection.py, which checks the image SHA first.
 * MC_PROBE_EXECUTE=1 must be set by the coordinator AFTER production activation.
 * No real fetch is retained. Socket/subprocess/write APIs are denied before import.
 * Only sanitized booleans/counters are emitted; neither secrets nor request data.
 */
import fs from 'node:fs';
import {createRequire} from 'node:module';
const loadModule = createRequire(import.meta.url);
const output = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
process.stderr.write = () => true;
for (const key of ['log', 'error', 'warn', 'info', 'debug']) console[key] = () => {};
const state = { networkDenied: 0, writesDenied: 0, subprocessDenied: 0, attempts: [] };
function deny(key) { return () => { state[key]++; throw new Error('ISOLATED_PROBE_DENIED'); }; }
for (const [moduleName, methods] of [
  ['node:http', ['request', 'get']], ['node:https', ['request', 'get']],
  ['node:net', ['connect', 'createConnection', 'createServer']], ['node:tls', ['connect', 'createServer']],
  ['node:dgram', ['createSocket']], ['node:dns', ['lookup', 'resolve', 'resolve4', 'resolve6']],
]) { const loadedModule = loadModule(moduleName); for (const method of methods) loadedModule[method] = deny('networkDenied'); }
loadModule('node:net').Socket.prototype.connect = deny('networkDenied');
const dnsPromises = loadModule('node:dns').promises;
for (const key of Object.keys(dnsPromises)) if (typeof dnsPromises[key] === 'function') dnsPromises[key] = deny('networkDenied');
for (const method of ['exec', 'execFile', 'spawn', 'fork', 'execSync', 'execFileSync', 'spawnSync']) loadModule('node:child_process')[method] = deny('subprocessDenied');
loadModule('node:worker_threads').Worker = deny('subprocessDenied');
for (const method of ['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'mkdir', 'mkdirSync', 'mkdtemp', 'mkdtempSync', 'rename', 'renameSync', 'unlink', 'unlinkSync', 'rm', 'rmSync', 'rmdir', 'rmdirSync', 'copyFile', 'copyFileSync', 'cp', 'cpSync', 'chmod', 'chmodSync', 'chown', 'chownSync', 'truncate', 'truncateSync', 'write', 'writeSync', 'writev', 'writevSync', 'createWriteStream', 'symlink', 'symlinkSync', 'link', 'linkSync']) {
  if (typeof fs[method] === 'function') fs[method] = deny('writesDenied');
}
for (const method of ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rename', 'unlink', 'rm', 'rmdir', 'copyFile', 'cp', 'chmod', 'chown', 'truncate', 'write', 'writev', 'symlink', 'link']) {
  if (typeof fs.promises[method] === 'function') fs.promises[method] = deny('writesDenied');
}
function readOnlyFlags(flags) { return flags === undefined || flags === 'r' || flags === 'rs' || flags === 'sr' || flags === fs.constants.O_RDONLY; }
for (const method of ['open', 'openSync']) {
  const original = fs[method].bind(fs);
  fs[method] = (path, flags, ...args) => { if (!readOnlyFlags(flags)) return deny('writesDenied')(); return original(path, flags, ...args); };
}
const originalPromiseOpen = fs.promises.open.bind(fs.promises);
fs.promises.open = (path, flags, ...args) => { if (!readOnlyFlags(flags)) return deny('writesDenied')(); return originalPromiseOpen(path, flags, ...args); };
// Secure/native database access is absent from these site routes; deny it if loaded.
try { loadModule('node:sqlite').DatabaseSync = deny('writesDenied'); } catch {}
const expectedSha = process.env.MC_PROBE_EXPECTED_SHA;
const expectedSource = process.env.MC_PROBE_SOURCE_ID;
const origin = process.env.MC_PROBE_ORIGIN;
const targetSha = process.env.MC_PROBE_ATTESTED_IMAGE_SHA;
const config = { prodUrl: process.env.N8N_WEBHOOK_URL, prodSecret: process.env.N8N_WEBHOOK_SECRET, testUrl: process.env.N8N_WEBHOOK_TEST_URL, testSecret: process.env.N8N_WEBHOOK_TEST_SECRET };
const validSha = /^[a-f0-9]{40}$/.test(expectedSha || '') && expectedSha === targetSha;
function normalizedUrl(value) { try { return new URL(value).href; } catch { return null; } }
globalThis.fetch = async (url, options = {}) => {
  const bearer = new Headers(options.headers).get('authorization');
  state.attempts.push({ productionEndpoint: normalizedUrl(url) === normalizedUrl(config.prodUrl), productionCredential: bearer === `Bearer ${config.prodSecret}`, notRecipeEndpoint: normalizedUrl(url) !== normalizedUrl(config.testUrl), notRecipeCredential: bearer !== `Bearer ${config.testSecret}`, post: options.method === 'POST', redirectsDenied: options.redirect === 'error' });
  // Even a fully correct production selection gets no ACK and cannot trigger measures.
  return new Response('', { status: 502 });
};
const watchdog = setTimeout(() => { output(JSON.stringify({ probe: 'public-production-selection', pass: false, failure: 'TIMEOUT' }) + '\n'); process.exit(1); }, 12_000);
(async () => {
  if (!validSha || !['site-form-clinique-v1', 'site-form-immotopia-v1'].includes(expectedSource)) throw new Error('SHA_OR_SOURCE_GUARD');
  const deployed = loadModule('/app/.next/server/app/api/lead/route.js');
  const post = deployed.routeModule?.userland?.POST;
  const result = { probe: 'public-production-selection', expectedSha, sourceId: expectedSource, shaGuard: validSha, compiledRouteLoaded: true, handlerFound: typeof post === 'function', executed: process.env.MC_PROBE_EXECUTE === '1' };
  if (typeof post !== 'function') throw new Error('NO_COMPILED_POST');
  if (result.executed) {
    const fields = { structure: 'RECETTE ISOLÉE SANS ENVOI', volume: '1', role: 'Recette', name: 'Recette isolée', company: 'Recette isolée', email: 'isolated-check@example.invalid', phone: '+0000000000' };
    if (expectedSource === 'site-form-clinique-v1') fields.need = 'Recette isolée';
    const body = { ...fields, website: '', locale: 'fr', elapsedMs: 3000, submissionId: loadModule('node:crypto').randomUUID(), submittedAt: new Date().toISOString() };
    const request = new Request(origin + '/api/lead', { method: 'POST', headers: { origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'x-real-ip': '192.0.2.99' }, body: JSON.stringify(body) });
    result.noRecipeHeader = !request.headers.has('x-mc-form-test');
    const response = await post(request);
    await response.body?.cancel();
    Object.assign(result, { status: response.status, attempts: state.attempts.length, productionEndpoint: state.attempts.every(x => x.productionEndpoint), productionCredential: state.attempts.every(x => x.productionCredential), noRecipeEndpoint: state.attempts.every(x => x.notRecipeEndpoint), noRecipeCredential: state.attempts.every(x => x.notRecipeCredential), redirectDenied: state.attempts.every(x => x.redirectsDenied), networkDenied: state.networkDenied, writesDenied: state.writesDenied, subprocessDenied: state.subprocessDenied, allNetworkMocked: true, noDurableAck: response.status === 502 });
    result.pass = result.noRecipeHeader && result.status === 502 && result.attempts === 3 && result.productionEndpoint && result.productionCredential && result.noRecipeEndpoint && result.noRecipeCredential && result.redirectDenied && state.networkDenied === 0 && state.writesDenied === 0 && state.subprocessDenied === 0;
  } else result.pass = result.handlerFound && state.networkDenied === 0 && state.writesDenied === 0 && state.subprocessDenied === 0;
  clearTimeout(watchdog); output(JSON.stringify(result) + '\n'); process.exit(result.pass ? 0 : 1);
})().catch(() => { clearTimeout(watchdog); output(JSON.stringify({ probe: 'public-production-selection', pass: false, failure: 'ISOLATION_OR_ROUTE_GUARD', networkDenied: state.networkDenied, writesDenied: state.writesDenied, subprocessDenied: state.subprocessDenied }) + '\n'); process.exit(1); });
