import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const out = 'hc117-results';
mkdirSync(out, { recursive: true });

function dc(...args) {
  return execFileSync(
    'docker',
    [
      ...'compose -p hc117bench -f infra/docker-compose.yml -f infra/docker-compose.stack.yml -f tests/load/hc117.yml --profile stack --profile observability'.split(
        ' ',
      ),
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  ).trim();
}

const fixture = dc(
  'exec',
  '-T',
  'postgres',
  'psql',
  '-U',
  'homecare',
  '-At',
  '-v',
  'ON_ERROR_STOP=1',
  '-q',
  '-c',
  `UPDATE technician_profiles SET is_online=true;
  SELECT a.id,s.id FROM addresses a JOIN users u ON u.id=a.user_id CROSS JOIN services s
  WHERE u.email='khang.nguyen@example.com' AND s.code='cleaning-aircon' LIMIT 1;`,
);
const [address, service] = fixture.split('|');
if (!service) throw Error('Seed missing');
for (let round = 1; round <= 3; round++) {
  for (const vus of [20, 50]) {
    const from = Date.now();
    let result;
    try {
      result = dc(
        'run',
        '--rm',
        '--no-deps',
        '-T',
        '-e',
        'ADDRESS=' + address,
        '-e',
        'SERVICE=' + service,
        '-e',
        'VUS=' + vus,
        'k6',
        'run',
        '--quiet',
        '/load/dispatch.js',
      );
    } catch (error) {
      if (error.status !== 99 || !error.stdout) throw error;
      result = error.stdout.trim();
      process.exitCode = 1;
    }
    const summary = { round, from, to: Date.now(), ...JSON.parse(result) };
    console.log(round, vus, summary.iterations, summary.errors.rate, summary.flow_ms?.['p(95)']);
    writeFileSync(`${out}/dispatch-${vus}-${round}.json`, JSON.stringify(summary, null, 2) + '\n');
    await wait(12000);
  }
}
