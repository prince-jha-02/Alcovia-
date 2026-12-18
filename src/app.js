const fs = require('fs');
const express = require('express');
const dataService = require('./services/data.service');
const { isValidCaller } = require('./middleware/authorization');
const readTools = require('./tools/read.tools');
const actionTools = require('./tools/action.tools');
const TOOL_DEFINITIONS = require('./tools/definitions');
const { LOG_FILE, validateToolArgs } = require('./tools/helpers');

const app = express();
app.use(express.json());

// Catch malformed JSON from express.json() so callers always receive JSON.
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && ('body' in err || err.type === 'entity.parse.failed')) {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'invalid_request',
        message: 'Request body must be valid JSON.',
      },
    });
  }
  return next(err);
});

const tools = {
  ...readTools,
  ...actionTools,
};

const definitionsByName = new Map(TOOL_DEFINITIONS.map((def) => [def.name, def]));

const STATUS_BY_ERROR = {
  invalid_request: 400,
  needs_clarification: 400,
  forbidden: 403,
  not_found: 404,
};

app.get('/health', (req, res) => {
  res.json({ ok: true, status: 'up' });
});

app.get('/tools', (req, res) => {
  res.json({ ok: true, data: { tools: TOOL_DEFINITIONS } });
});

app.post('/reset', (req, res) => {
  dataService.reset();
  fs.writeFileSync(LOG_FILE, '', 'utf-8');
  res.json({ ok: true, data: { reset: true } });
});

app.post('/tools/:toolName', (req, res) => {
  const { toolName } = req.params;
  const toolFn = tools[toolName];
  const toolDef = definitionsByName.get(toolName);

  if (!toolFn || !toolDef) {
    return res.status(404).json({
      ok: false,
      error: { code: 'not_found', message: `Unknown tool: ${toolName}` },
    });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({
      ok: false,
      error: { code: 'invalid_request', message: 'Request body must be a JSON object.' },
    });
  }

  if (typeof body.caller_id !== 'string' || !body.caller_id.trim()) {
    return res.status(400).json({
      ok: false,
      error: { code: 'invalid_request', message: 'caller_id must be a non-empty string.' },
    });
  }

  if (typeof body.role !== 'string' || !body.role.trim()) {
    return res.status(400).json({
      ok: false,
      error: { code: 'invalid_request', message: 'role must be a non-empty string.' },
    });
  }

  if (
    body.args !== undefined &&
    (body.args === null || typeof body.args !== 'object' || Array.isArray(body.args))
  ) {
    return res.status(400).json({
      ok: false,
      error: { code: 'invalid_request', message: 'args must be a JSON object.' },
    });
  }

  const caller_id = dataService.normalizeId(body.caller_id);
  const role = dataService.normalizeRole(body.role);
  const args = body.args ? { ...body.args } : {};

  if (!isValidCaller(role, caller_id)) {
    return res.status(403).json({
      ok: false,
      error: { code: 'forbidden', message: 'Invalid role or caller_id.' },
    });
  }

  const argError = validateToolArgs(toolDef, args);
  if (argError) {
    const status = STATUS_BY_ERROR[argError.error.code] || 400;
    return res.status(status).json(argError);
  }

  const result = toolFn({ caller_id, role, args });

  if (!result.ok) {
    const status = STATUS_BY_ERROR[result.error?.code] || 400;
    return res.status(status).json(result);
  }

  return res.json(result);
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  return res.status(500).json({
    ok: false,
    error: { code: 'invalid_request', message: 'Unexpected server error.' },
  });
});

module.exports = app;
