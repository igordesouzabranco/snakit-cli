// src/utils/erros.ts
// No `catch`, o TypeScript entrega `unknown`: aqui lemos o erro com segurança.

/** Campos que os erros do Node e da camada git podem trazer. */
export interface ErroComando extends Error {
  status?: number;
  stderr?: string;
  tipo?: string | null;
}

export function mensagemDeErro(erro: unknown): string {
  if (erro instanceof Error) return erro.message || String(erro);
  return String(erro);
}
