const path = require('path');
const dataService = require('../services/data.service');
const { missingStudentIdError } = require('../middleware/authorization');

const LOG_FILE = path.join(__dirname, '../../actions_log.jsonl');

function forbidden(message = 'Caller is not authorized to access this student.') {
  return { ok: false, error: { code: 'forbidden', message } };
}

function notFound(message = 'Resource not found.') {
  return { ok: false, error: { code: 'not_found', message } };
}

function invalidRequest(message) {
  return { ok: false, error: { code: 'invalid_request', message } };
}

function needsClarification(message) {
  return { ok: false, error: { code: 'needs_clarification', message } };
}

function resolveStudentId(role, caller_id, args) {
  if (args.student_id === undefined || args.student_id === null) {
    return { error: missingStudentIdError(role, caller_id) };
  }
  if (typeof args.student_id !== 'string') {
    return { error: invalidRequest('student_id must be a string.') };
  }
  const normalized = dataService.normalizeId(args.student_id);
  if (!normalized) {
    return { error: missingStudentIdError(role, caller_id) };
  }
  return { student_id: normalized };
}

function formatSession(session, role) {
  const formatted = {
    session_id: session.session_id,
    student_id: session.student_id,
    type: session.type,
    mentor_name: session.mentor_name || null,
    start: session.start,
    duration_min: session.duration_min,
    status: session.status,
    summary: session.summary_for_family || session.summary || null,
  };
  if (role === 'coach' && session.internal_note !== undefined) {
    formatted.internal_note = session.internal_note;
  }
  return formatted;
}

function validateToolArgs(toolDef, args) {
  const schema = toolDef.input_schema;
  const properties = schema.properties || {};
  const required = new Set(schema.required || []);

  if (schema.additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        return invalidRequest(`Unexpected argument "${key}" for ${toolDef.name}.`);
      }
    }
  }

  for (const key of required) {
    // Missing/blank student_id is handled by resolveStudentId so multi-student callers get needs_clarification.
    if (key === 'student_id') continue;
    if (args[key] === undefined || args[key] === null) {
      return invalidRequest(`${key} is required.`);
    }
  }

  for (const [key, propSchema] of Object.entries(properties)) {
    const value = args[key];
    if (value === undefined) continue;
    if (key === 'student_id' && value === null) continue;

    if (propSchema.type === 'string' && typeof value !== 'string') {
      return invalidRequest(`${key} must be a string.`);
    }

    if (propSchema.enum) {
      const normalized = typeof value === 'string' ? value.trim().toLowerCase() : value;
      if (!propSchema.enum.includes(normalized)) {
        return invalidRequest(
          `Invalid ${key} "${value}". Allowed values: ${propSchema.enum.join(', ')}.`
        );
      }
    }
  }

  return null;
}

module.exports = {
  LOG_FILE,
  forbidden,
  notFound,
  invalidRequest,
  needsClarification,
  resolveStudentId,
  formatSession,
  validateToolArgs,
};
