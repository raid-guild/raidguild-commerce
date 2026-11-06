import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
process.env.SQLITE_PATH = resolve('./data/commerce-test.sqlite');
process.env.APP_MODE = 'demo';
process.env.ENABLE_DEMO_PERSONAS = 'true';
export default defineConfig({resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}},test:{include:['tests/*.test.ts'],testTimeout:20000,hookTimeout:20000,fileParallelism:false}});
