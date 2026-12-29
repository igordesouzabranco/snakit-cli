// src/utils/config.js
// Lê o arquivo `.snakitrc.json` da pasta onde a CLI foi rodada.
//
// A configuração é OPCIONAL: sem arquivo, tudo funciona com os padrões.
// Com arquivo quebrado, avisamos e continuamos com os padrões — nunca
// derrubamos a CLI por causa de config.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { IDIOMAS_SUPORTADOS } from './rules.js';
import { emailValido } from './git.js';
import { mensagemDeErro } from './erros.js';

export const ARQUIVO_CONFIG = '.snakitrc.json';

export interface Identidade {
  nome: string;
  email: string;
}

export interface TemplateExtra {
  valor: string;
  nome: string;
  descricao?: string;
  pasta: string;
}

export interface Config {
  idioma: string;
  useAi: boolean;
  templatesExtras: TemplateExtra[];
  identidade: Identidade | null;
  dir: string;
  arquivo: string | null;
  aviso: string | null;
  tiposPermitidos?: string[];
  escoposPermitidos?: string[];
  tamanhoMaximoAssunto?: number;
}

const PADRAO: Pick<Config, 'idioma' | 'useAi' | 'templatesExtras' | 'identidade'> = {
  idioma: 'pt-BR',
  useAi: false,
  templatesExtras: [],
  identidade: null,
};

function ehTemplateValido(item: any): item is TemplateExtra {
  return (
    item !== null &&
    typeof item === 'object' &&
    typeof item.valor === 'string' &&
    item.valor.trim() !== '' &&
    typeof item.nome === 'string' &&
    typeof item.pasta === 'string' &&
    item.pasta.trim() !== ''
  );
}

/**
 * Devolve { idioma, useAi, templatesExtras, dir, arquivo, aviso }.
 * `aviso` é uma string quando algo no arquivo estava errado (ou null).
 */
export function carregarConfig(dir = process.cwd()): Config {
  const arquivo = path.join(dir, ARQUIVO_CONFIG);
  const base: Config = { ...PADRAO, dir, arquivo: null, aviso: null };

  if (!existsSync(arquivo)) return base;

  let bruto;
  try {
    bruto = JSON.parse(readFileSync(arquivo, 'utf8'));
  } catch (erro) {
    return {
      ...base,
      arquivo,
      aviso: `${ARQUIVO_CONFIG} não é um JSON válido (${mensagemDeErro(erro)}). Usando os padrões.`,
    };
  }

  if (bruto === null || typeof bruto !== 'object' || Array.isArray(bruto)) {
    return {
      ...base,
      arquivo,
      aviso: `${ARQUIVO_CONFIG} precisa conter um objeto JSON. Usando os padrões.`,
    };
  }

  const config: Config = { ...base, arquivo };

  if (typeof bruto.idioma === 'string' && bruto.idioma.trim() !== '') {
    config.idioma = bruto.idioma.trim();
  }
  if (!IDIOMAS_SUPORTADOS.includes(config.idioma)) {
    config.aviso =
      `Idioma "${config.idioma}" não é suportado (use ${IDIOMAS_SUPORTADOS.join(' ou ')}). Voltando para pt-BR.`;
    config.idioma = 'pt-BR';
  }

  if (typeof bruto.useAi === 'boolean') {
    config.useAi = bruto.useAi;
  }

  if (Array.isArray(bruto.templatesExtras)) {
    config.templatesExtras = bruto.templatesExtras.filter(ehTemplateValido);
    const rejeitados = bruto.templatesExtras.length - config.templatesExtras.length;
    if (rejeitados > 0) {
      config.aviso = `${rejeitados} item(ns) de "templatesExtras" estão incompletos e foram ignorados.`;
    }
  }

  // identidade de commit de emergência: só avisa, nunca derruba a CLI.
  if ('identidade' in bruto) {
    const id = bruto.identidade;
    const valida =
      id !== null &&
      typeof id === 'object' &&
      !Array.isArray(id) &&
      typeof id.nome === 'string' &&
      id.nome.trim() !== '' &&
      emailValido(id.email);
    if (valida) {
      config.identidade = { nome: id.nome.trim(), email: id.email.trim() };
    } else {
      config.aviso =
        'Chave "identidade" inválida (esperado { "nome": "...", "email": "..." }). Ignorada.';
    }
  }

  return config;
}
