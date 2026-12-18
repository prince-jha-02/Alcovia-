const fs = require('fs');
const crypto = require('crypto');
const dataService = require('../services/data.service');
const { canAccessStudent } = require('../middleware/authorization');
const {
  LOG_FILE,
  forbidden,
  notFound,
  invalidRequest,
  needsClarification,
  resolveStudentId,
  formatSession,
} = require('./helpers');

const MIN_RESCHEDULE_NOTICE_MS = 12 * 60 * 60 * 1000;
const MAX_MONTHLY_RESCHEDULES = 3;
const IST_OFFSET_MS = 330 * 60 * 1000;

function appendActionLog(entry) {
  const line = JSON.stringify({
    timestamp: dataService.getNow().toISOString(),
    ...entry,
  });
  fs.appendFileSync(LOG_FILE, `${line}\n`, 'utf-8');
}

function makeId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function isValidYmd(yyyy, mm, dd) {
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
  const check = new Date(Date.UTC(yyyy, mm - 1, dd));
  return (
    check.getUTCFullYear() === yyyy &&
    check.getUTCMonth() === mm - 1 &&
    check.getUTCDate() === dd
  );
}

function formatIstIso(date) {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}` +
    `T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}+05:30`
  );
}

function parseTargetDateTime(trimmed) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    if (!dataService.parseCalendarDate(trimmed)) {
      return { error: invalidRequest(`Invalid calendar date: "${trimmed}".`) };
    }
    return {
      error: needsClarification(
        'A date without a time is not enough to reschedule. Please ask for a specific time of day in IST (e.g. YYYY-MM-DDTHH:MM:SS+05:30).'
      ),
    };
  }

  const match = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/i
  );
  if (!match) {
    return { error: invalidRequest(`Invalid new_datetime format: "${trimmed}".`) };
  }

  const yyyy = Number(match[1]);
  const mm = Number(match[2]);
  const dd = Number(match[3]);
  const hh = Number(match[4]);
  const min = Number(match[5]);
  const sec = match[6] ? Number(match[6]) : 0;
  const offset = match[7];

  if (!isValidYmd(yyyy, mm, dd)) {
    return { error: invalidRequest(`Invalid calendar date in new_datetime: "${trimmed}".`) };
  }
  if (hh > 23 || min > 59 || sec > 59) {
    return { error: invalidRequest(`Invalid time in new_datetime: "${trimmed}".`) };
  }

  if (offset && offset.toUpperCase() !== 'Z') {
    const offH = Number(offset.slice(1, 3));
    const offM = Number(offset.slice(4, 6));
    if (offH > 14 || offM > 59 || (offH === 14 && offM !== 0)) {
      return { error: invalidRequest(`Invalid timezone offset in new_datetime: "${trimmed}".`) };
    }
  }

  const pad = (n) => String(n).padStart(2, '0');
  const isoCore = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${pad(sec)}`;
  const withOffset = offset ? `${isoCore}${offset.toUpperCase()}` : `${isoCore}+05:30`;
  const date = new Date(withOffset);
  if (Number.isNaN(date.getTime())) {
    return { error: invalidRequest(`Invalid new_datetime: "${trimmed}".`) };
  }

  return { date, canonicalIst: formatIstIso(date) };
}

function reschedule_session({ role, caller_id, args = {} }) {
  if (!args.session_id.trim()) {
    return invalidRequest('session_id must be a non-empty string.');
  }
  const session_id = dataService.normalizeId(args.session_id);

  // 1. Session exists
  const session = dataService.sessions.find((s) => s.session_id === session_id);
  if (!session) {
    return notFound(`Session ${session_id} not found.`);
  }

  // 2. Ownership check before inspecting session state or target time
  if (!canAccessStudent(role, caller_id, session.student_id)) {
    return forbidden('Caller is not authorized for this session.');
  }

  // 3. Basic new_datetime check
  const rawDatetime = args.new_datetime.trim();
  if (!rawDatetime) {
    return invalidRequest('new_datetime must be a non-empty ISO 8601 string.');
  }

  // 4. Session eligibility
  if (session.status !== 'scheduled') {
    return invalidRequest('Only scheduled sessions can be rescheduled.');
  }

  const nowDate = dataService.getNow();
  const nowMs = nowDate.getTime();
  const sessionStartMs = new Date(session.start).getTime();

  if (sessionStartMs <= nowMs) {
    return invalidRequest('Cannot reschedule a session that has already started or passed.');
  }

  if (sessionStartMs - nowMs < MIN_RESCHEDULE_NOTICE_MS) {
    return invalidRequest('Sessions require at least 12 hours notice to reschedule.');
  }

  // 5 & 6. Date-only clarification and ISO 8601 datetime validation
  const parsedTarget = parseTargetDateTime(rawDatetime);
  if (parsedTarget.error) return parsedTarget.error;

  const { date: newDate, canonicalIst } = parsedTarget;
  const newStartMs = newDate.getTime();

  // 7. Policy checks
  if (newStartMs <= nowMs) {
    return invalidRequest('new_datetime must be in the future.');
  }

  if (newStartMs === sessionStartMs) {
    return invalidRequest('new_datetime is the same as the current session time.');
  }

  const durationMin = session.duration_min || 45;
  if (dataService.overlapsWinterBreak(newDate, durationMin)) {
    return invalidRequest(
      'No sessions are held during winter break (30 December to 3 January IST).'
    );
  }

  if (dataService.overlapsSaturdayWorkshop(newDate, durationMin)) {
    return invalidRequest(
      'Target time overlaps a Saturday workshop (2nd and 4th Saturday, 11 AM–1 PM IST).'
    );
  }

  const newEndMs = newStartMs + durationMin * 60 * 1000;
  for (const other of dataService.sessions) {
    if (other.session_id === session.session_id || other.status !== 'scheduled') continue;
    const otherStartMs = new Date(other.start).getTime();
    const otherEndMs = otherStartMs + (other.duration_min || 45) * 60 * 1000;
    if (newStartMs < otherEndMs && otherStartMs < newEndMs) {
      if (other.student_id === session.student_id) {
        return invalidRequest(
          `Target time overlaps the student's existing session ${other.session_id}.`
        );
      }
      if (session.mentor_id && other.mentor_id === session.mentor_id) {
        return invalidRequest(
          `Target time overlaps another scheduled session for mentor ${session.mentor_name || session.mentor_id}.`
        );
      }
    }
  }

  const currentYearMonth = dataService.getYearMonthInTimezone(nowDate);
  if (dataService.getRescheduleCount(session.student_id, currentYearMonth) >= MAX_MONTHLY_RESCHEDULES) {
    return invalidRequest(
      `Monthly reschedule limit of ${MAX_MONTHLY_RESCHEDULES} reached for ${session.student_id}.`
    );
  }

  const oldStart = session.start;
  session.start = canonicalIst;
  dataService.incrementRescheduleCount(session.student_id, currentYearMonth);

  appendActionLog({
    action: 'reschedule_session',
    caller_id,
    role,
    session_id,
    student_id: session.student_id,
    old_datetime: oldStart,
    new_datetime: canonicalIst,
  });

  return { ok: true, data: { session: formatSession(session, role) } };
}

function escalate_to_coach({ role, caller_id, args = {} }) {
  const resolved = resolveStudentId(role, caller_id, args);
  if (resolved.error) return resolved.error;
  const { student_id } = resolved;

  if (!canAccessStudent(role, caller_id, student_id)) {
    return forbidden('Caller is not authorized for this student.');
  }

  const reason = args.reason.trim();
  const summary = args.summary.trim();
  if (!reason) {
    return invalidRequest('reason must be a non-empty string.');
  }
  if (!summary) {
    return invalidRequest('summary must be a non-empty string.');
  }

  const student = dataService.getStudentById(student_id);
  const task_id = makeId('T');

  appendActionLog({
    action: 'escalate_to_coach',
    caller_id,
    role,
    task_id,
    student_id,
    coach_id: student.coach_id,
    reason,
    summary,
  });

  return {
    ok: true,
    data: {
      task: {
        task_id,
        student_id,
        coach_id: student.coach_id,
        reason,
      },
    },
  };
}

function log_feedback({ role, caller_id, args = {} }) {
  const resolved = resolveStudentId(role, caller_id, args);
  if (resolved.error) return resolved.error;
  const { student_id } = resolved;

  if (!canAccessStudent(role, caller_id, student_id)) {
    return forbidden('Caller is not authorized for this student.');
  }

  const text = args.text.trim();
  if (!text) {
    return invalidRequest('text must be a non-empty string.');
  }

  const feedback_id = makeId('FB');

  appendActionLog({
    action: 'log_feedback',
    caller_id,
    role,
    feedback_id,
    student_id,
    text,
  });

  return {
    ok: true,
    data: {
      feedback: {
        feedback_id,
        student_id,
      },
    },
  };
}

module.exports = {
  reschedule_session,
  escalate_to_coach,
  log_feedback,
};
