module.exports = {
  apps: [
    {
      name: 'PrintGo_Agent',
      script: 'index.js',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      exp_backoff_restart_delay: 1000,
      max_restarts: 50,
      kill_timeout: 5000,
      out_file: process.platform === 'win32' ? './temp/agent-out.log' : '/tmp/printgo-agent-out.log',
      error_file: process.platform === 'win32' ? './temp/agent-err.log' : '/tmp/printgo-agent-err.log',
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
