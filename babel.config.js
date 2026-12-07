module.exports = {
  presets: ['module:@react-native/babel-preset'],
  // zod v4 dùng cú pháp `export * as ns from '...'`, preset RN không tự transform.
  plugins: ['@babel/plugin-transform-export-namespace-from'],
};
