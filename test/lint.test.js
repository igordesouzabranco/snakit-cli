// test/lint.test.js
// Testa a MESMA validação que o `snakit lint` usa (src/utils/ai.js) e o
// intervalo --from/--to, que confere todos os commits do trecho e aponta
// o hash dos inválidos.

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehMensagemValida } from '../dist/src/utils/ai.js';
import { criarRepoTemporario, limparPastasTemporarias } from './helpers/git.js';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(RAIZ, 'dist', 'bin', 'snakit.js');

after(limparPastasTemporarias);

describe('lint — validação básica', () => {
  test('mensagem válida', () => {
    assert.equal(ehMensagemValida('feat(app): adiciona user'), true);
  });

  test('mensagem inválida', () => {
    assert.equal(ehMensagemValida('texto solto'), false);
  });

  test('formato com escopo', () => {
    assert.equal(ehMensagemValida('fix(api): corrige endpoint'), true);
  });

  test('break change com !', () => {
    // O `!` faz parte do Conventional Commits e o `commit --break` gera
    // `tipo(escopo)!:`, então o lint tem que aceitar.
    assert.equal(ehMensagemValida('feat!: remove api antiga'), true);
  });
});

describe('lint --from/--to', () => {
  /** Repo com 3 commits: 1º válido, 2º inválido, 3º válido. */
  function repoComCommits() {
    const repo = criarRepoTemporario('snakit-lint-');
    const git = (...argumentos) =>
      execFileSync('git', argumentos, { cwd: repo, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    const commitar = (arquivo, mensagem) => {
      writeFileSync(path.join(repo, arquivo), arquivo);
      git('add', arquivo);
      git('commit', '-m', mensagem);
    };
    commitar('a.txt', 'feat: adiciona a');
    commitar('b.txt', 'texto solto sem formato');
    commitar('c.txt', 'fix: corrige c');
    return repo;
  }

  function rodarLint(repo, ...argumentos) {
    try {
      const saida = execFileSync(process.execPath, [BIN, 'lint', ...argumentos], {
        cwd: repo,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return { status: 0, saida };
    } catch (erro) {
      return { status: erro.status ?? 1, saida: (erro.stdout || '') + (erro.stderr || '') };
    }
  }

  test('marca o hash do commit inválido e sai com 1', () => {
    const repo = repoComCommits();
    const hashInvalido = execFileSync('git', ['rev-parse', '--short', 'HEAD~1'], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();

    const { status, saida } = rodarLint(repo, '--from', 'HEAD~2', '--to', 'HEAD');

    assert.equal(status, 1, `esperava exit 1:\n${saida}`);
    assert.ok(saida.includes(hashInvalido), `a saída deveria citar o hash ${hashInvalido}:\n${saida}`);
    assert.ok(!saida.includes('Nenhuma mensagem'), 'não pode cair no caminho de mensagem única');
  });

  test('intervalo só com commits válidos sai com 0', () => {
    const repo = repoComCommits();
    const { status, saida } = rodarLint(repo, '--from', 'HEAD~1', '--to', 'HEAD');
    assert.equal(status, 0, `esperava exit 0:\n${saida}`);
    assert.match(saida, /válida/i);
  });

  test('rejeita ref que começa com "-" antes de chamar o git', () => {
    const repo = repoComCommits();
    const { status, saida } = rodarLint(repo, '--from=-muito-estranho', '--to', 'HEAD');
    assert.equal(status, 1, `esperava exit 1:\n${saida}`);
    assert.match(saida, /referência/i, `deveria falar de referência:\n${saida}`);
    assert.ok(!saida.includes('Nenhuma mensagem'), 'não pode cair no caminho de mensagem única');
  });

  test('ref inexistente sai com 1 e explica o problema', () => {
    const repo = repoComCommits();
    const { status, saida } = rodarLint(repo, '--from', 'nao-existe', '--to', 'HEAD');
    assert.equal(status, 1, `esperava exit 1:\n${saida}`);
    assert.match(saida, /intervalo/i, `deveria falar do intervalo:\n${saida}`);
  });
});
