import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            // Process entry point: covered by `npm run smoke:stdio` and the HTTP smoke, not unit tests.
            exclude: ['src/index.ts'],
            reporter: ['text-summary', 'text'],
            // Floors just under the measured level: a drop fails `npm run test:coverage`.
            thresholds: { lines: 95, statements: 95, functions: 93, branches: 82 },
        },
    },
});
