import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pasta = path.dirname(fileURLToPath(import.meta.url));

while (!existsSync(path.join(pasta, 'package.json'))) {
  pasta = path.dirname(pasta);
}

export const RAIZ_PACOTE: string = pasta;