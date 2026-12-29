// src/utils/ai.js
// Modo IA do `snakit commit`.
//
// Importante sobre custo/instalação:
// - Nada aqui roda por padrão. A IA SÓ é usada se você passar `--ai`.
// - `@anthropic-ai/sdk` NÃO é dependência do pacote (instalação leve).
//   Tentamos importá-lo dinamicamente; se não existir, usamos `fetch` nativo.
// - A chave vem SEMPRE da variável de ambiente ANTHROPIC_API_KEY.
//   Ela nunca é gravada em arquivo, nunca é impressa e nunca vai no log.

import { extname } from 'node:path';

interface OpcoesPrompt {
  branch?: string;
  diff: string;
  idioma?: string;
}

interface OpcoesIA extends OpcoesPrompt {
  provider?: string;
  baseUrl?: string;
}

/** Parte da resposta da API que o snakit lê. */
interface RespostaIA {
  content?: { text?: string }[];
}

const URL_API = 'https://api.anthropic.com/v1/messages';
const VERSAO_API = '2023-06-01';
const MODELO_PADRAO = 'claude-haiku-5-5'; // menor custo da família atual
const LIMITE_DIFF = 15000;
const TIMEOUT_MS = 30000;
const MAX_TOKENS = 1024;

// Padrões que NÃO podem sair da máquina: segredos, chaves e arquivos
// gigantes/inescrutíveis que só atrapalham o entendimento do modelo.
const ARQUIVOS_DE_CADEADO = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'npm-shrinkwrap.json',
  'composer.lock',
  'Gemfile.lock',
  'poetry.lock',
  'Cargo.lock',
  'go.sum',
]);

const EXTENSOES_BINARIAS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.pdf',
  '.zip', '.gz', '.tar', '.rar', '.7z',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.wav', '.avi', '.mov',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.jar', '.class',
  '.o', '.a', '.pyc', '.db', '.sqlite',
]);

const TIPOS_VALIDOS =
  'feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert';

/** Lê a chave da API. Devolve null se não estiver configurada. */
export function obterChave() {
  const chave = (process.env.ANTHROPIC_API_KEY ?? '').trim();
  return chave === '' ? null : chave;
}

/** Modelo: variável SNAKIT_MODEL, ou o padrão da casa. */
export function obterModelo() {
  return (process.env.SNAKIT_MODEL ?? '').trim() || MODELO_PADRAO;
}

/** Caminho com / sempre (no Windows o git usa /, mas defensivo p/ path.join). */
function normalizarCaminho(caminho: string) {
  return String(caminho).replace(/\\/g, '/');
}

function nomeBase(caminho: string) {
  const partes = normalizarCaminho(caminho).split('/');
  return partes[partes.length - 1];
}

/** Diz se um arquivo não pode ser enviado para a API. */
export function ehArquivoExcluido(caminho: string) {
  const normalizado = normalizarCaminho(caminho);
  const base = nomeBase(normalizado);

  if (normalizado.startsWith('node_modules/')) return true;
  if (/^\.env($|\.)/.test(base)) return true; // .env, .env.local, .env.production
  if (/\.(pem|key)$/i.test(base)) return true;
  if (ARQUIVOS_DE_CADEADO.has(base)) return true;
  return EXTENSOES_BINARIAS.has(extname(base).toLowerCase());
}

/**
 * Corta o diff em seções (uma por arquivo) e descarta as proibidas.
 * Devolve { diff, removidos } para a CLI poder avisar o usuário.
 */
export function filtrarDiff(diff: string): { diff: string; removidos: string[] } {
  if (!diff || !diff.trim()) return { diff: '', removidos: [] };

  const secoes = diff.split(/(?=^diff --git )/m);
  const mantidas: string[] = [];
  const removidos: string[] = [];

  for (const secao of secoes) {
    if (!secao.trim()) continue;

    // Cabeçalho: `diff --git a/caminho b/caminho` (o caminho novo é o b/).
    const cabecalho = secao.split('\n')[0].trim();
    const combinacao = /^diff --git a\/(.+) b\/(.+)$/.exec(cabecalho);
    const caminho = combinacao ? combinacao[2] : null;

    if (caminho && ehArquivoExcluido(caminho)) {
      removidos.push(caminho);
      continue;
    }
    mantidas.push(secao);
  }

  return { diff: mantidas.join(''), removidos };
}

/** Limita o tamanho do diff antes de mandar para a API. */
export function truncarDiff(texto: string, limite = LIMITE_DIFF) {
  if (texto.length <= limite) return { texto, truncado: false };
  return {
    texto: `${texto.slice(0, limite)}\n\n[... diff truncado pelo snakit ...]`,
    truncado: true,
  };
}

/**
 * Monta o prompt. Função pura: é ela que os testes exercitam sem gastar
 * um centavo.
 */
export function montarPrompt({ branch, diff, idioma = 'pt-BR' }: OpcoesPrompt) {
  return `Você gera mensagens de commit no padrão Conventional Commits.

Escreva UMA única mensagem de commit para o diff abaixo.

Regras obrigatórias:
- Idioma da resposta: ${idioma}.
- Imperativo na primeira linha (ex.: "adiciona", "corrige", "remove").
- Primeira linha no formato: tipo(escopo): descricao
  - tipo deve ser um de: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
  - escopo opcional: use somente quando houver uma única pasta principal alterada
  - no máximo 72 caracteres na primeira linha
- Corpo opcional: no máximo 3 linhas curtas, separado da primeira linha por uma linha em branco.
- Responda SOMENTE com a mensagem. Nada de markdown, crases ou explicações.

Branch atual: ${branch || '(desconhecida)'}

Diff dos arquivos alterados (arquivos sensíveis e inúteis já removidos):

\`\`\`diff
${diff}
\`\`\``;
}

/** Valida o formato `tipo(escopo): descricao` (escopo opcional), com o
 *  marcador `!` opcional do breaking change (`feat!: ...`). */
export function ehMensagemValida(mensagem: unknown) {
  const primeiraLinha = String(mensagem ?? '').split('\n')[0].trim();
  return new RegExp(`^(${TIPOS_VALIDOS})(\\([^)]+\\))?!?: \\S.*$`).test(primeiraLinha);
}

/** Remove cercas de código (```) que o modelo por vezes adiciona. */
export function limparResposta(texto: unknown) {
  return String(texto ?? '')
    .trim()
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/\s*```$/, '')
    .trim();
}

/**
 * Tenta usar o SDK se a pessoa tiver instalado; caso contrário usa `fetch`.
 * Nenhum dos dois caminhos expõe a chave: ela vai no corpo/na URL nunca,
 * só no cabeçalho `x-api-key`.
 */
async function carregarCliente() {
  try {
    // Nome em variável: o pacote é opcional e pode não estar instalado.
    const nomeSdk: string = '@anthropic-ai/sdk';
    const modulo = await import(nomeSdk);
    const Anthropic = modulo.default ?? modulo.Anthropic;
    return { tipo: 'sdk' as const, cliente: new Anthropic({ apiKey: obterChave(), maxRetries: 1, timeout: TIMEOUT_MS }) };
  } catch {
    return { tipo: 'fetch' as const };
  }
}

async function chamarComFetch(payload: object) {
  const resposta = await fetch(URL_API, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': obterChave() ?? '',
      'anthropic-version': VERSAO_API,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const dados: any = await resposta.json().catch(() => null);

  if (!resposta.ok) {
    const motivo = dados?.error?.message ?? `HTTP ${resposta.status}`;
    throw new Error(`a API respondeu ${resposta.status} (${motivo})`);
  }

  return extrairTexto(dados);
}

function extrairTexto(dados: RespostaIA | null) {
  const blocos = Array.isArray(dados?.content) ? dados.content : [];
  const texto = blocos.map((bloco) => bloco.text ?? '').join('').trim();
  if (!texto) throw new Error('a API devolveu uma resposta vazia');
  return texto;
}

/**
 * Chama a API e devolve o texto bruto da resposta.
 * Levanta erro em caso de falha/timeout — quem chama decide o fallback.
 */
export async function gerarMensagemComIA({ branch, diff, idioma = 'pt-BR', provider = 'anthropic', baseUrl = '' }: OpcoesIA): Promise<string> {
  const url = provider === 'ollama' ? (process.env.OLLAMA_HOST || 'http://localhost:11434') + '/api/chat' :
    provider === 'openai' ? (baseUrl || process.env.SNAKIT_BASE_URL || 'https://api.openai.com/v1/chat/completions') : URL_API;
  const chave = provider === 'anthropic' ? obterChave() : (provider === 'openai' ? (process.env.OPENAI_API_KEY ?? '').trim() : null);
  if (!chave && provider !== 'ollama') {
    throw new Error('Chave de API não configurada para provedor: ' + provider);
  }

  const payload = provider === 'ollama' ? {
    model: process.env.SNAKIT_MODEL || 'llama2',
    messages: [{ role: 'user', content: montarPrompt({ branch, diff, idioma }) }],
    stream: false,
  } : provider === 'openai' ? {
    model: process.env.SNAKIT_MODEL || 'gpt-4o-mini',
    messages: [{ role: 'user', content: montarPrompt({ branch, diff, idioma }) }],
    max_tokens: MAX_TOKENS,
  } : {
    model: obterModelo(),
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'user', content: montarPrompt({ branch, diff, idioma }) }],
  };

  if (provider === 'ollama') {
    const resposta = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const dados: any = await resposta.json();
    const texto = (dados.message?.content || dados.response || '').trim();
    return texto;
  }

  if (provider === 'openai') {
    const resposta = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${chave}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const dados: any = await resposta.json().catch(() => null);
    if (!resposta.ok) {
      const motivo = dados?.error?.message ?? `HTTP ${resposta.status}`;
      throw new Error(`a API respondeu ${resposta.status} (${motivo})`);
    }
    return (dados.choices?.[0]?.message?.content || '').trim();
  }

  const carregado = await carregarCliente();
  if (carregado.tipo === 'sdk') {
    const resposta = await carregado.cliente.messages.create({
      model: obterModelo(),
      max_tokens: MAX_TOKENS,
      messages: [{ role: 'user', content: montarPrompt({ branch, diff, idioma }) }],
    });
    return extrairTexto(resposta);
  }
  return chamarComFetch({
    model: obterModelo(),
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'user', content: montarPrompt({ branch, diff, idioma }) }],
  });
}
