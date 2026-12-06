// Disposable Electron safeStorage probe. Run via:
//   node test/safe-storage-probe.js
// Launches the real Electron binary with an isolated userData dir, encrypts
// and decrypts a throwaway string via safeStorage, and writes the result to
// PROBE_OUT. Never reads or touches the real desktop profile.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const electronBin = require('electron'); // resolves to the binary path
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sapien-safestorage-'));
const outFile = path.join(tmp, 'result.json');
const userData = path.join(tmp, 'user-data');

const appDir = path.join(tmp, 'app');
fs.mkdirSync(appDir, { recursive: true });
const mainJs = path.join(appDir, 'main.js');
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'probe', version: '0.0.0', main: 'main.js' }));
fs.writeFileSync(mainJs, `
const fs0 = require('fs');
fs0.writeFileSync(${JSON.stringify(path.join(tmp, 'main-ran.marker'))}, 'main-ran');
const { app, safeStorage } = require('electron');
const fs = require('fs');
app.setPath('userData', ${JSON.stringify(userData)});
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(() => {
  const result = { available: safeStorage.isEncryptionAvailable() };
  try {
    if (result.available) {
      const plain = 'probe-secret-' + Date.now();
      const enc = safeStorage.encryptString(plain);
      result.roundtrip = safeStorage.decryptString(enc) === plain;
      result.encryptedBytes = enc.length;
      result.backend = process.platform;
    }
  } catch (e) {
    result.error = String(e && e.message || e);
  }
  fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify(result));
  app.exit(0);
});
setTimeout(() => { try { fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({ timeout: true })); } catch {} app.exit(3); }, 20000);
`);

const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '0' };
delete env.ELECTRON_RUN_AS_NODE; // env may force electron to run as plain node
const child = spawn(electronBin, [appDir, '--no-sandbox', '--disable-gpu', '--in-process-gpu'], {
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '', stdout = '';
child.stderr.on('data', (d) => { stderr += d; });
child.stdout.on('data', (d) => { stdout += d; });

const killer = setTimeout(() => { child.kill('SIGKILL'); }, 30000);
child.on('exit', (code) => {
  clearTimeout(killer);
  let result = null;
  try { result = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch {}
  console.log('exit code:', code);
  console.log('result:', JSON.stringify(result));
  if (stderr.trim()) console.log('stderr:', stderr.trim().slice(0, 800));
  if (stdout.trim()) console.log('stdout:', stdout.trim().slice(0, 800));
  console.log('markers:', fs.existsSync(path.join(tmp, 'main-ran.marker')) ? 'main-ran' : 'main-not-run');
  const ok = result && result.available === true && result.roundtrip === true;
  console.log(ok ? 'SAFESTORAGE: VERIFIED (real Electron, disposable profile)' : 'SAFESTORAGE: UNVERIFIED/FAILED');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
});
