// test/commit-porcelain.test.js
// `commit --porcelain` é o que o hook do git captura: tem que devolver SÓ a
// mensagem no stdout, sem "Dry-run:" nem "(sugestão por ...)".
// O `--dry-run` decorado continua igual (é o que o humano vê).

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarRepoTemporario, limparPastasTemporarias } from './helpers/git.js';
import { ehMensagemValida } from '../dist/src/utils/ai.js';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(RAIZ, 'dist', 'bin', 'snakit.js');

after(limparPastasTemporarias);

function repoComStage() {
  const repo = criarRepoTemporario('snakit-porcelain-');
  writeFileSync(path.join(repo, 'app.js'), 'console.log(1);\n');
  execFileSync('git', ['add', 'app.js'], { cwd: repo, stdio: 'pipe' });
  return repo;
}

function rodarCommit(repo, ...argumentos) {
  try {
    const stdout = execFileSync(process.execPath, [BIN, 'commit', ...argumentos], {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { status: 0, stdout };
  } catch (erro) {
    return { status: erro.status ?? 1, stdout: erro.stdout || '' };
  }
}

describe('commit --porcelain', () => {
  test('imprime só a mensagem, sem a decoração do dry-run', () => {
    const repo = repoComStage();
    const { status, stdout } = rodarCommit(repo, '--porcelain');

    assert.equal(status, 0, `esperava exit 0, saiu com ${status}`);
    const linhas = stdout.split('\n').filter((linha) => linha.trim() !== '');
    assert.equal(linhas.length, 1, `stdout deveria ter uma linha só:\n${stdout}`);
    assert.ok(ehMensagemValida(linhas[0]), `mensagem fora do padrão: ${linhas[0]}`);
    assert.ok(!stdout.includes('Dry-run'), 'a linha do dry-run não pode aparecer');
    assert.ok(!stdout.includes('sugestão por'), 'o rodapé do dry-run não pode aparecer');
  });

  test('--dry-run continua mostrando a sugestão decorada', () => {
    const repo = repoComStage();
    const { status, stdout } = rodarCommit(repo, '--dry-run');
    assert.equal(status, 0, `esperava exit 0, saiu com ${status}`);
    assert.ok(stdout.includes('Dry-run: nada foi commitado.'), stdout);
    assert.ok(stdout.includes('sugestão por'), stdout);
  });
});
