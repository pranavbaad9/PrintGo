require('dotenv').config();
const { io } = require('socket.io-client');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const os = require('os');
const util = require('util');
const { execFile } = require('child_process');
const execFileAsync = util.promisify(execFile);
const crypto = require('crypto');
const forge = require('node-forge');

let pdfParse = null;
try {
  const pdfModule = require('pdf-parse');
  if (typeof pdfModule === 'function') {
    pdfParse = pdfModule;
  } else if (pdfModule && typeof pdfModule.PDFParse === 'function') {
    pdfParse = async (buf) => {
      const parser = new pdfModule.PDFParse({ data: buf });
      const info = await parser.getInfo();
      return { numpages: info?.total || info?.numpages || 1 };
    };
  }
} catch {
  pdfParse = null;
}

const SpoolerMonitor = require('./src/spooler');
const {
  ALLOWED_EXTENSIONS,
  OFFICE_EXTENSIONS,
  isValidPrinterName,
  isValidJobId,
  sanitizeCustomRange,
  isTrustedDownloadUrl,
} = require('./src/security');

process.on('uncaughtException', (err) => {
  console.error('🔥 CRITICAL ERROR: Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('🔥 CRITICAL ERROR: Unhandled Rejection at:', promise, 'reason:', reason);
});

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:5000';
const PRINTER_NAME = process.env.PRINTER_NAME || null;
const MACHINE_KEY = process.env.MACHINE_KEY;

if (!MACHINE_KEY) {
  console.error('🔥 FATAL ERROR: MACHINE_KEY is not defined in .env');
  process.exit(1);
}

if (PRINTER_NAME && !isValidPrinterName(PRINTER_NAME)) {
  console.error('🔥 FATAL ERROR: PRINTER_NAME contains invalid characters.');
  process.exit(1);
}

// P3-003: Printer Compatibility & Driver Validation
async function validatePrinter() {
  if (PRINTER_NAME === 'SimulationMode') {
    console.log(`\n🖨️  Running in SIMULATION MODE. Skipping printer validation.`);
    return;
  }
  try {
    if (os.platform() === 'win32') {
      await execFileAsync('powershell.exe', ['-Command', `Get-Printer -Name '${PRINTER_NAME}' -ErrorAction Stop | Select-Object Name`]);
      console.log(`\n✅ Validated local Windows printer: ${PRINTER_NAME}`);
    } else {
      await execFileAsync('lpstat', ['-p', PRINTER_NAME]);
      console.log(`\n✅ Validated local CUPS printer: ${PRINTER_NAME}`);
    }
  } catch (error) {
    console.error(`\n🔥 FATAL ERROR: Printer '${PRINTER_NAME}' does not exist on this machine.`);
    console.error(`Please verify the PRINTER_NAME in .env matches exactly.\n`);
    process.exit(1);
  }
}

if (PRINTER_NAME) {
  validatePrinter();
} else {
  console.warn('⚠️  WARNING: PRINTER_NAME is not set. Running in simulation mode (no physical printing).');
}

console.log(`🖨️  PrintGo Enterprise Printer Agent Starting...`);
console.log(`🔗 Connecting to cloud backend: ${BACKEND_URL}`);

// Use RAM-backed tmpfs on Linux (Raspberry Pi OverlayFS compatible) or local temp on Windows
const isWinPlatform = os.platform() === 'win32';
const tempDir = process.env.TEMP_DIR || (isWinPlatform ? path.join(__dirname, 'temp') : path.join(os.tmpdir(), 'printgo_temp'));
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
} else {
  // Startup cleanup: remove orphaned files from any previous power loss
  try {
    for (const entry of fs.readdirSync(tempDir)) {
      fs.unlinkSync(path.join(tempDir, entry));
    }
  } catch {}
}

// Persistent RSA Keypair for E2EE across restarts
const keysDir = process.env.KEYS_DIR || path.join(__dirname, 'keys');
if (!fs.existsSync(keysDir)) fs.mkdirSync(keysDir, { recursive: true, mode: 0o700 });

const pubKeyPath = path.join(keysDir, 'public.pem');
const privKeyPath = path.join(keysDir, 'private.pem');

let publicKeyPem;
let privateKeyPem;

if (fs.existsSync(pubKeyPath) && fs.existsSync(privKeyPath)) {
  console.log('🔐 Loading existing RSA Keypair for E2EE...');
  publicKeyPem = fs.readFileSync(pubKeyPath, 'utf8');
  privateKeyPem = fs.readFileSync(privKeyPath, 'utf8');
  console.log('✅ Keys loaded from disk.');
} else {
  console.log('🔐 Generating persistent RSA-OAEP Keypair for End-to-End Encryption...');
  const rsaKeypair = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  publicKeyPem = forge.pki.publicKeyToPem(rsaKeypair.publicKey);
  privateKeyPem = forge.pki.privateKeyToPem(rsaKeypair.privateKey);
  fs.writeFileSync(pubKeyPath, publicKeyPem, 'utf8');
  fs.writeFileSync(privKeyPath, privateKeyPem, { encoding: 'utf8', mode: 0o600 });
  console.log('✅ New persistent keys generated and saved to disk.');
}

const socket = io(BACKEND_URL, {
  transports: ['websocket'],
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 15000,
  reconnectionAttempts: Infinity,
  timeout: 15000,
  auth: { machineKey: MACHINE_KEY }
});

const spoolerMonitor = new SpoolerMonitor({ execFile, printerName: PRINTER_NAME });
const activeJobs = new Set();

let statusInterval = null;
socket.on('connect', () => {
  console.log(`✅ Connected to cloud backend! (Socket ID: ${socket.id})`);
  socket.emit('register_public_key', { publicKey: publicKeyPem });

  if (statusInterval) clearInterval(statusInterval);
  statusInterval = setInterval(() => {
    spoolerMonitor.checkPrinterStatus(socket);
  }, 30000);
});

socket.on('printer_registration_failed', (data) => {
  console.error('❌ Registration Failed:', data.error);
  process.exit(1);
});

socket.on('printer_registered_success', (data) => {
  console.log(`✅ Registration Success. Machine: ${data.name}`);
});

socket.on('machine_suspended', (data) => {
  console.error(`❌ MACHINE SUSPENDED: ${data.message}`);
  console.error(`Stopping printer agent...`);
  process.exit(1);
});

socket.on('disconnect', () => {
  console.log(`❌ Disconnected from backend. Attempting to reconnect...`);
});

socket.on('connect_error', (err) => {
  console.error(`🔌 Connection Error: ${err.message}`);
});

const safeUnlink = (targetPath) => {
  try {
    if (targetPath && fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
  } catch {}
};

socket.on('physical_print_job', async (jobData) => {
  if (!jobData || !isValidJobId(jobData.jobId)) {
    console.error(`❌ REJECTED Job: Invalid jobId format: ${jobData?.jobId}`);
    return;
  }

  if (activeJobs.has(jobData.jobId)) {
    console.log(`⚠️  Ignoring duplicate print dispatch for in-flight job ${jobData.jobId}`);
    return;
  }
  activeJobs.add(jobData.jobId);

  console.log(`\n======================================================`);
  console.log(`📥 NEW PRINT JOB RECEIVED! [Job ID: ${jobData.jobId}]`);
  console.log(`📄 Document: ${jobData.originalName}`);
  console.log(`======================================================`);

  if (!isTrustedDownloadUrl(jobData.fileUrl, BACKEND_URL)) {
    console.error(`❌ REJECTED Job ${jobData.jobId}: Untrusted fileUrl (${jobData.fileUrl})`);
    activeJobs.delete(jobData.jobId);
    socket.emit('print_spooler_error', { jobId: jobData.jobId, error: 'Untrusted file URL rejected' });
    return;
  }

  const fileUrl = jobData.fileUrl.startsWith('http')
    ? jobData.fileUrl
    : `${BACKEND_URL}${jobData.fileUrl}`;

  const rawExt = jobData.originalName ? path.extname(path.basename(jobData.originalName)).toLowerCase() : '.pdf';
  const ext = ALLOWED_EXTENSIONS.has(rawExt) ? rawExt : '.pdf';
  const localFilePath = path.join(tempDir, `${jobData.jobId}${ext}`);
  let printFilePath = localFilePath;

  try {
    console.log(`⬇️  Downloading document from cloud...`);
    const response = await axios({
      method: 'GET',
      url: fileUrl,
      responseType: 'arraybuffer',
      timeout: 30000,
      maxContentLength: 55 * 1024 * 1024,
      headers: { 'x-machine-key': MACHINE_KEY }
    });

    let fileBuffer = Buffer.from(response.data);

    // E2E Decryption
    if (jobData.encryptedKey && jobData.iv) {
      console.log(`🔒 Encrypted job detected. Decrypting...`);
      try {
        const encryptedKeyBuffer = Buffer.from(jobData.encryptedKey, 'base64');
        const decryptedKey = crypto.privateDecrypt(
          {
            key: privateKeyPem,
            padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: 'sha256'
          },
          encryptedKeyBuffer
        );

        const decipher = crypto.createDecipheriv('aes-256-gcm', decryptedKey, Buffer.from(jobData.iv, 'base64'));
        const authTag = fileBuffer.slice(-16);
        const encryptedData = fileBuffer.slice(0, -16);
        decipher.setAuthTag(authTag);

        fileBuffer = Buffer.concat([decipher.update(encryptedData), decipher.final()]);
        console.log(`✅ Decryption successful. Validating page count...`);
      } catch (decErr) {
        throw new Error(`Security Exception: ${decErr.message}`);
      }
    }

    // Strict PDF Fraud Check (both encrypted and unencrypted PDFs)
    const isPdf = fileBuffer.length > 5 && fileBuffer.toString('utf8', 0, 5) === '%PDF-';
    const claimedPages = Math.max(1, Number(jobData.pagesToPrint) || 1);
    const blankAllowance = Math.max(0, Number(jobData.blankPages) || 0);

    if (isPdf && pdfParse) {
      const pdfData = await pdfParse(fileBuffer);
      const actualPages = pdfData.numpages;

      if (jobData.settings?.pageRangeType !== 'custom' && actualPages > claimedPages + blankAllowance) {
        throw new Error(`Fraud detected! Claimed pages: ${claimedPages} (+${blankAllowance} blanks), Actual pages: ${actualPages}`);
      }
      console.log(`📄 Page count validated (${actualPages} pages).`);
    } else if (isPdf) {
      console.log(`⚠️  pdf-parse unavailable, skipping PDF page validation.`);
    }

    fs.writeFileSync(localFilePath, fileBuffer);
    console.log(`✅ File saved to temp disk (${tempDir}). Validating format...`);

    // Convert Office/TXT formats to PDF via LibreOffice (Linux always, Windows when available)
    if (OFFICE_EXTENSIONS.has(ext) && !isPdf) {
      const libreCmd = isWinPlatform ? 'soffice' : 'libreoffice';
      console.log(`🔄 Converting ${ext} to PDF using LibreOffice (${libreCmd})...`);
      try {
        await execFileAsync(libreCmd, [
          '--headless',
          '--convert-to',
          'pdf',
          localFilePath,
          '--outdir',
          tempDir
        ], { timeout: 60000 });
        const convertedPath = path.join(tempDir, `${jobData.jobId}.pdf`);
        if (!fs.existsSync(convertedPath)) {
          throw new Error('Converted PDF not found');
        }
        printFilePath = convertedPath;
        safeUnlink(localFilePath);

        if (pdfParse) {
          const convertedBuf = fs.readFileSync(printFilePath);
          const convData = await pdfParse(convertedBuf);
          console.log(`📄 Converted Office PDF pages: ${convData.numpages} (estimated: ${claimedPages})`);
        }
      } catch (err) {
        if (!isWinPlatform) {
          throw new Error(`Failed to convert ${ext} document for printing: ${err.message}`);
        }
        console.warn(`⚠️ Windows LibreOffice conversion skipped (${err.message}); attempting direct print.`);
      }
    }

    const sanitizedRange = jobData.settings?.pageRangeType === 'custom' && jobData.settings?.customRange
      ? sanitizeCustomRange(String(jobData.settings.customRange))
      : '';

    if (jobData.settings?.pageRangeType === 'custom' && jobData.settings?.customRange && !sanitizedRange) {
      console.warn(`⚠️  Invalid customRange rejected: ${jobData.settings.customRange}`);
    }

    if (PRINTER_NAME && PRINTER_NAME !== 'SimulationMode') {
      if (isWinPlatform) {
        const ptp = require('pdf-to-printer');
        const printOptions = { printer: PRINTER_NAME };

        if (jobData.settings) {
          if (jobData.settings.copies) printOptions.copies = jobData.settings.copies;
          if (jobData.settings.color === 'bw') printOptions.monochrome = true;
          if (jobData.settings.duplex === 'double') printOptions.duplex = true;
          if (sanitizedRange) printOptions.pages = sanitizedRange;
        }

        console.log(`⚙️  Windows Print options:`, JSON.stringify(printOptions));
        await ptp.print(printFilePath, printOptions);
      } else {
        // Linux CUPS Support (Raspberry Pi)
        const args = ['-d', PRINTER_NAME, '-t', jobData.jobId];

        if (jobData.settings) {
          if (jobData.settings.copies) args.push('-n', String(jobData.settings.copies));
          if (jobData.settings.duplex === 'double') {
            args.push('-o', 'sides=two-sided-long-edge');
          } else {
            args.push('-o', 'sides=one-sided');
          }

          if (jobData.settings.color === 'bw') {
            args.push('-o', 'ColorModel=Gray', '-o', 'print-color-mode=monochrome');
          } else {
            args.push('-o', 'print-color-mode=color');
          }

          if (sanitizedRange) args.push('-P', sanitizedRange);
        }
        args.push(printFilePath);

        console.log(`⚙️  Linux Print command: lp ${args.join(' ')}`);
        await execFileAsync('lp', args, { timeout: 20000 });
      }

      console.log(`🖨️  SUCCESS: Job ${jobData.jobId} sent to Print Spooler!`);
      socket.emit('print_spooler_success', { jobId: jobData.jobId });
      spoolerMonitor.startPollingJob(jobData.jobId, printFilePath, socket, () => activeJobs.delete(jobData.jobId));
    } else {
      spoolerMonitor.startPollingJob(jobData.jobId, printFilePath, socket, () => activeJobs.delete(jobData.jobId));
    }
  } catch (error) {
    console.error(`❌ ERROR processing Job ${jobData.jobId}:`, error.message);
    activeJobs.delete(jobData.jobId);
    socket.emit('print_spooler_error', { jobId: jobData.jobId, error: error.message });
    safeUnlink(localFilePath);
    if (printFilePath !== localFilePath) safeUnlink(printFilePath);
  }
});

// Send heartbeat every 30 seconds to keep machine online status active
const heartbeatInterval = setInterval(() => {
  if (socket.connected) socket.emit('heartbeat');
}, 30000);

// Keep-Alive ping for hosted cloud API
const keepAliveInterval = setInterval(async () => {
  try {
    await axios.get(`${BACKEND_URL}/api/health`, { timeout: 8000 });
  } catch (error) {
    console.error(`⚠️  Keep-Alive ping failed: ${error.message}`);
  }
}, 10 * 60 * 1000);

const shutdownAgent = (signal) => {
  console.log(`\n🛑 Received ${signal}, shutting down PrintGo printer agent cleanly...`);
  if (statusInterval) clearInterval(statusInterval);
  clearInterval(heartbeatInterval);
  clearInterval(keepAliveInterval);
  socket.close();
  process.exit(0);
};

process.on('SIGTERM', () => shutdownAgent('SIGTERM'));
process.on('SIGINT', () => shutdownAgent('SIGINT'));
