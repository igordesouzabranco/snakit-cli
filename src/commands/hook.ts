// src/commands/hook.js
// Instala/remove/verifica o hook prepare-commit-msg.

import { Command } from 'commander';
import { existsSync, readFileSync, writeFileSync, copyFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import chalk from 'chalk';
import { temIdentidade } from '../utils/git.js';

const HOOK_FILE = '.git/hooks/prepare-commit-msg';
const BACKUP = '.git/hooks/prepare-commit-msg.snakit-backup';

/** O hook só prepara a mensagem; o `git commit` de quem usa precisa de
 *  identidade — avisamos quando ela não existe. */
function avisarSemIdentidade() {
  if (temIdentidade(process.cwd())) return;
  console.log(
    chalk.yellow(
      '• Identidade do git não configurada: configure com `git config --global user.name "Seu Nome"` ' +
        'e `git config --global user.email "voce@exemplo.com"`.',
    ),
  );
}

/**
 * Corpo do hook prepare-commit-msg.
 *
 * Regras do script gerado:
 * - $2 diz de onde veio a mensagem. Para -m/-F (`message`), merge, squash e
 *   amend/-c/-C (`commit…`) o git já cuidou da mensagem: sai sem tocar;
 * - só grava a saída de `commit --porcelain`, que é SÓ a mensagem (sem
 *   "Dry-run:" nem "(sugestão por ...)");
 * - mantém os comentários que o git escreveu no arquivo e acrescenta a
 *   mensagem depois deles.
 */
export function hookContent(modo = 'local') {
  const iaFlag = modo === 'ai' ? '--ai' : '';
  return `#!/bin/sh
# Snakit hook (instalado por snakit hook install)
# Modo: ${modo}

msgFile="$1"
src="$2"

# Mensagem que o próprio git/usuário já montou: -m/-F, merge, squash ou
# amend (-c/-C). O git informa a origem em $2 — nesses casos não mexemos.
case "$src" in
  message|merge|squash|commit*) exit 0 ;;
esac

command -v snakit >/dev/null 2>&1 || exit 0

# --porcelain devolve SÓ a mensagem; erros (ex.: stage vazio) vão pro lixo.
msg=$(snakit commit --dry-run --yes ${iaFlag} --porcelain 2>/dev/null) || exit 0
[ -n "$msg" ] || exit 0

# Preserva os comentários do git e grava só a mensagem depois deles.
tmp="$msgFile.snakit"
grep '^#' "$msgFile" > "$tmp" 2>/dev/null || true
printf '\\n%s\\n' "$msg" >> "$tmp"
mv "$tmp" "$msgFile"
`;
}

export function comandoHook() {
  const cmd = new Command('hook');
  cmd.description('Gerencia o hook prepare-commit-msg do git.')

  cmd
    .command('install')
    .description('Instala o hook prepare-commit-msg')
    .option('--ai', 'instala com opção --ai habilitada')
    .action((opcoes) => {
      const hookPath = path.resolve(process.cwd(), HOOK_FILE);
      if (!existsSync(path.dirname(hookPath))) {
        console.log(chalk.yellow('• Não é um repositório git (não há .git/hooks).'));
        process.exitCode = 1;
        return;
      }
      if (existsSync(hookPath)) {
        if (!existsSync(BACKUP)) {
          renameSync(hookPath, BACKUP);
          console.log(chalk.yellow('• Hook existente movido para .git/hooks/prepare-commit-msg.snakit-backup'));
        } else {
          console.log(chalk.yellow('• Hook existente preservado; backup já existe.'));
        }
      }
      writeFileSync(hookPath, hookContent(opcoes.ai ? 'ai' : 'local'), { mode: 0o755 });
      console.log(chalk.green('✔ Hook prepare-commit-msg instalado.'));
      avisarSemIdentidade();
    });

  cmd
    .command('uninstall')
    .description('Remove o hook prepare-commit-msg')
    .action(() => {
      const hookPath = path.resolve(process.cwd(), HOOK_FILE);
      if (existsSync(hookPath)) {
        unlinkSync(hookPath);
        console.log(chalk.green('✔ Hook removido.'));
      }
      if (existsSync(BACKUP)) {
        renameSync(BACKUP, hookPath);
        console.log(chalk.green('✔ Backup restaurado para prepare-commit-msg.'));
      }
    });

  cmd
    .command('status')
    .description('Mostra o status do hook')
    .action(() => {
      const hookPath = path.resolve(process.cwd(), HOOK_FILE);
      if (existsSync(hookPath)) {
        console.log(chalk.green('✔ Hook instalado: ' + hookPath));
        const conteudo = readFileSync(hookPath, 'utf8');
        const modo = conteudo.includes('--ai') ? 'ai' : 'local';
        console.log('  Modo: ' + modo);
      } else {
        console.log(chalk.yellow('✖ Hook não instalado.'));
      }
      avisarSemIdentidade();
      if (existsSync(BACKUP)) {
        console.log(chalk.yellow('  Backup existente: ' + BACKUP));
      }
    });

  cmd.addHelpText('after', `
Exemplos:
  $ snakit hook install
  $ snakit hook install --ai
  $ snakit hook uninstall
  $ snakit hook status`);

  return cmd;
}
