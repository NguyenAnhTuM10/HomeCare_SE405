import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';

const replicas = __ENV.REPLICAS.split(',');
const served = new Counter('served');
const errors = new Rate('me_errors');
const latency = new Trend('me_latency', true);

export const options = {
  scenarios: {
    me: {
      executor: 'constant-arrival-rate',
      rate: 20,
      timeUnit: '1s',
      duration: '90s',
      preAllocatedVUs: 20,
    },
  },
  thresholds: {
    me_errors: ['rate<0.01'],
    me_latency: ['p(95)<300'],
    dropped_iterations: ['count==0'],
    ...Object.fromEntries(replicas.map((id) => [`served{replica:${id}}`, ['count>0']])),
  },
};

export function setup() {
  const res = http.post(
    'http://edge/api/v1/auth/login',
    JSON.stringify({ identifier: 'khang.nguyen@example.com', password: 'Homecare@123' }),
    { headers: { 'Content-Type': 'application/json', 'x-client-type': 'mobile' } },
  );
  if (res.status !== 200 || !res.json('accessToken')) throw Error(`Login failed (${res.status})`);
  return res.json('accessToken');
}

export default function (token) {
  const res = http.get('http://edge/api/v1/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
    redirects: 0,
    timeout: '5s',
  });
  const replica = res.headers['X-Served-By'];
  const ok = res.status === 200 && replicas.includes(replica);
  errors.add(!ok);
  latency.add(res.timings.duration);
  if (ok) served.add(1, { replica });
}

export function handleSummary(data) {
  return { stdout: JSON.stringify(data.metrics, null, 2) };
}
