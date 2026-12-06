module.exports = {
  ignoreFiles: ['**/*.js'],
  rules: {
    'at-rule-no-unknown': [
      true,
      {
        ignoreAtRules: [
          'tailwind',
          'apply',
          'layer',
          'theme',
          'source',
          'plugin',
          'utility',
          'custom-variant',
          'variant',
          'config',
          'reference',
        ],
      },
    ],
    'declaration-block-trailing-semicolon': null,
    'no-descending-specificity': null,
  },
};
