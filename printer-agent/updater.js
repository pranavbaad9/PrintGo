require('dotenv').config();
const path = require('path');
const axios = require('axios');
const { execFileSync } = require('child_process');

console.log('==================================================');
console.log('PRINTGO KIOSK - SECURE OTA UPDATER');
console.log('==================================================');

const RAW_BASE_URL = process.env.BACKEND_URL || process.env.API_URL;
const MACHINE_KEY = process.env.MACHINE_KEY;

if (!RAW_BASE_URL || !MACHINE_KEY) {
  console.error('❌ BACKEND_URL (or API_URL) and MACHINE_KEY are required for OTA updates.');
  process.exit(1);
}

const BASE_URL = RAW_BASE_URL.replace(/\/$/, '');
const VERSION_ENDPOINT = `${BASE_URL}/api/machines/agent-version`;

const REPO_DIR = path.resolve(__dirname, '..');
const AGENT_DIR = __dirname;

async function runOtaUpdate() {
  let previousHash = null;
  try {
    console.log(`Fetching pinned agent version from ${VERSION_ENDPOINT}...`);
    const res = await axios.get(VERSION_ENDPOINT, {
      timeout: 15000,
      headers: { 'x-machine-key': MACHINE_KEY },
    });

    const pinnedHash = res.data?.hash;
    if (!res.data?.success || !pinnedHash || !/^[a-f0-9]{40}$/i.test(pinnedHash)) {
      console.error(`❌ Invalid or missing pinned commit hash: ${pinnedHash}`);
      process.exit(1);
    }

    previousHash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_DIR, encoding: 'utf8' }).trim();
    if (previousHash.toLowerCase() === pinnedHash.toLowerCase()) {
      console.log(`✅ Agent is already at pinned version ${pinnedHash}. No update needed.`);
      return;
    }

    console.log(`✅ Updating from ${previousHash} -> ${pinnedHash}`);
    execFileSync('git', ['fetch', 'origin'], { cwd: REPO_DIR, stdio: 'inherit' });
    execFileSync('git', ['checkout', '--detach', pinnedHash], { cwd: REPO_DIR, stdio: 'inherit' });
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--omit=dev'], {
      cwd: AGENT_DIR,
      stdio: 'inherit',
    });

    console.log('Restarting PrintGo agent service...');
    try {
      execFileSync('pm2', ['restart', 'PrintGo_Agent'], { stdio: 'inherit' });
    } catch {
      try {
        execFileSync('sudo', ['systemctl', 'restart', 'printgo-agent'], { stdio: 'inherit' });
      } catch {
        console.log('Service manager restart skipped (manual restart required).');
      }
    }

    console.log(`==================================================`);
    console.log(`OTA Update Complete! Running version ${pinnedHash}.`);
    console.log(`==================================================`);
  } catch (err) {
    console.error('❌ OTA update failed:', err.response?.data?.error || err.message);
    if (previousHash && /^[a-f0-9]{40}$/i.test(previousHash)) {
      try {
        console.warn(`↩️  Rolling back to previous commit ${previousHash}...`);
        execFileSync('git', ['checkout', '--detach', previousHash], { cwd: REPO_DIR, stdio: 'inherit' });
      } catch {}
    }
    process.exit(1);
  }
}

runOtaUpdate();
