/** Unit tests for the app's plain-TypeScript modules (no React Native rendering). */
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
  // @noble 2.x chỉ có ESM, xem jest.noble-setup.js.
  globalSetup: '<rootDir>/jest.noble-setup.js',
  transformIgnorePatterns: ['/node_modules/'],
  moduleNameMapper: {
    '^@noble/(ciphers|curves|hashes)/(.*)$': '<rootDir>/node_modules/.cache/noble-cjs/$1/$2',
  },
};
