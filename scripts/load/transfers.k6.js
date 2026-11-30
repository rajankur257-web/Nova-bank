/* global __ENV, __VU, __ITER */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const transferDuration = new Trend('transfer_duration_ms', true);

export const options = {
  stages: [
    { duration: '3s', target: 100 },
    { duration: '4s', target: 100 },
    { duration: '2s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.05'],
    transfer_duration_ms: ['p(95)<2000'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://host.docker.internal:4000/api/v1';

function loginAndFetchAccount(email, password) {
  const loginRes = http.post(`${BASE_URL}/auth/login`, JSON.stringify({ email, password }), {
    headers: {
      'Content-Type': 'application/json',
      'X-Device-Fingerprint': `k6-load-${email}`,
    },
  });
  if (loginRes.status !== 200 && loginRes.status !== 201) {
    throw new Error(`Login failed for ${email}: ${loginRes.status} ${loginRes.body}`);
  }
  const token = loginRes.json('accessToken');
  const accRes = http.get(`${BASE_URL}/accounts`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const accounts = accRes.json('accounts') || accRes.json('items') || accRes.json();
  const activeAccount = Array.isArray(accounts)
    ? accounts.find((a) => a.status === 'active')
    : null;
  if (!activeAccount) {
    throw new Error(`No active account found for ${email}`);
  }
  return { token, accountId: activeAccount.id };
}

export function setup() {
  const aarav = loginAndFetchAccount('aarav@novabank.test', 'NovaBankDemo!2026');
  const diya = loginAndFetchAccount('diya@novabank.test', 'NovaBankDemo!2026');
  return { aarav, diya };
}

export default function (data) {
  const useAarav = __VU % 2 === 0;
  const sender = useAarav ? data.aarav : data.diya;
  const recipient = useAarav ? data.diya : data.aarav;

  const listRes = http.get(`${BASE_URL}/accounts`, {
    headers: { Authorization: `Bearer ${sender.token}` },
    tags: { name: 'list_accounts' },
  });
  check(listRes, { 'accounts 200': (r) => r.status === 200 });

  const idemKey = `k6-${__VU}-${__ITER}-${Date.now()}`;
  const txRes = http.post(
    `${BASE_URL}/transfers`,
    JSON.stringify({
      fromAccountId: sender.accountId,
      toAccountId: recipient.accountId,
      amountPaise: '100',
      description: 'k6 load test transfer',
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sender.token}`,
        'Idempotency-Key': idemKey,
      },
      tags: { name: 'create_transfer' },
    },
  );

  transferDuration.add(txRes.timings.duration);
  check(txRes, {
    'transfer created (201)': (r) => r.status === 201,
  });

  sleep(3);
}
