module.exports = {
  preset: 'react-native',
  setupFiles: ['<rootDir>/jest.setup.js'],
  // Các gói này phát hành mã ESM chưa biên dịch → cho Babel biên dịch (mặc định Jest bỏ qua node_modules)
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native[a-z-]*|@react-native(-community)?)/)'],
};
