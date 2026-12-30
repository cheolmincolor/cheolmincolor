// Playwright, wherever it is installed (here, or for the whole machine).
import { createRequire } from 'node:module';
export default createRequire(import.meta.url)('playwright');
