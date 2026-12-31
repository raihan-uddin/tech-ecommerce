// After every test, before the runner replaces the database for the next one.
if (process.env.TEST_TYPE === "integration") {
  afterEach(require("./helpers/subscribers-done").trackSubscribers());
}
