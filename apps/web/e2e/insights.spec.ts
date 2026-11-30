import { expect, test } from '@playwright/test';
import path from 'node:path';

const SCREENSHOT_DIR =
  process.env.PLAYWRIGHT_SCREENSHOT_DIR || path.resolve(process.cwd(), 'e2e-screenshots');

test('insights page renders spending, budgets, 30-day cash-flow forecast, and transaction categorization with zero console errors', async ({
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

  await page.goto('/login');
  await page.getByRole('button', { name: 'Fill demo' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/dashboard');

  await page.goto('/insights');
  await expect(page.getByText('Category Spend Breakdown')).toBeVisible();
  await expect(page.getByText('30-Day Cash-Flow Forecast')).toBeVisible();
  await expect(page.getByText('Transaction Categorization')).toBeVisible();
  await expect(page.getByText('Active Category Budgets')).toBeVisible();

  // Wait for forecast & transactions queries to finish loading
  await expect(page.getByText('Current Balance')).toBeVisible();

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'm11-insights.png'),
    fullPage: true,
  });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
