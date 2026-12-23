import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const compose =
  'compose -p hc68 -f infra/docker-compose.yml -f infra/docker-compose.stack.yml -f tests/load/hc68.yml --profile stack --profile observability'.split(
    ' ',
  );
function dc(...args) {
  return execFileSync('docker', [...compose, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

const out = process.argv[2] || 'hc68-results';
mkdirSync(out, { recursive: true });
dc('up', '-d', '--no-build', '--scale', 'api=1', 'edge', 'grafana');
dc(
  'run',
  '--rm',
  '--no-deps',
  '-T',
  '-e',
  'SEED_PASSWORD=Homecare@123',
  'migrate',
  'pnpm',
  'db:seed',
);

for (const n of [1, 3, 5]) {
  dc(
    'up',
    '-d',
    '--wait',
    '--wait-timeout',
    '120',
    '--no-deps',
    '--no-build',
    '--scale',
    'api=' + n,
    'api',
  );
  const ids = dc('ps', '-q', 'api')
    .split(/\s+/)
    .map((id) => id.slice(0, 12));
  if (ids.length !== n) throw Error('Unexpected replica count');
  for (let attempt = 0; ; attempt++) {
    await wait(5000);
    const res = await fetch('http://127.0.0.1:9090/api/v1/targets');
    const targets = (await res.json()).data.activeTargets.filter(
      (t) => t.labels.job === 'homecare-api',
    );
    if (targets.length === n && targets.every((t) => t.health === 'up')) break;
    if (attempt >= 17) throw Error('Prometheus targets not ready');
  }
  console.log('Running k6', ids);
  const from = Date.now();
  const args = ['run', '--rm', '--no-deps', '-T', '-e', 'REPLICAS=' + ids.join(','), 'k6'];
  let raw;
  try {
    raw = dc(...args);
  } catch (err) {
    if (err.status !== 99) throw err;
    raw = err.stdout;
    process.exitCode = 1;
  }
  const to = Date.now();
  const metrics = JSON.parse(raw);
  const dashboard = `http://127.0.0.1:3001/d/hc68/hc68-get-auth-me?from=${from}&to=${to}&timezone=utc&kiosk`;
  writeFileSync(
    `${out}/${n}.json`,
    JSON.stringify({ from, to, dashboard, ids, metrics }, null, 2) + '\n',
  );
  console.log(dashboard, metrics.me_latency.values, metrics.me_errors.values);
}
