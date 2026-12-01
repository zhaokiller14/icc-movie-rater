// pm2 process config for the EC2 server: `pm2 start ecosystem.config.js`
// One instance on purpose: Socket.io rooms and connections live in memory,
// so a cluster of processes would split admins and attendees across them.
module.exports = {
  apps: [
    {
      name: 'icc-backend',
      cwd: __dirname, // so ConfigModule finds backend/.env
      script: 'dist/main.js',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '700M',
      time: true, // timestamps in `pm2 logs`
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
