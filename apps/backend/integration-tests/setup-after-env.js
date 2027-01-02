// After every test, before the runner replaces the database for the next one or takes the app down.
if (process.env.TEST_TYPE === "integration") {
  const { trackSubscribers, workDone } = require("./helpers/subscribers-done");
  trackSubscribers();
  afterEach(workDone);
}
