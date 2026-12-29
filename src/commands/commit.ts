// src/commands/commit.js
// `snakit commit` — lê o stage, sugere uma mensagem e só commita depois
// que a pessoa confirmar.
//
// Duas fontes de sugestão:
// - regras locais (padrão): rápido, grátis, offline.
// - `--ai`: opcional, chama a API da Anthropic e exige ANTHROPIC_API_KEY.

import { Command } from 'commander';
import chalk from 'chalk';
import inquirer from 'inquirer';
import {
  isGitInstalled,
  isGitRepo,
  getStagedFiles,
  getStagedDiff,
  getCurrentBranch,
  commit,
  add,
  push,
} from '../utils/git.js';
import { gerarSugestao } from '../utils/rules.js';
import { carregarConfig, type Config } from '../utils/config.js';
import { mensagemDeErro } from '../utils/erros.js';
import { garantirIdentidade } from '../utils/identidade.js';
import {
  obterChave,
  filtrarDiff,
  truncarDiff,
  gerarMensagemComIA,
  ehMensagemValida,
  limparResposta,
} from '../utils/ai.js';

interface OpcoesCommit {
  all?: boolean;
  push?: boolean;
  type?: string;
  scope?: string;
  message?: string;
  break?: boolean;
  dryRun?: boolean;
  porcelain?: boolean;
  yes?: boolean;
  ai?: boolean;
  allowSend?: boolean;
}

/** Mensagens de erro claras: dizem o problema E o próximo passo. */
function erroDoGit(erro: unknown) {
  const texto = mensagemDeErro(erro);
  if (/not recognized|não é reconhecido|command not found/i.test(texto)) {
    return 'Git não está instalado (ou não está no PATH). Instale em git-scm.com e tente de novo.';
  }
  if (/not a git repository|não é um repositório/i.test(texto)) {
    return 'Esta pasta não é um repositório git. Rode `git init` primeiro.';
  }
  return texto;
}

/**
 * Aviso informativo da CLI. Com `--porcelain` ele vai para o stderr: assim a
 * saída no stdout fica sendo SÓ a mensagem, que é o que o hook do git captura.
 */
function informar(opcoes: OpcoesCommit | undefined, ...textos: unknown[]) {
  if (opcoes?.porcelain) console.error(...textos);
  else console.log(...textos);
}

function falhar(mensagem: string) {
  console.error(chalk.red(`✖ ${mensagem}`));
  process.exitCode = 1;
}

/**
 * Toda a etapa opcional da IA. Devolve a mensagem ou null — e null significa
 * "cai para as regras locais", nunca um erro fatal.
 */
async function gerarComIA(branch: string, opcoes: OpcoesCommit, config: Config) {
  if (!obterChave()) {
    informar(opcoes, chalk.yellow('• --ai ignorado: a variável ANTHROPIC_API_KEY não está definida.'));
    informar(opcoes, chalk.gray('  Usando as regras locais (grátis e offline).'));
    return null;
  }

  const { diff, removidos } = filtrarDiff(getStagedDiff());
  if (removidos.length > 0) {
    const mostra = removidos.slice(0, 4).join(', ');
    const fim = removidos.length > 4 ? '…' : '';
    informar(opcoes, chalk.gray(`  ${removidos.length} arquivo(s) fora do envio: ${mostra}${fim}`));
  }

  const { texto, truncado } = truncarDiff(diff);
  if (truncado) informar(opcoes, chalk.yellow('  Diff acima de 15 mil caracteres: truncado antes do envio.'));
  if (!texto.trim()) {
    informar(opcoes, chalk.yellow('  Nada sobrou depois da filtragem. Usando as regras locais.'));
    return null;
  }

  // Avisar ANTES de enviar, sempre — exceto quando quem mandou foi --allow-send.
  if (!opcoes.allowSend) {
    informar(opcoes, '');
    informar(opcoes, chalk.yellow('⚠ O diff vai ser enviado para uma API externa (api.anthropic.com).'));
    informar(opcoes, chalk.gray('  Chaves, lockfiles e binários já foram removidos do conteúdo.'));
    const { confirmar } = await inquirer.prompt([
      { type: 'confirm', name: 'confirmar', message: 'Pode enviar o diff?', default: false },
    ]);
    if (!confirmar) {
      informar(opcoes, chalk.yellow('• Envio recusado. Usando as regras locais.'));
      return null;
    }
  }

  try {
    const resposta = limparResposta(
      await gerarMensagemComIA({ branch, diff: texto, idioma: config.idioma }),
    );
    if (!ehMensagemValida(resposta)) {
      informar(opcoes, chalk.yellow('• A IA devolveu uma mensagem fora do padrão. Usando as regras locais.'));
      return null;
    }
    return resposta;
  } catch (erro) {
    // Nunca imprimimos variáveis de ambiente aqui: só a mensagem do erro.
    informar(opcoes, chalk.yellow(`• IA indisponível: ${mensagemDeErro(erro)}. Usando as regras locais.`));
    return null;
  }
}

/** Marca o assunto como breaking change: `tipo(escopo): x` → `tipo(escopo)!: x`. */
function marcarBreaking(assunto: string) {
  return assunto.replace(/^([a-z]+)(\([^)]*\))?!?: /, '$1$2!: ');
}

/** Descrição da primeira linha: tudo depois de ": " (ou a linha inteira). */
function descricaoDoAssunto(mensagem: string) {
  const assunto = String(mensagem).split('\n')[0].trim();
  const corte = assunto.indexOf(': ');
  return corte >= 0 ? assunto.slice(corte + 2).trim() : assunto;
}

/** Rodapé `BREAKING CHANGE:` separado por linha em branco (Conventional
 *  Commits). Se a mensagem já tem o rodapé, não duplica. */
function adicionarRodapeBreaking(mensagem: string, texto: string) {
  if (/^BREAKING CHANGE:/m.test(mensagem)) return mensagem;
  const base = mensagem.replace(/\s+$/, '');
  return `${base}\n\nBREAKING CHANGE: ${texto}`;
}

export function montarMensagemComOpcoes(sugestao: string, opcoes: OpcoesCommit) {
  let tipo = opcoes.type || sugestao.split(':')[0].split('(')[0];
  let scope = opcoes.scope || '';
  let desc = sugestao.split(': ')[1] || '';
  if (opcoes.scope) scope = opcoes.scope;
  else if (sugestao.includes('(')) {
    const match = sugestao.match(/\(([^)]+)\):/);
    if (match && !opcoes.scope) scope = match[1];
  }
  if (opcoes.message) {
    // -m pode trazer assunto e corpo: marcamos só o assunto e mantemos o
    // resto da mensagem intacto.
    const linhas = String(opcoes.message).split('\n');
    if (opcoes.break) linhas[0] = marcarBreaking(linhas[0]);
    const msg = linhas.join('\n');
    if (opcoes.break) return adicionarRodapeBreaking(msg, descricaoDoAssunto(msg));
    return msg;
  }
  const marcador = opcoes.break ? '!' : '';
  let msg = scope ? `${tipo}(${scope})${marcador}: ${desc}` : `${tipo}${marcador}: ${desc}`;
  if (opcoes.break) msg = adicionarRodapeBreaking(msg, desc || 'mudança de API');
  return msg;
}

async function escolherAcao(mensagemSugerida: string): Promise<string | null> {
  console.log('');
  console.log(chalk.bold('Mensagem sugerida:'));
  console.log(`  ${chalk.cyan(mensagemSugerida)}`);
  console.log('');

  const { acao } = await inquirer.prompt([
    {
      type: 'list',
      name: 'acao',
      message: 'O que você quer fazer?',
      choices: [
        { name: 'Aceitar e commitar', value: 'aceitar' },
        { name: 'Editar a mensagem', value: 'editar' },
        { name: 'Cancelar', value: 'cancelar' },
      ],
    },
  ]);

  if (acao === 'cancelar') return null;
  if (acao === 'aceitar') return mensagemSugerida;

  // Editamos só a primeira linha (o assunto); um eventual corpo é mantido.
  const [assunto, ...corpo] = mensagemSugerida.split('\n');
  const { mensagem } = await inquirer.prompt([
    {
      type: 'input',
      name: 'mensagem',
      message: 'Edite o assunto do commit:',
      default: assunto,
      validate: (valor: string) => (valor.trim() ? true : 'A mensagem não pode ficar vazia.'),
    },
  ]);
  return [mensagem.trim(), ...corpo].join('\n');
}

export function comandoCommit() {
  const comando = new Command('commit');

  comando
    .description('Analisa o git diff --staged e sugere uma mensagem de commit.')
    .option('--all', 'roda git add -A antes de sugerir a mensagem')
    .option('--push', 'faz git push depois do commit, se houver upstream')
    .option('--type <tipo>', 'sobrescreve o tipo da mensagem')
    .option('--scope <escopo>', 'sobrescreve o escopo da mensagem')
    .option('-m, --message <texto>', 'sobrescreve a mensagem completa (assunto e corpo)')
    .option('--break', 'marca como breaking change (adiciona BREAKING CHANGE no rodapé)')
    .option('--dry-run', 'só mostra a mensagem, não commita')
    .option('--porcelain', 'imprime só a mensagem, sem avisos (para scripts e hooks)')
    .option('--yes', 'aceita a sugestão sem perguntar')
    .option('--ai', 'usa a IA para gerar a mensagem (precisa de ANTHROPIC_API_KEY)')
    .option('--allow-send', 'autoriza o envio do diff para a API (não autoriza com --yes)')
    .addHelpText(
      'after',
      `
Exemplos:
  $ snakit commit --dry-run   só mostra a sugestão, não commita
  $ snakit commit --yes       aceita a sugestão e commita na hora
  $ snakit commit --ai        sugere pela IA (grátis para as regras locais)`,
    )
    .action(async (opcoes: OpcoesCommit) => {
      try {
        const config = carregarConfig();
        if (config.aviso) informar(opcoes, chalk.yellow(`• ${config.aviso}`));

        if (!isGitInstalled()) {
          return falhar('Git não está instalado (ou não está no PATH). Instale em git-scm.com.');
        }
        if (!isGitRepo()) {
          return falhar('Esta pasta não é um repositório git. Rode `git init` primeiro.');
        }

        if (opcoes.all) {
          informar(opcoes, chalk.yellow('• `git add -A` executado.' ));
          add();
        }

        let arquivos = getStagedFiles();
        if (opcoes.all && arquivos.length === 0) {
          // Se --all ainda não adicionou nada (ex: nada mudou), avisa, mas não quebra.
          informar(opcoes, chalk.yellow('• `git add -A` não adicionou arquivos novos.'));
        }
        if (arquivos.length === 0 && !opcoes.all) {
          return falhar(
            'Nada encontrado no stage. Rode `git add <arquivos>` ou `snakit commit --all`.',
          );
        }

        const branch = getCurrentBranch();

        let mensagem: string | null = null;
        let origem = 'regras locais';

        // --ai liga a IA; .snakitrc.json {"useAi": true} também liga.
        const usarIA = opcoes.ai || config.useAi;
        if (usarIA) {
          const gerada = await gerarComIA(branch, opcoes, config);
          if (gerada) {
            mensagem = gerada;
            origem = 'IA';
          }
        }

        if (!mensagem) mensagem = gerarSugestao(arquivos, branch, config.idioma).message;

        // Aplicar sobrescritas e opções
        if (opcoes.type || opcoes.scope || opcoes.message || opcoes.break) {
          mensagem = montarMensagemComOpcoes(mensagem, opcoes);
        }

        // --dry-run mostra a sugestão decorada; --porcelain imprime SÓ a
        // mensagem no stdout (é o que o hook do git grava no arquivo).
        if (opcoes.dryRun || opcoes.porcelain) {
          if (opcoes.porcelain) {
            process.stdout.write(`${mensagem}\n`);
          } else {
            console.log(chalk.yellow('Dry-run: nada foi commitado.'));
            console.log(`  ${chalk.cyan(mensagem)}`);
            console.log(chalk.gray(`  (sugestão por ${origem})`));
          }
          return;
        }

        console.log(chalk.gray(`Sugestão por ${origem}.`));

        // Com --yes pulamos o menu e usamos a sugestão direto.
        const mensagemFinal = opcoes.yes ? mensagem : await escolherAcao(mensagem);

        if (mensagemFinal === null) {
          console.log(chalk.yellow('Commit cancelado.'));
          return;
        }

        // Identidade garantida ANTES de commitar (pergunta, usa a
        // temporária ou a do .snakitrc.json — nunca grava no global).
        const garantia = await garantirIdentidade(process.cwd(), {
          config,
          yes: opcoes.yes,
        });
        if (garantia.modo === 'cancelada') {
          console.log(chalk.yellow('Commit cancelado: identidade do git não configurada.'));
          return;
        }

        commit(mensagemFinal, process.cwd(), {
          identidade: garantia.temporaria ? garantia.identidade : null,
        });
        console.log(chalk.green(`✔ Commit criado: ${mensagemFinal}`));

        if (opcoes.push) {
          const ok = push();
          if (ok) console.log(chalk.green('✔ Push realizado.'));
          else console.log(chalk.yellow('• Push não realizado: sem upstream configurado. Configure com `git push -u origin <branch>`'));
        }
      } catch (erro) {
        falhar(erroDoGit(erro));
      }
    });

  return comando;
}
