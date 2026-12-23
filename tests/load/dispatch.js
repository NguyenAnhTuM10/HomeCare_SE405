import http from 'k6/http';
import { sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const base = 'http://api:4000/api/v1';
const failed = new Rate('flow_errors');
const flow = new Trend('flow_ms', true);
const create = new Trend('create_ms', true);
const vus = Number(__ENV.VUS);
export const options = {
  scenarios: { dispatch: { executor: 'per-vu-iterations', vus, iterations: 3, maxDuration: '3m' } },
  thresholds: { flow_errors: ['rate==0'], iterations: [`count==${vus * 3}`] },
};

function login(identifier) {
  const res = http.post(
    base + '/auth/login',
    JSON.stringify({ identifier, password: 'Homecare@123' }),
    { headers: { 'Content-Type': 'application/json', 'x-client-type': 'mobile' } },
  );
  if (res.status !== 200 || !res.json('accessToken')) throw Error('Login failed: ' + res.status);
  return { Authorization: 'Bearer ' + res.json('accessToken') };
}

export function setup() {
  if (![20, 50].includes(vus) || !__ENV.ADDRESS || !__ENV.SERVICE) throw Error('Invalid fixture');
  const admin = login('admin@homecare.test');
  probe(admin);
  return { customer: login('khang.nguyen@example.com'), admin };
}

// Separate BullMQ probes bracket the measured flows. Offer expiry is delayed by 10 minutes.
function probe(admin) {
  const res = http.post(
    base + '/admin/queue/demo-ping',
    JSON.stringify({ key: crypto.randomUUID() }),
    { headers: { ...admin, 'Content-Type': 'application/json' } },
  );
  if (res.status !== 202) throw Error('Worker probe failed: ' + res.status);
}

export function teardown(data) {
  if (data) probe(data.admin);
}

export default function (data) {
  let ok = false;
  try {
    ok = runFlow(data.customer, data.admin);
  } catch (error) {
    console.warn(String(error));
  }
  failed.add(!ok);
}

function runFlow(customer, admin) {
  const payload = JSON.stringify({
    serviceId: __ENV.SERVICE,
    addressId: __ENV.ADDRESS,
    scheduledStart: new Date(Date.now() + 9000000).toISOString(),
  });
  const headers = {
    ...customer,
    'Content-Type': 'application/json',
    'Idempotency-Key': crypto.randomUUID(),
  };
  const start = Date.now();
  const res = http.post(base + '/bookings', payload, { headers, timeout: '10s' });
  if (res.status !== 201 || !res.json('id') || res.json('status') !== 'PENDING_DISPATCH') {
    console.warn('Booking failed', res.status, res.body?.slice(0, 160));
    return;
  }
  const id = res.json('id');
  create.add(res.timings.duration);
  while (Date.now() - start < 30000) {
    sleep(0.5);
    const queue = http.get(base + '/admin/dispatch', { headers: admin, timeout: '5s' });
    if (queue.status !== 200) {
      console.warn('Dispatch failed', queue.status);
      return;
    }
    if (queue.json().some((row) => row.id === id && row.offers.length > 0)) {
      const elapsed = Date.now() - start;
      if (elapsed <= 30000) {
        flow.add(elapsed);
        return true;
      }
      return;
    }
  }
}

export function handleSummary({ metrics }) {
  const values = (name) => metrics[name]?.values;
  return {
    stdout: JSON.stringify(
      {
        vus,
        iterations: values('iterations').count,
        errors: { count: values('flow_errors').passes, rate: values('flow_errors').rate },
        create_ms: values('create_ms'),
        flow_ms: values('flow_ms'),
      },
      null,
      2,
    ),
  };
}
