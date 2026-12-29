import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync, renameSync, openSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RAIZ_PACOTE } from './root.js';

interface TemplateExtra {
  valor: string;
  nome: string;
  descricao?: string;
  pasta: string;
}

interface Config {
  templatesExtras?: TemplateExtra[];
  dir?: string;
}

interface Template {
  valor: string;
  nome: string;
  descricao: string;
  pasta?: string;
  passoInstalacao?: 'npm' | 'nenhum';
  proximosPassos?: string[];
}

type Validacao = { ok: true; nome: string } | { ok: false; erro: string };
type Dados = Record<string, unknown>;

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_TEMPLATES = path.join(RAIZ_PACOTE, 'src', 'templates');

const EXTENSOES_DE_TEXTO = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
  '.json', '.md', '.html', '.css', '.txt',
  '.yml', '.yaml', '.env', '.example',
  '.py', '.toml', '.cfg', '.ini', '.sh', '.sql', '.gitignore',
]);

const EXTENSOES_BINARIAS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.avif',
  '.pdf', '.zip', '.gz', '.tar', '.exe', '.dll', '.so', '.wasm',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.mp3', '.mp4', '.mov',
]);

const NOME_VALIDO = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function validarNomeProjeto(nome: unknown): Validacao {
  const nomeLimpo = String(nome ?? '').trim();

  if (!nomeLimpo) return { ok: false, erro: 'O nome do projeto não pode ficar vazio.' };
  if (/\s/.test(nomeLimpo)) return { ok: false, erro: 'O nome não pode conter espaços.' };
  if (nomeLimpo.startsWith('.') || nomeLimpo.startsWith('-')) {
    return { ok: false, erro: 'O nome não pode começar com ponto ou hífen.' };
  }
  if (!NOME_VALIDO.test(nomeLimpo)) {
    return {
      ok: false,
      erro: 'Use só letras, números, ponto, hífen e sublinhado (sem acentos ou espaços).',
    };
  }
  return { ok: true, nome: nomeLimpo };
}

const CATALOGO: Template[] = [
  { valor: 'express-mvc', nome: 'Express MVC', descricao: 'Express com estrutura MVC (controllers/, models/, routes/)', passoInstalacao: 'npm' },
  { valor: 'express-ts', nome: 'Express + TypeScript', descricao: 'Express MVC com TypeScript (ts-node, tsc)', passoInstalacao: 'npm' },
  { valor: 'react', nome: 'React', descricao: 'React mínimo com Vite', passoInstalacao: 'npm' },
  { valor: 'react-ts', nome: 'React + TypeScript', descricao: 'React com Vite e TypeScript', passoInstalacao: 'npm' },
  { valor: 'node-puro', nome: 'Node puro', descricao: 'Node.js puro (index.js + package.json)', passoInstalacao: 'npm' },
  {
    valor: 'fastapi',
    nome: 'FastAPI',
    descricao: 'API Python com FastAPI',
    passoInstalacao: 'nenhum',
    proximosPassos: ['pip install -r requirements.txt', 'uvicorn app.main:app --reload'],
  },
  {
    valor: 'django',
    nome: 'Django',
    descricao: 'Projeto Django mínimo que roda',
    passoInstalacao: 'nenhum',
    proximosPassos: ['pip install -r requirements.txt', 'python manage.py runserver'],
  },
  { valor: 'cli-node', nome: 'CLI Node', descricao: 'CLI em Node.js com Commander e teste', passoInstalacao: 'npm' },
  { valor: 'lib-npm', nome: 'Lib npm', descricao: 'Biblioteca npm (ESM, exports, teste)', passoInstalacao: 'npm' },
];

/**
 * Lista os templates disponíveis: os embutidos em src/templates/ + os que o
 * `.snakitrc.json` declarar em "templatesExtras".
 * Devolve [{ valor, nome, descricao, pasta? }].
 */
export function listarTemplates(config: Config = {}): Template[] {
  const pastas = new Set(
    readdirSync(RAIZ_TEMPLATES, { withFileTypes: true })
      .filter((item) => item.isDirectory())
      .map((item) => item.name),
  );

  const embutidos = CATALOGO.filter((item) => pastas.has(item.valor));

  const extras = (config.templatesExtras ?? []).map((item) => ({
    valor: item.valor,
    nome: item.nome,
    descricao: item.descricao ?? item.valor,
    pasta: item.pasta,
  }));

  return [...embutidos, ...extras];
}

/**
 * Copia a pasta do template para o destino.
 * `cpSync` com `recursive: true` é o "arrasta e solta" do Node: copia a
 * árvore inteira de arquivos e subpastas.
 * Template extra aceita caminho absoluto ou relativo à pasta de trabalho.
 */
export function copiarTemplate(template: string, destino: string, config: Config = {}): void {
  const extra = (config.templatesExtras ?? []).find((item) => item.valor === template);
  const origem = extra
    ? path.resolve(config.dir ?? process.cwd(), extra.pasta)
    : path.join(RAIZ_TEMPLATES, template);

  if (!existsSync(origem)) {
    throw new Error(
      extra
        ? `Template extra "${template}" não existe em: ${origem}`
        : `Template não encontrado: ${template}`,
    );
  }
  if (existsSync(destino)) {
    throw new Error(`A pasta "${destino}" já existe. Escolha outro nome ou apague a pasta.`);
  }

  cpSync(origem, destino, { recursive: true });

  // Renomear arquivos que começam com _ para . (npm ignora .gitignore no publish).
  // Só um underscore no início: __init__.py não é placeholder de dotfile.
  function renomearRecursivo(dir: string): void {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const caminho = path.join(dir, item.name);
      if (item.isDirectory()) {
        renomearRecursivo(caminho);
      } else if (item.name.startsWith('_') && !item.name.startsWith('__')) {
        renameSync(caminho, path.join(dir, '.' + item.name.slice(1)));
      }
    }
  }
  renomearRecursivo(destino);
}

/** Lê os primeiros 8 KB e procura byte nulo: se houver, é binário. */
function ehTexto(caminho: string): boolean {
  let descritor;
  try {
    descritor = openSync(caminho, 'r');
    const buffer = Buffer.alloc(8192);
    const lidos = readSync(descritor, buffer, 0, 8192, 0);
    return !buffer.subarray(0, lidos).includes(0);
  } catch {
    return false;
  } finally {
    if (descritor !== undefined) closeSync(descritor);
  }
}

/** Caminha pela pasta devolvendo os arquivos de texto.
 *  Extensão conhecida (texto ou binária) decide direto; o resto é sniffado. */
function listarArquivosDeTexto(dir: string): string[] {
  const encontrados = [];

  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const caminho = path.join(dir, item.name);
    if (item.isDirectory()) {
      encontrados.push(...listarArquivosDeTexto(caminho));
      continue;
    }
    const extensao = path.extname(item.name).toLowerCase();
    if (EXTENSOES_DE_TEXTO.has(extensao)) {
      encontrados.push(caminho);
    } else if (!EXTENSOES_BINARIAS.has(extensao) && ehTexto(caminho)) {
      encontrados.push(caminho);
    }
  }

  return encontrados;
}

/** Renomeia pastas cujo nome tem placeholder (ex.: {{nome_pacote}}/ → meu_app/).
 *  Entra primeiro nas subpastas para não invalidar os caminhos do nível atual. */
function renomearPastasComPlaceholder(dir: string, dados: Dados): void {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const caminho = path.join(dir, item.name);
    renomearPastasComPlaceholder(caminho, dados);
    const novoNome = item.name.replace(/\{\{(\w+)\}\}/g, (marca, chave) => {
      const valor = dados[chave];
      return valor === undefined ? marca : String(valor);
    });
    if (novoNome !== item.name) {
      renameSync(caminho, path.join(dir, novoNome));
    }
  }
}

/**
 * Troca todos os `{{chave}}` dos arquivos pelo valor correspondente.
 * Ex.: substituirPlaceholders(pasta, { nome: 'minha-loja' })
 *      transforma "{{nome}} v1" em "minha-loja v1".
 * Chave desconhecida fica intacta, para não apagar acidentalmente.
 */
export function substituirPlaceholders(dir: string, dados: Dados): number {
  let alterados = 0;

  renomearPastasComPlaceholder(dir, dados);

  for (const arquivo of listarArquivosDeTexto(dir)) {
    const texto = readFileSync(arquivo, 'utf8');
    if (!texto.includes('{{')) continue;

    const novoTexto = texto.replace(/\{\{(\w+)\}\}/g, (marca, chave) => {
      const valor = dados[chave];
      return valor === undefined ? marca : String(valor);
    });

    if (novoTexto !== texto) {
      writeFileSync(arquivo, novoTexto, 'utf8');
      alterados += 1;
    }
  }

  return alterados;
}
