// src/commands/new.js
// `snakit new <nome>` — cria uma pasta nova a partir de um template.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { Command } from 'commander';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { isGitInstalled, init, add, commit, ehErroIdentidade } from '../utils/git.js';
import { garantirIdentidade } from '../utils/identidade.js';
import { validarNomeProjeto, listarTemplates, copiarTemplate, substituirPlaceholders, type Template } from '../utils/files.js';
import { mensagemDeErro } from '../utils/erros.js';
import { montarMensagem } from '../utils/rules.js';
import { carregarConfig } from '../utils/config.js';

function falhar(mensagem: string) {
  console.error(chalk.red(`✖ ${mensagem}`));
  process.exitCode = 1;
}

/** Roda `npm install` mostrando a saída na tela. Falha não derruba o
 *  scaffold, mas sai com código 1 — erro é erro. */
function instalarDependencias(destino: string, pm = 'npm') {
  const comando = pm === 'npm' ? 'npm install' : `${pm} install`;
  try {
    execSync(comando, { cwd: destino, stdio: 'inherit' });
    return true;
  } catch {
    console.error(chalk.red('✖ `' + comando + '` falhou. Rode manualmente dentro da pasta.'));
    process.exitCode = 1;
    return false;
  }
}

function mostrarProximosPassos(nome: string, instalou: boolean, pm = 'npm', template: Template | null = null) {
  console.log('');
  console.log(chalk.bold('Próximos passos:'));
  console.log(`  cd ${nome}`);
  if (template?.proximosPassos) {
    for (const comando of template.proximosPassos) console.log(`  ${comando}`);
    return;
  }
  if (!instalou) console.log(`  ${pm} install`);
  console.log(`  ${pm} start`);
}

export function comandoNew() {
  const comando = new Command('new');

  comando
    .argument('<nome>', 'nome da pasta do projeto')
    .description('Cria um projeto novo a partir de um template.')
    .option('--template <nome>', 'template a usar (pula o menu)')
    .option('--yes', 'usa padrões, sem prompts interativos')
    .option('--pm <npm|pnpm|yarn|bun>', 'gerenciador de pacotes (padrão: detectar pelo user agent)')
    .option('--ts', 'usa TypeScript quando o template suportar')
    .option('--no-install', 'não roda npm install')
    .option('--no-git', 'não roda git init nem o primeiro commit')
    .addHelpText(
      'after',
      `
Exemplos:
  $ snakit new minha-loja                          pergunta o template e instala tudo
  $ snakit new minha-loja --no-install             só monta a estrutura
  $ snakit new minha-loja --no-install --no-git    só monta a estrutura, sem git`,
    )
    .action(async (nome, opcoes) => {
      try {
        const config = carregarConfig();
        if (config.aviso) console.log(chalk.yellow(`• ${config.aviso}`));

        const validacao = validarNomeProjeto(nome);
        if (!validacao.ok) return falhar(validacao.erro);

        const destino = path.resolve(process.cwd(), validacao.nome);
        if (existsSync(destino)) {
          return falhar(`A pasta "${destino}" já existe. Escolha outro nome ou apague a pasta.`);
        }

        const templates = listarTemplates(config);
        if (templates.length === 0) return falhar('Nenhum template encontrado em src/templates/.');

        let escolhido: Template;
        if (opcoes.template) {
          const extra = templates.find((t) => t.valor === opcoes.template);
          if (!extra) return falhar('Template "' + opcoes.template + '" não encontrado.');
          escolhido = extra;
        } else if (!opcoes.yes) {
          const { escolhido: esc } = await inquirer.prompt([
            {
              type: 'list',
              name: 'escolhido',
              message: 'Qual template você quer usar?',
              choices: templates.map((t) => ({ name: `${t.nome} — ${t.descricao}`, value: t })),
            },
          ]);
          escolhido = esc;
        } else {
          escolhido = templates[0];
        }

        copiarTemplate(escolhido.valor, destino, config);
        // nome_pacote: o nome com - e . virando _ (pastas e imports de Python).
        const nomePacote = validacao.nome.replace(/[-.]/g, '_');
        const alterados = substituirPlaceholders(destino, {
          nome: validacao.nome,
          nome_pacote: nomePacote,
        });
        console.log(
          chalk.green(`✔ Projeto "${validacao.nome}" criado com o template ${escolhido.nome} (${alterados} arquivos ajustados).`),
        );

        // Ordem do enunciado: git init -> npm install -> primeiro commit.
        const usarGit = opcoes.git && isGitInstalled();
        if (opcoes.git && !usarGit) {
          console.log(chalk.yellow('• Git não encontrado: pulando git init e primeiro commit.'));
        }
        if (usarGit) init(destino);

        const pm = opcoes.pm || (process.env.npm_config_user_agent || '').match(/npm|pnpm|yarn|bun/i)?.[0]?.toLowerCase() || 'npm';
        // Templates Python (passoInstalacao 'nenhum') não rodam npm install.
        const usaNpm = escolhido.passoInstalacao !== 'nenhum';
        const instalou = usaNpm && opcoes.install ? instalarDependencias(destino, pm) : false;
        if (!usaNpm) {
          console.log(chalk.yellow('• Template sem npm: as dependências são instaladas com pip (ver README do projeto).'));
        } else if (!opcoes.install) {
          console.log(chalk.yellow('• `npm install` pulado (--no-install).'));
        }

        if (usarGit) {
          add(destino);
          const mensagem = montarMensagem({
            type: 'chore',
            scope: '',
            description: `estrutura inicial ${escolhido.nome}`,
          });
          const garantia = await garantirIdentidade(destino, {
            config,
            yes: opcoes.yes,
          });
          if (garantia.modo === 'cancelada') {
            // O projeto existe e o stage está pronto: só falta o commit.
            console.log(
              chalk.yellow(
                'Projeto criado, mas o primeiro commit não foi feito: identidade do git não configurada. ' +
                  'Rode `git add -A && git commit` depois de configurar o git.',
              ),
            );
          } else {
            try {
              commit(mensagem, destino, {
                identidade: garantia.temporaria ? garantia.identidade : null,
              });
              console.log(chalk.green(`✔ Primeiro commit: ${mensagem}`));
            } catch (erro) {
              console.log(
                chalk.yellow(
                  `Projeto criado, mas o primeiro commit não foi feito: ${mensagemDeErro(erro)}. ` +
                    'Rode `git add -A && git commit` depois de configurar o git.',
                ),
              );
              // Só a identidade faltando não é fatal (o projeto está pronto);
              // qualquer outro problema (gpg, hook, disco) sai com código 1.
              if (!ehErroIdentidade(erro)) process.exitCode = 1;
            }
          }
        }

        mostrarProximosPassos(validacao.nome, opcoes.install && instalou, pm, escolhido);
      } catch (erro) {
        falhar(mensagemDeErro(erro));
      }
    });

  return comando;
}
