import { existsSync } from 'node:fs';
import path from 'node:path';
import { App } from 'aws-cdk-lib';
import { loadConfig } from './config';
import { createStacks } from './stacks';

const spaAssetPath = path.join(import.meta.dirname, '..', '..', 'spa', 'dist');
if (!existsSync(path.join(spaAssetPath, 'index.html'))) {
  throw new Error(
    `No SPA build found at ${spaAssetPath}. Run "npm run build -w spa" first, ` +
      'or use the root "npm run synth" / "npm run deploy" scripts, which build it for you.',
  );
}

const app = new App();
createStacks(app, loadConfig(app), { spaAssetPath });
