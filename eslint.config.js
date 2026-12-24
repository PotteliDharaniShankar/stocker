import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'dist-server/**/*', 'node_modules/**/*', 'flask-aws/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
