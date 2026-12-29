// src/commands/lint.js
// Valida mensagem no padrão Conventional Commits.

import { Command } from 'commander';
import { ehMensagemValida } from '../utils/ai.js';
import { carregarConfig, type Config } from '../utils/config.js';
import type { ErroComando } from '../utils/erros.js';
import { execFileSync } from 'node:child_process';
import chalk from 'chalk';

function obterMensagemUltimoCommit() {
  try {
    return execFileSync('git', ['log', '-1', '--pretty=%B'], {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return '';
  }
}

/** Valida UMA mensagem e devolve a lista de erros (vazia = válida). */
function validarMensagem(texto: string, config: Config) {
  const linhas = texto.split('\n');
  const primeira = linhas[0] || '';
  const erros: string[] = [];

  if (!ehMensagemValida(texto)) erros.push('Formato inválido (deve ser tipo(escopo): descrição)');

  const tiposPermitidos = config.tiposPermitidos || ['feat','fix','docs','style','refactor','perf','test','build','ci','chore','revert'];
  const tipoExtraido = primeira.split(':')[0]?.split('(')[0]?.replace(/!$/, '') || '';
  if (tipoExtraido && !tiposPermitidos.includes(tipoExtraido)) {
    erros.push(`Tipo "${tipoExtraido}" não permitido (${tiposPermitidos.join(', ')})`);
  }

  const tamanhoMaximo = config.tamanhoMaximoAssunto || 72;
  if (primeira.length > tamanhoMaximo) {
    erros.push(`Assunto com ${primeira.length} caracteres (máximo ${tamanhoMaximo})`);
  }

  const escoposPermitidos = config.escoposPermitidos || [];
  if (escoposPermitidos.length > 0 && tipoExtraido) {
    const match = primeira.match(/\(([^)]+)\):/);
    const escopo = match ? match[1] : '';
    if (escopo && !escoposPermitidos.includes(escopo)) {
      erros.push(`Escopo "${escopo}" não permitido (${escoposPermitidos.join(', ')})`);
    }
  }

  return erros;
}

/** Referência segura: sem vazios e sem começar com "-" (senão o git leria
 *  como opção, e nada aqui monta string de shell — só argumentos soltos). */
function refSegura(ref: unknown) {
  return typeof ref === 'string' && ref.trim() !== '' && !ref.startsWith('-');
}

/**
 * Valida TODOS os commits do intervalo `de..ate` (padrão de `ate`: HEAD).
 * Devolve { total, invalidos: [{ hash, erros }] } ou { erro } quando o
 * intervalo nem pode ser lido.
 */
type Intervalo =
  | { erro: string }
  | { erro?: undefined; total: number; invalidos: { hash: string; erros: string[] }[] };

function validarIntervalo(de: string, ate: string, config: Config): Intervalo {
  if (!refSegura(de) || !refSegura(ate)) {
    return { erro: 'Referência inválida: --from/--to não podem começar com "-".' };
  }

  let saida;
  try {
    // Argumentos separados, sem montar string de shell.
    saida = execFileSync('git', ['log', '--reverse', '--format=%h%x00%B%x1e', `${de}..${ate}`], {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (falha) {
    const erro = falha as ErroComando;
    const motivo = String(erro.stderr || erro.message || erro).trim().split('\n')[0];
    return { erro: `Não consegui ler o intervalo ${de}..${ate}: ${motivo}` };
  }

  const invalidos: { hash: string; erros: string[] }[] = [];
  let total = 0;
  for (const bloco of saida.split('\x1e')) {
    const conteudo = bloco.replace(/^\n/, '').trim();
    if (!conteudo) continue;
    const corte = conteudo.indexOf('\0');
    if (corte < 0) continue;
    total += 1;
    const hash = conteudo.slice(0, corte);
    const mensagem = conteudo.slice(corte + 1).trim();
    const erros = validarMensagem(mensagem, config);
    if (erros.length > 0) invalidos.push({ hash, erros });
  }

  return { total, invalidos };
}

export function comandoLint() {
  const cmd = new Command('lint');
  cmd
    .description('Valida uma mensagem de commit no padrão Conventional Commits.')
    .argument('[mensagem]', 'mensagem a validar (se omitido, valida o último commit)')
    .option('--from <ref>', 'ref inicial para intervalo')
    .option('--to <ref>', 'ref final para intervalo (padrão HEAD)')
    .action((mensagem, opcoes) => {
      const config = carregarConfig();

      // Intervalo: confere todos os commits de --from..--to.
      if (opcoes.from !== undefined || opcoes.to !== undefined) {
        if (!opcoes.from) {
          console.error(chalk.red('✖ Informe --from para validar um intervalo (--to é opcional, padrão HEAD).'));
          process.exitCode = 1;
          return;
        }
        const resultado = validarIntervalo(opcoes.from, opcoes.to || 'HEAD', config);
        if (resultado.erro !== undefined) {
          console.error(chalk.red(`✖ ${resultado.erro}`));
          process.exitCode = 1;
          return;
        }
        const intervalo = `${opcoes.from}..${opcoes.to || 'HEAD'}`;
        if (resultado.invalidos.length === 0) {
          console.log(chalk.green(`✔ ${resultado.total} mensagem(ns) válida(s) no intervalo ${intervalo}.`));
          return;
        }
        console.error(
          chalk.red(`✖ ${resultado.invalidos.length} de ${resultado.total} commit(s) com mensagem inválida no intervalo ${intervalo}:`),
        );
        for (const { hash, erros } of resultado.invalidos) {
          console.error(chalk.red(`  ${hash}`));
          for (const erro of erros) console.error(chalk.red(`    - ${erro}`));
        }
        console.error(chalk.yellow('Dica: use `tipo(escopo): descrição` com até 72 caracteres.'));
        process.exitCode = 1;
        return;
      }

      let texto = mensagem || '';

      if (!texto) {
        texto = obterMensagemUltimoCommit();
      }

      if (!texto) {
        console.error(chalk.red('✖ Nenhuma mensagem encontrada. Passe uma mensagem ou use --from/--to.'));
        process.exitCode = 1;
        return;
      }

      const erros = validarMensagem(texto, config);

      if (erros.length === 0) {
        console.log(chalk.green('✔ Mensagem válida.'));
      } else {
        console.error(chalk.red('✖ Mensagem inválida:'));
        for (const e of erros) console.error(chalk.red('  - ' + e));
        console.error(chalk.yellow('Dica: use `tipo(escopo): descrição` com até 72 caracteres.'));
        process.exitCode = 1;
      }
    });

  return cmd;
}
