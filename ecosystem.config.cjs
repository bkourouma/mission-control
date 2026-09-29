// pm2 : lance le site et le worker de synchronisation comme deux processus supervisés.
//   npm ci && npm run db:deploy && npm run build
//   pm2 start ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: "mission-control-web",
      script: "node_modules/next/dist/bin/next",
      args: "start",
      env: { NODE_ENV: "production", PORT: 3000 },
      max_memory_restart: "500M",
    },
    {
      name: "mission-control-worker",
      script: "node_modules/tsx/dist/cli.mjs",
      args: "src/worker/index.ts",
      env: { NODE_ENV: "production" },
      max_memory_restart: "400M",
      restart_delay: 5000,
    },
  ],
};
