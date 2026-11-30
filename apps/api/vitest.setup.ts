import { existsSync } from 'node:fs';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';

for (const envPath of [
  path.resolve(__dirname, '../../.env'),
  path.resolve(process.cwd(), '../../.env'),
  path.resolve(process.cwd(), '.env'),
]) {
  if (existsSync(envPath)) {
    loadDotenv({ path: envPath });
    break;
  }
}
