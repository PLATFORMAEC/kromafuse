// ESLint flat config. Run: npm run lint
const js = require('@eslint/js');
const globals = require('globals');

const strict = {
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
  'no-undef': 'error',
  eqeqeq: ['error', 'always'],
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  'no-implicit-globals': 'error',
  'no-shadow-restricted-names': 'error',
  'no-throw-literal': 'error',
  'no-self-compare': 'error',
  'no-unreachable-loop': 'error',
  'no-promise-executor-return': 'off',
  'no-constant-binary-expression': 'error',
  'no-use-before-define': ['error', { functions: false, classes: true, variables: false }],
  curly: ['error', 'multi-line'],
};

module.exports = [
  { ignores: ['node_modules/**', 'LOGO/**', 'dist-web/**', 'launch/**'] }, // launch/: local marketing files, never committed
  js.configs.recommended,
  { // shared UMD modules: run in both browser and Node
    files: ['src/shared/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...globals.node } },
    rules: strict,
  },
  { // renderer: browser + the globals the page loads
    files: ['src/renderer/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ImageEngine: 'readonly', ImageFormats: 'readonly', UTIF: 'readonly', agPsd: 'readonly' },
    },
    rules: strict,
  },
  { // web build: the service worker
    files: ['src/web/sw.js', 'src/web/sw-killswitch.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.serviceworker } },
    rules: strict,
  },
  { // CLI, scripts, tests, brand tools, web build helpers: Node
    files: ['src/web/notices.js', 'cli/**/*.js', 'scripts/**/*.js', 'tests/**/*.js', 'assets/**/*.js', '*.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules: strict,
  },
];
