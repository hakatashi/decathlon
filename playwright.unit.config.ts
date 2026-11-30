import {defineConfig} from '@playwright/test';

// Unit tests that need no browser or dev server: `npx playwright test -c playwright.unit.config.ts`
export default defineConfig({
	testDir: './tests/unit',
	reporter: 'list',
});
