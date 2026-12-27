import { test, expect } from '@playwright/test';

test.describe('Settings Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');
  });

  test('should have ConnectWallet gate when not connected', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Connect Wallet' })).toBeVisible();
  });

  test('should show network as Stellar Testnet', async ({ page }) => {
    await expect(page.getByText('Testnet').first()).toBeVisible();
  });
});
