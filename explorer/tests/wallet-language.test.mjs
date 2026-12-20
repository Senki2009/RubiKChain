import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walletText } from '../src/lib/wallet-language.ts';

test('wallet translation preserves unknown protocol data and does not read inherited properties', () => {
  for (const value of ['constructor', 'toString', 'a'.repeat(64), '9007199254740993.12345678', '']) {
    assert.equal(walletText(value, 'en'), value);
  }
  assert.equal(walletText('Подтверждён', 'ru'), 'Подтверждён');
  assert.equal(walletText('Подтверждён', 'en'), 'Confirmed');
});
