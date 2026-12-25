// For PM2 Instance
// PM2 start ecosystem.config.cjs
// PM2 save > PM2 logs chat-backend

module.exports = {
  apps: [
    {
      name: 'chat-backend',
      script: './dist/server.js',
      node_args: '--env-file-if-exists=.env',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
      },
      env_development: {
        NODE_ENV: 'development',
      },
    },
  ],
};
