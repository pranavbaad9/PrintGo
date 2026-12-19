const fs = require('fs');
const SpoolerMonitor = require('../src/spooler');

jest.mock('fs');
jest.useFakeTimers();

describe('SpoolerMonitor', () => {
  let mockExecFile;
  let mockSocket;
  let monitor;

  beforeEach(() => {
    mockExecFile = jest.fn();
    mockSocket = {
      emit: jest.fn()
    };
    
    monitor = new SpoolerMonitor({ 
      execFile: mockExecFile, 
      printerName: 'TestPrinter' 
    });
    
    fs.existsSync.mockReturnValue(true);
    fs.unlinkSync.mockClear();
  });

  describe('checkPrinterStatus', () => {
    it('should emit status OK when printer is healthy', () => {
      mockExecFile.mockImplementation((cmd, args, callback) => {
        // Simulate healthy output
        callback(null, 'PrinterStatus: 3, ErrorState: 0');
      });

      monitor.checkPrinterStatus(mockSocket);

      expect(mockSocket.emit).toHaveBeenCalledWith('printer_status_update', expect.objectContaining({
        isError: false,
        errorMessage: '',
        printerName: 'TestPrinter'
      }));
    });

    it('should emit Paper Out error', () => {
      mockExecFile.mockImplementation((cmd, args, callback) => {
        callback(null, 'ErrorState: 4, Paper Out');
      });

      monitor.checkPrinterStatus(mockSocket);

      expect(mockSocket.emit).toHaveBeenCalledWith('printer_status_update', expect.objectContaining({
        isError: true,
        errorMessage: 'Out of Paper'
      }));
    });

    it('should emit Paper Jam error', () => {
      mockExecFile.mockImplementation((cmd, args, callback) => {
        callback(null, 'ErrorState: 5');
      });

      monitor.checkPrinterStatus(mockSocket);

      expect(mockSocket.emit).toHaveBeenCalledWith('printer_status_update', expect.objectContaining({
        isError: true,
        errorMessage: 'Paper Jam'
      }));
    });
  });

  describe('startPollingJob', () => {
    it('should emit physical success when job is cleared from queue', () => {
      const jobId = 'job123';
      
      let callCount = 0;
      mockExecFile.mockImplementation((cmd, args, callback) => {
        callCount++;
        if (callCount === 1) {
          // First poll: Job is in queue
          callback(null, JSON.stringify({ DocumentName: jobId, JobStatus: 'Printing' }));
        } else {
          // Second poll: Job is gone (success)
          callback(null, '');
        }
      });

      monitor.startPollingJob(jobId, 'temp.pdf', mockSocket);
      
      // Advance timers by 1 second (1st poll)
      jest.advanceTimersByTime(1000);
      expect(mockSocket.emit).not.toHaveBeenCalledWith('print_physical_success', expect.any(Object));
      
      // Advance timers by 1 second (2nd poll)
      jest.advanceTimersByTime(1000);
      expect(mockSocket.emit).toHaveBeenCalledWith('print_physical_success', { jobId });
      expect(fs.unlinkSync).toHaveBeenCalledWith('temp.pdf');
    });

    it('should emit physical error if spooler reports PaperJam', () => {
      const jobId = 'job456';
      
      mockExecFile.mockImplementation((cmd, args, callback) => {
        if (args.join(' ').includes('Remove-PrintJob')) return; // ignore delete call
        callback(null, JSON.stringify({ DocumentName: jobId, JobStatus: 'PaperJam' }));
      });

      monitor.startPollingJob(jobId, 'temp.pdf', mockSocket);
      
      jest.advanceTimersByTime(1000);
      expect(mockSocket.emit).toHaveBeenCalledWith('print_physical_error', { jobId, error: 'PaperJam' });
      expect(fs.unlinkSync).toHaveBeenCalledWith('temp.pdf');
    });

    it('should timeout and emit physical error if job stays in queue > 2 minutes', () => {
      const jobId = 'job789';
      
      mockExecFile.mockImplementation((cmd, args, callback) => {
        callback(null, JSON.stringify({ DocumentName: jobId, JobStatus: 'Printing' }));
      });

      monitor.startPollingJob(jobId, 'temp.pdf', mockSocket);
      
      // Advance by 119 seconds
      jest.advanceTimersByTime(119000);
      expect(mockSocket.emit).not.toHaveBeenCalledWith('print_physical_error', expect.any(Object));

      // Advance past 120 seconds
      jest.advanceTimersByTime(2000);
      expect(mockSocket.emit).toHaveBeenCalledWith('print_physical_error', { jobId, error: 'Spooler Timeout' });
    });

    it('should reject command injection characters in printerName and jobId', () => {
      expect(() => new SpoolerMonitor({
        execFile: mockExecFile,
        printerName: 'HP_Laser; rm -rf /'
      })).toThrow('Invalid printer name');

      expect(() => monitor.startPollingJob('job123; whoami', 'temp.pdf', mockSocket)).toThrow('Invalid jobId format');
    });

    it('should detect Linux CUPS Paper Jam during polling and cancel queued job', () => {
      jest.resetModules();
      jest.doMock('os', () => ({
        ...jest.requireActual('os'),
        platform: () => 'linux',
      }));
      const LinuxSpoolerMonitor = require('../src/spooler');
      const linuxMonitor = new LinuxSpoolerMonitor({
        execFile: mockExecFile,
        printerName: 'HP_LaserJet_Pi'
      });

      mockExecFile.mockImplementation((cmd, args, callback) => {
        if (cmd === 'lpstat' && args[0] === '-o') {
          callback(null, 'HP_LaserJet_Pi-42  pi  12345  jobcups1');
        } else if (cmd === 'lpstat' && args[0] === '-p') {
          callback(null, 'printer HP_LaserJet_Pi is idle. Paper jam detected');
        } else if (cmd === 'cancel' && typeof callback === 'function') {
          callback(null, '');
        }
      });

      linuxMonitor.startPollingJob('jobcups1', 'temp.pdf', mockSocket);
      // 5s triggers the CUPS printer health check inside active queue polling
      jest.advanceTimersByTime(5000);

      expect(mockSocket.emit).toHaveBeenCalledWith('print_physical_error', { jobId: 'jobcups1', error: 'Paper Jam' });
      expect(mockExecFile).toHaveBeenCalledWith('cancel', ['HP_LaserJet_Pi'], expect.any(Function));
    });

    it('should invoke onFinish callback exactly once when spooler finishes or faults', () => {
      const jobId = 'jobcb1';
      const onFinish = jest.fn();
      let polls = 0;

      mockExecFile.mockImplementation((cmd, args, callback) => {
        polls++;
        if (polls === 1) callback(null, JSON.stringify({ DocumentName: jobId, JobStatus: 'Printing' }));
        else callback(null, '');
      });

      monitor.startPollingJob(jobId, 'temp.pdf', mockSocket, onFinish);
      jest.advanceTimersByTime(1000);
      expect(onFinish).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1000);
      expect(onFinish).toHaveBeenCalledTimes(1);
    });
  });

  describe('Security Helpers (SSRF & Range Sanitization)', () => {
    const {
      isTrustedDownloadUrl,
      sanitizeCustomRange,
    } = require('../src/security');

    it('allows configured backend /uploads, R2/S3 HTTPS URLs, and S3_PUBLIC_URL while blocking SSRF targets', () => {
      const origS3Pub = process.env.S3_PUBLIC_URL;
      process.env.S3_PUBLIC_URL = 'https://files.printgo.in';

      expect(isTrustedDownloadUrl('/uploads/doc.pdf', 'https://api.printgo.in')).toBe(true);
      expect(isTrustedDownloadUrl('https://api.printgo.in/uploads/doc_1.pdf', 'https://api.printgo.in')).toBe(true);
      expect(isTrustedDownloadUrl('https://printgo-files.s3.ap-south-1.amazonaws.com/a.pdf', 'https://api.printgo.in')).toBe(true);
      expect(isTrustedDownloadUrl('https://pub.r2.cloudflarestorage.com/uploads/a.pdf', 'https://api.printgo.in')).toBe(true);
      expect(isTrustedDownloadUrl('https://files.printgo.in/uploads/a.pdf', 'https://api.printgo.in')).toBe(true);

      expect(isTrustedDownloadUrl('http://169.254.169.254/latest/meta-data', 'https://api.printgo.in')).toBe(false);
      expect(isTrustedDownloadUrl('file:///etc/passwd', 'https://api.printgo.in')).toBe(false);
      expect(isTrustedDownloadUrl('https://evil.example.com/uploads/doc.pdf', 'https://api.printgo.in')).toBe(false);
      expect(isTrustedDownloadUrl('/uploads/../secret.env', 'https://api.printgo.in')).toBe(false);

      if (origS3Pub === undefined) delete process.env.S3_PUBLIC_URL;
      else process.env.S3_PUBLIC_URL = origS3Pub;
    });

    it('strips spaces in custom ranges and rejects injection payloads', () => {
      expect(sanitizeCustomRange('1-3, 5, 8 - 10')).toBe('1-3,5,8-10');
      expect(sanitizeCustomRange('1-3; whoami')).toBe('');
      expect(sanitizeCustomRange('abc')).toBe('');
    });
  });
});
