// test/hook.test.js
// O script gerado por `snakit hook install` precisa:
// 1. não tocar em mensagem que o próprio git já montou (-m, merge, squash,
//    amend — o git informa a origem como $2 do prepare-commit-msg);
// 2. gravar SÓ a mensagem no arquivo (sem "Dry-run:" nem "(sugestão por ...)");
// 3. preservar os comentários que o git escreve no arquivo.
//
// As partes 2 e 3 são verificadas de verdade, executando o script com o sh:
// no Windows usamos o sh que vem com o Git; se não houver sh, o teste é
// pulado (a asserção textual acima continua valendo em qualquer SO).

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hookContent } from '../dist/src/commands/hook.js';

const COMENTARIOS = [
  '# Please enter the commit message for your changes. Lines starting',
  "# with '#' will be ignored, and an empty message aborts the commit.",
  '#',
  '# On branch main',
].join('\n');

const temporarias = [];

function pastaTemporaria(prefixo = 'snakit-hook-') {
  const pasta = mkdtempSync(path.join(tmpdir(), prefixo));
  temporarias.push(pasta);
  return pasta;
}

after(() => {
  for (const pasta of temporarias) {
    rmSync(pasta, { recursive: true, force: true });
  }
});

/** Acha um sh: PATH, ou o que vem junto com o Git no Windows. */
function encontrarSh() {
  const candidatos = [];
  try {
    const execPath = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    const raiz = path.resolve(execPath, '..', '..', '..');
    candidatos.push(path.join(raiz, 'usr', 'bin', 'sh.exe'));
    candidatos.push(path.join(raiz, 'bin', 'sh'));
  } catch {
    // sem git no PATH não há o que tentar
  }
  candidatos.push('sh');
  for (const candidato of candidatos) {
    try {
      execFileSync(candidato, ['-c', 'echo ok'], { stdio: 'pipe' });
      return candidato;
    } catch {
      // tenta o próximo
    }
  }
  return null;
}

describe('hookContent — texto do script gerado', () => {
  const script = hookContent('local');

  test('guarda a mensagem quando $2 diz que veio de -m, merge, squash ou amend', () => {
    const bloco = /case "\$src" in([\s\S]*?)esac/.exec(script)?.[1] || '';
    assert.ok(bloco, 'o script precisa de um case "$src" para a origem da mensagem');
    for (const origem of ['message', 'merge', 'squash', 'commit']) {
      assert.ok(bloco.includes(origem), `case deve cobrir a origem "${origem}"`);
    }
    assert.match(bloco, /exit 0/, 'origens conhecidas devem sair sem tocar no arquivo');
  });

  test('pede a mensagem sem decoração (--porcelain)', () => {
    assert.ok(script.includes('--porcelain'), 'o hook deve usar --porcelain');
    assert.ok(!script.includes('Dry-run'), 'o script não pode gravar a linha do dry-run');
    assert.ok(!script.includes('sugestão por'), 'o script não pode gravar o rodapé do dry-run');
  });

  test('preserva os comentários que o git colocou no arquivo', () => {
    assert.match(script, /grep '\^#'/, 'o script deve filtrar as linhas de comentário');
    assert.ok(!/> "\$msgFile"$/.test(script), 'não pode sobrescrever o arquivo inteiro');
  });
});

describe('hook — comportamento do script', () => {
  const sh = encontrarSh();

  /** Monta o cenário: script + fake do `snakit` + arquivo de mensagem. */
  function cenario() {
    const pasta = pastaTemporaria();
    const script = path.join(pasta, 'prepare-commit-msg');
    writeFileSync(script, hookContent('local'), 'utf8');

    // Fake do snakit: com --porcelain devolve só a mensagem (como a CLI
    // faz); sem --porcelain devolve a saída decorada do --dry-run (como a
    // CLI fazia antes da correção). Vira o `snakit` que o hook procura no PATH.
    writeFileSync(
      path.join(pasta, 'snakit'),
      [
        '#!/bin/sh',
        'echo chamado >> "$SNAKIT_MARCADOR"',
        'for arg in "$@"; do',
        '  if [ "$arg" = "--porcelain" ]; then',
        "    printf 'feat: sugestao limpa\\n'",
        '    exit 0',
        '  fi',
        'done',
        "printf 'Dry-run: nada foi commitado.\\n  feat: sugestao decorada\\n  (sugestão por regras locais)\\n'",
        '',
      ].join('\n'),
      { encoding: 'utf8', mode: 0o755 },   
    );

    const msgFile = path.join(pasta, 'COMMIT_EDITMSG');
    writeFileSync(msgFile, COMENTARIOS + '\n', 'utf8');

    const marcador = path.join(pasta, 'snakit-chamado.txt');
    // O sh do Git enxerga /usr/bin só quando o git o coloca no PATH (é o
    // que acontece num hook de verdade); aqui adicionamos o diretório do
    // próprio sh para reproduzir o mesmo ambiente.
    const dirSh = sh && path.isAbsolute(sh) ? path.dirname(sh) : '';
    const env = {
      ...process.env,
      PATH: [pasta, dirSh, process.env.PATH].filter(Boolean).join(path.delimiter),
      SNAKIT_MARCADOR: marcador,
    };
    return { pasta, script, msgFile, marcador, env };
  }

  function rodar(cenario_, origem) {
    execFileSync(sh, [cenario_.script, cenario_.msgFile, origem], {
      env: cenario_.env,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  }

  test('grava só a mensagem e mantém os comentários do git', (t) => {
    if (!sh) return t.skip('sh indisponível nesta máquina');
    const c = cenario();
    rodar(c, '');
    const arquivo = readFileSync(c.msgFile, 'utf8');
    assert.equal(arquivo, COMENTARIOS + '\n\nfeat: sugestao limpa\n');
    assert.ok(!arquivo.includes('Dry-run'), 'a linha do dry-run não pode ir para o arquivo');
    assert.ok(!arquivo.includes('sugestão por'), 'o rodapé do dry-run não pode ir para o arquivo');
  });

  for (const origem of ['message', 'merge', 'squash', 'commit']) {
    test(`não sobrescreve quando a mensagem vem de "${origem}"`, (t) => {
      if (!sh) return t.skip('sh indisponível nesta máquina');
      const c = cenario();
      rodar(c, origem);
      assert.equal(readFileSync(c.msgFile, 'utf8'), COMENTARIOS + '\n', 'arquivo foi modificado');
      assert.equal(existsSync(c.marcador), false, 'o snakit não deveria ter sido chamado');
    });
  }
});
