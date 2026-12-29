import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { montarMensagemComOpcoes } from '../dist/src/commands/commit.js';

describe('montarMensagemComOpcoes', () => {
  test('sobrescreve tipo', () => {
    assert.equal(montarMensagemComOpcoes('feat(app): adiciona x', { type: 'fix' }), 'fix(app): adiciona x');
  });

  test('sobrescreve escopo', () => {
    assert.equal(montarMensagemComOpcoes('feat: adiciona', { scope: 'api' }), 'feat(api): adiciona');
  });

  test('--message completo', () => {
    assert.equal(montarMensagemComOpcoes('feat: adiciona', { message: 'fix: corrige bug' }), 'fix: corrige bug');
  });

  test('--break adiciona !', () => {
    assert.ok(montarMensagemComOpcoes('feat: adiciona', { break: true }).includes('!'));
  });

  test('--break monta "tipo(escopo)!:" com rodapé BREAKING CHANGE', () => {
    assert.equal(
      montarMensagemComOpcoes('feat(app): adiciona x', { break: true }),
      'feat(app)!: adiciona x\n\nBREAKING CHANGE: adiciona x',
    );
  });

  test('--break sem escopo monta "tipo!:" com rodapé', () => {
    assert.equal(
      montarMensagemComOpcoes('feat: adiciona x', { break: true }),
      'feat!: adiciona x\n\nBREAKING CHANGE: adiciona x',
    );
  });

  test('--break com --message marca o assunto e preserva o corpo', () => {
    const msg = montarMensagemComOpcoes('feat: ignora', {
      message: 'fix: corrige contrato da API\n\nMantém o corpo do commit.',
      break: true,
    });
    assert.ok(msg.startsWith('fix!: corrige contrato da API'), `assunto errado:\n${msg}`);
    assert.ok(msg.includes('\n\nMantém o corpo do commit.'), 'o corpo do -m foi perdido');
    assert.ok(msg.includes('\n\nBREAKING CHANGE: corrige contrato da API'), `rodapé errado:\n${msg}`);
    assert.ok(!/^\s*!\s*$/m.test(msg), 'não pode sobrar "!" solto numa linha');
  });
});
