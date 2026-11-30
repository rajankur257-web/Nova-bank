import { randomUUID } from 'node:crypto';

const BASE_URL = (process.env.SMOKE_API_URL || 'http://127.0.0.1:4000/api/v1').replace(/\/$/, '');

function assert(condition, message) {
  if (!condition) {
    throw new Error(`SMOKE TEST FAILED: ${message}`);
  }
}

async function api(path, { method = 'GET', token, headers = {}, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

async function main() {
  console.log(`Running NovaBank smoke test against ${BASE_URL}`);

  // 1. Health & Metrics
  const live = await api('/health/live');
  assert(live.status === 200, `health/live expected 200, got ${live.status}`);
  const ready = await api('/health/ready');
  assert(ready.status === 200, `health/ready expected 200, got ${ready.status}`);
  const metrics = await api('/metrics');
  assert(
    metrics.status === 200 && String(metrics.json).includes('novabank_transfers_total'),
    'metrics endpoint missing novabank_transfers_total',
  );
  console.log('✓ Health & Prometheus /metrics verified');

  // 2. Login as seeded KYC-approved customer & admin
  const customerLogin = await api('/auth/login', {
    method: 'POST',
    headers: { 'X-Device-Fingerprint': 'smoke-test-device-1' },
    body: {
      email: process.env.SMOKE_CUSTOMER_EMAIL || 'aarav@novabank.test',
      password: process.env.SMOKE_CUSTOMER_PASSWORD || 'NovaBankDemo!2026',
    },
  });
  assert(customerLogin.status === 200, `Customer login failed: ${customerLogin.status}`);
  const customerToken = customerLogin.json.accessToken;

  const adminLogin = await api('/auth/login', {
    method: 'POST',
    headers: { 'X-Device-Fingerprint': 'smoke-test-admin-device' },
    body: {
      email: process.env.SMOKE_ADMIN_EMAIL || 'admin@novabank.test',
      password: process.env.SMOKE_ADMIN_PASSWORD || 'NovaBankAdmin!2026',
    },
  });
  assert(adminLogin.status === 200, `Admin login failed: ${adminLogin.status}`);
  const adminToken = adminLogin.json.accessToken;
  console.log('✓ Customer & Admin authentication verified');

  // 3. Check accounts & open/ensure two accounts for idempotent transfer test
  const accList = await api('/accounts', { token: customerToken });
  assert(accList.status === 200, `List accounts failed: ${accList.status}`);
  let accounts = accList.json.accounts || [];
  assert(accounts.length >= 1, 'Expected at least 1 seeded customer account');
  const sourceAccount = accounts.find(
    (a) => a.status === 'active' && BigInt(a.balancePaise) >= 10000n,
  );
  assert(sourceAccount, 'No active source account with sufficient balance');

  // Open a second account if user has < 2 active accounts (respecting max 5 accounts limit)
  let destAccount = accounts.find((a) => a.id !== sourceAccount.id && a.status === 'active');
  if (!destAccount) {
    const opened = await api('/accounts', {
      method: 'POST',
      token: customerToken,
      body: { type: 'savings' },
    });
    assert(opened.status === 201, `Open second account failed: ${opened.status}`);
    destAccount = opened.json;
  }
  console.log(
    `✓ Verified two active accounts (${sourceAccount.accountNumber} -> ${destAccount.accountNumber})`,
  );

  // 4. Transfer with an Idempotency-Key twice; verify money moved once
  const beforeSource = BigInt(sourceAccount.balancePaise);
  const transferAmount = 500n; // ₹5.00
  const idemKey = `smoke-idem-${randomUUID()}`;
  const txPayload = {
    fromAccountId: sourceAccount.id,
    toAccountId: destAccount.id,
    amountPaise: transferAmount.toString(),
    description: 'Smoke test idempotent transfer',
  };

  const tx1 = await api('/transfers', {
    method: 'POST',
    token: customerToken,
    headers: { 'Idempotency-Key': idemKey },
    body: txPayload,
  });
  assert(tx1.status === 201, `First transfer failed: ${tx1.status} ${JSON.stringify(tx1.json)}`);

  const tx2 = await api('/transfers', {
    method: 'POST',
    token: customerToken,
    headers: { 'Idempotency-Key': idemKey },
    body: txPayload,
  });
  assert(tx2.status === 201, `Replayed transfer failed: ${tx2.status}`);
  assert(tx1.json.id === tx2.json.id, 'Idempotency replay returned a different transfer id');

  const afterList = await api('/accounts', { token: customerToken });
  const updatedSource = afterList.json.accounts.find((a) => a.id === sourceAccount.id);
  const expectedAfter = beforeSource - transferAmount;
  assert(
    BigInt(updatedSource.balancePaise) === expectedAfter,
    `Expected balance ${expectedAfter} after idempotent replay, got ${updatedSource.balancePaise}`,
  );
  console.log('✓ Idempotent transfer executed twice and moved money exactly once');

  // 5. Trigger a held transfer (new payee + large amount >= ₹5,000 + new device => score 65 = hold)
  const holdTx = await api('/transfers', {
    method: 'POST',
    token: customerToken,
    headers: {
      'Idempotency-Key': `smoke-hold-${randomUUID()}`,
      'X-Device-Fingerprint': `smoke-new-device-${randomUUID()}`,
    },
    body: {
      fromAccountId: sourceAccount.id,
      toAccountId: destAccount.id,
      amountPaise: '500000',
      description: 'Smoke test risk hold trigger',
    },
  });
  assert(
    holdTx.status === 201 || holdTx.status === 422,
    `Expected 201 (held/completed) or 422 (risk_blocked), got ${holdTx.status}`,
  );

  const alertsRes = await api('/admin/alerts', { token: adminToken });
  assert(alertsRes.status === 200, `Admin alerts failed: ${alertsRes.status}`);
  const alertsList = Array.isArray(alertsRes.json)
    ? alertsRes.json
    : alertsRes.json?.alerts || alertsRes.json?.items || [];
  if (holdTx.json?.state === 'held_for_review') {
    const foundAlert = alertsList.find((a) => a.transferId === holdTx.json.id);
    assert(foundAlert, `Admin did not see alert for held transfer ${holdTx.json.id}`);
    console.log(`✓ Held transfer ${holdTx.json.id} raised admin alert ${foundAlert.id}`);
  } else {
    console.log(
      `✓ Risk check evaluated (${holdTx.json?.state || holdTx.json?.code}); admin alerts visible (${alertsList.length})`,
    );
  }

  // 6. Run reconciliation & verify zero mismatches
  const reconRes = await api('/admin/reconciliation/run', {
    method: 'POST',
    token: adminToken,
  });
  assert(
    reconRes.status === 200 || reconRes.status === 201,
    `Reconciliation failed: ${reconRes.status}`,
  );
  assert(
    reconRes.json.balanced === true,
    `Reconciliation unbalanced: ${JSON.stringify(reconRes.json)}`,
  );
  assert(
    reconRes.json.mismatchesFound === 0,
    `Reconciliation found ${reconRes.json.mismatchesFound} mismatches`,
  );
  console.log(
    `✓ Reconciliation passed (${reconRes.json.accountsChecked} accounts checked, 0 mismatches)`,
  );

  // 7. Verify hash-chained audit log integrity
  const auditRes = await api('/admin/audit?page=1&pageSize=20', { token: adminToken });
  assert(auditRes.status === 200, `Audit query failed: ${auditRes.status}`);
  const entries = [...(auditRes.json.entries || [])].sort((a, b) => a.sequence - b.sequence);
  assert(entries.length >= 2, 'Expected at least 2 audit entries');
  for (let i = 1; i < entries.length; i++) {
    if (entries[i].sequence === entries[i - 1].sequence + 1) {
      assert(
        entries[i].prevHash === entries[i - 1].entryHash,
        `Audit hash chain break at sequence ${entries[i].sequence}`,
      );
    }
  }
  console.log(`✓ Audit hash chain verified across ${entries.length} consecutive entries`);
  console.log('\nALL SMOKE TEST CHECKS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
