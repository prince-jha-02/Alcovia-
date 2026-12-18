const dataService = require('../services/data.service');

const ALLOWED_ROLES = new Set(['teen', 'parent', 'coach']);

function isValidCaller(role, callerId) {
  if (typeof role !== 'string' || typeof callerId !== 'string') return false;
  const normalizedRole = dataService.normalizeRole(role);
  const id = dataService.normalizeId(callerId);

  if (!ALLOWED_ROLES.has(normalizedRole) || !id) return false;
  if (normalizedRole === 'teen') return Boolean(dataService.getStudentById(id));
  if (normalizedRole === 'parent') return Boolean(dataService.getParentById(id));
  if (normalizedRole === 'coach') return Boolean(dataService.getCoachById(id));
  return false;
}

function canAccessStudent(role, callerId, studentId) {
  if (!isValidCaller(role, callerId) || typeof studentId !== 'string') return false;
  const id = dataService.normalizeId(studentId);
  if (!id) return false;
  return dataService.getStudentsForCaller(role, callerId).some((s) => s.student_id === id);
}

function missingStudentIdError(role, callerId) {
  const permitted = dataService.getStudentsForCaller(role, callerId);
  if (permitted.length > 1) {
    const options = permitted.map((s) => `${s.student_id} (${s.name})`).join(', ');
    return {
      ok: false,
      error: {
        code: 'needs_clarification',
        message: `student_id is required because you can access multiple students. Ask which student is meant: ${options}.`,
      },
    };
  }
  return {
    ok: false,
    error: {
      code: 'invalid_request',
      message: 'student_id is required.',
    },
  };
}

module.exports = {
  isValidCaller,
  canAccessStudent,
  missingStudentIdError,
};