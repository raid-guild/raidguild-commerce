import {defineConfig} from '@playwright/test';
import {config} from 'dotenv';
config({path:'.env.local'});
export default defineConfig({testDir:'./e2e',use:{baseURL:'http://127.0.0.1:3310',headless:true,launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROME_PATH||'/usr/bin/google-chrome'}},retries:0,workers:1});
