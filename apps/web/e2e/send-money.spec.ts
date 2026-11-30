import { expect, test } from '@playwright/test';
import path from 'node:path';

const SCREENSHOT_DIR =
  process.env.PLAYWRIGHT_SCREENSHOT_DIR || path.resolve(process.cwd(), 'e2e-screenshots');

test('full customer send-money journey with step-up, dark mode, insights, and zero console errors', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  // 1. Login as seeded KYC-approved customer Aarav
  await page.goto('/login');
  await page.getByRole('button', { name: 'Fill demo' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page.waitForURL('**/dashboard');
  await expect(page.getByTestId('total-balance')).toBeVisible();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'm8-01-dashboard.png'),
    fullPage: true,
  });

  // 2. Navigate to Send Money & ensure Diya (400010000027) is saved as payee
  await page.goto('/send');
  await expect(page.getByRole('heading', { name: 'Step 1: Choose Source & Payee' })).toBeVisible();
  const diyaPayeeButton = page.getByTestId('payee-option-400010000027');
  const hasDiya = (await diyaPayeeButton.count()) > 0;
  if (!hasDiya) {
    await page.getByRole('button', { name: 'Add Payee' }).click();
    await page.getByLabel('Recipient Name').fill('Diya Patel');
    await page.getByLabel('NovaBank Account Number').fill('400010000027');
    await page.getByRole('button', { name: 'Save Payee' }).click();
    await expect(diyaPayeeButton).toBeVisible();
  }
  await diyaPayeeButton.click();
  await page.getByRole('button', { name: 'Continue to Amount' }).click();

  // 3. Enter amount + check step-up prompt
  await page.getByLabel('Amount (INR)').fill('500');
  await page.getByLabel('Payment Note').fill('Coffee split with Diya');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Review Transfer' }).click();

  await expect(page.getByText('Step 3: Review & Confirm')).toBeVisible();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'm8-02-send-review.png'),
    fullPage: true,
  });

  // 4. Trigger Step-Up Verification Prompt
  await page.getByRole('button', { name: 'Authorize & Send' }).click();
  await expect(page.getByText('Step 4: Step-Up Verification')).toBeVisible();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'm8-03-step-up.png'),
    fullPage: true,
  });

  await page.getByLabel('Confirm Account Password').fill('NovaBankDemo!2026');
  await page.getByRole('button', { name: 'Verify & Complete Transfer' }).click();

  // 5. Verify Success Receipt
  await expect(page.getByTestId('transfer-success-title')).toContainText('Transfer Completed');
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'm8-04-transfer-success.png'),
    fullPage: true,
  });

  // 6. Visit Transactions, Cards, Scheduled Payments, Statements & Insights (with dark mode)
  await page.goto('/transactions');
  await expect(page.getByText('Coffee split with Diya').first()).toBeVisible();

  await page.goto('/cards');
  await expect(page.getByText('Issue Virtual Test-BIN Card')).toBeVisible();

  await page.goto('/scheduled-payments');
  await expect(page.getByText('Active & Past Schedules')).toBeVisible();

  await page.goto('/statements');
  await expect(page.getByText('Generate & Download Statement')).toBeVisible();

  await page.goto('/insights');
  await page.getByRole('button', { name: /Switch to dark mode/i }).click();
  await page.getByLabel('Category').selectOption('food');
  await page.getByLabel('Monthly Limit (INR)').fill('1500');
  await page.getByRole('button', { name: 'Save Budget' }).click();
  await expect(page.getByText('Active Category Budgets')).toBeVisible();
  await expect(page.getByText(/1,500\.00/).first()).toBeVisible();

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'm8-05-insights-dark.png'),
    fullPage: true,
  });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
