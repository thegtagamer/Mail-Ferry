import { app } from 'electron';
import path from 'node:path';

export function getUserDataPath() {
  try {
    return app.getPath('userData');
  } catch {
    return path.join(process.cwd(), '.credentials');
  }
}
