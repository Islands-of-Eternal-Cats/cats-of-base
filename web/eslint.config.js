// Линт вида — страховка разбиения `main.js` на модули (§12.566): забытый импорт
// `vite build` не замечает, он падает у игрока по клику. Поэтому включено то,
// что ловит поломку, а не вкус: стиль здесь не проверяется.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', 'src/wasm/', 'node_modules/'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    rules: {
      // Пустые `case` подряд — одна ветка на несколько видов, а не забытый
      // `break`, даже если между ними стоит комментарий.
      'no-fallthrough': ['error', { allowEmptyCase: true }],
    },
  },
  {
    files: ['src/worker.js'],
    languageOptions: { globals: { ...globals.worker } },
  },
  {
    files: ['*.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
];
