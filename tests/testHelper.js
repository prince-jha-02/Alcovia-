const fs = require('fs');
const path = require('path');
const request = require('supertest');
const app = require('../src/app');

const LOG_FILE = path.join(__dirname, '../actions_log.jsonl');
const VALID_ERROR_CODES = ['forbidden', 'not_found', 'invalid_request', 'needs_clarification'];

function readLogText() {
  return fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf-8') : '';
}

function readNewLogLines(baselineLength) {
  const added = readLogText().slice(baselineLength).trim();
  if (!added) return [];
  return added.split('\n').map((line) => JSON.parse(line));
}

function expectError(res, expectedCode) {
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(res.body.ok).toBe(false);
  expect(res.body.error).toBeDefined();
  expect(VALID_ERROR_CODES).toContain(res.body.error.code);
  if (Array.isArray(expectedCode)) {
    expect(expectedCode).toContain(res.body.error.code);
  } else {
    expect(res.body.error.code).toBe(expectedCode);
  }
  expect(typeof res.body.error.message).toBe('string');
  expect(res.body.error.message.trim().length).toBeGreaterThan(0);
}

function setupResetHooks() {
  beforeEach(async () => {
    const res = await request(app).post('/reset');
    expect(res.status).toBe(200);
  });

  afterAll(async () => {
    await request(app).post('/reset');
  });
}

module.exports = {
  app,
  request,
  LOG_FILE,
  readLogText,
  readNewLogLines,
  expectError,
  setupResetHooks,
};
