/**
 * APPX 平台边界规则（最小 ESLint，只做架构约束，不启用推荐规则集）。
 *
 * 页面 / 组件 / services / stores / utils / typing-engine 不得直接访问浏览器或
 * 旧版平台 API，统一通过 `appx/platform/*` 适配器（如 platform/window.ts、
 * platform/runtime.ts、platform/storage.ts、platform/stream.ts）。
 *
 * 运行：npm run lint:appx
 */
const RESTRICTED_FILES = [
  'appx/pages/**/*.{ts,uvue,js}',
  'appx/components/**/*.{ts,uvue,js}',
  'appx/services/**/*.{ts,uvue,js}',
  'appx/stores/**/*.{ts,uvue,js}',
  'appx/utils/**/*.{ts,uvue,js}',
  'appx/typing-engine/**/*.{ts,uvue,js}'
]

const ADAPTER_HINT = '请通过 appx/platform/ 适配器调用（可参考 appx/platform/window.ts 等），不要在业务代码里直接使用'

const RESTRICTED_GLOBALS = [
  'window',
  'document',
  'fetch',
  'localStorage',
  'sessionStorage',
  'XMLHttpRequest',
  'navigator',
  'MediaRecorder',
  'WebSocket'
].map(name => ({ name, message: `${ADAPTER_HINT} ${name}。` }))

module.exports = {
  root: true,
  env: { browser: true, es2022: true },
  parser: 'vue-eslint-parser',
  parserOptions: {
    parser: '@typescript-eslint/parser',
    ecmaVersion: 'latest',
    sourceType: 'module',
    extraFileExtensions: ['.uvue']
  },
  plugins: ['@typescript-eslint'],
  ignorePatterns: [
    'node_modules/**',
    'appx/node_modules/**',
    'appx/unpackage/**',
    'appx/types/api-generated.ts'
  ],
  overrides: [
    {
      files: ['appx/**/*.ts'],
      parser: '@typescript-eslint/parser',
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' }
    },
    {
      files: RESTRICTED_FILES,
      rules: {
        'no-restricted-globals': ['error', ...RESTRICTED_GLOBALS],
        'no-restricted-properties': [
          'error',
          {
            object: 'uni',
            property: 'getSystemInfoSync',
            message: '请改用 appx/platform/window.ts 的 getWindowSize()/getDevicePixelRatio() 或 appx/platform/runtime.ts。'
          }
        ]
      }
    }
  ]
}
