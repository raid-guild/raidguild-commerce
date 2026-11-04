import { defineConfig } from 'vitest/config';
import { config } from 'dotenv';
config({path:'.env.local'});
if(process.env.DATABASE_URL){const url=new URL(process.env.DATABASE_URL);url.pathname='/commerce_test';process.env.DATABASE_URL=url.toString();}
export default defineConfig({test:{include:['tests/*.test.ts'],testTimeout:20000,hookTimeout:20000,fileParallelism:false}});
