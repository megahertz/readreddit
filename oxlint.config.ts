import { configs, defineConfig } from '@megahertz/oxconfig/oxlint';

export default defineConfig({
  overrides: [
    configs.base,
    configs.strict,
    configs.node,
    configs.esm,
    configs.unicorn,
    configs.perfectionist,
    {
      ...configs.browser,
      files: ['src/renderer/**'],
      rules: {
        'unicorn/prefer-dom-node-text-content': 'off',
      },
    },
    {
      rules: {
        'no-await-in-loop': 'off',
        'unicorn/no-null': 'off',
      },
    },
  ],
});
