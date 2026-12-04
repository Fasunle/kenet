// solidity-coverage config. Mocks are test fixtures, not shipped code, so they are not measured.
module.exports = {
  skipFiles: ["mocks/"],
  istanbulReporter: ["text", "json-summary", "html", "lcov"],
};
