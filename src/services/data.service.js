const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../../data');

function readJson(filename) {
  const filePath = path.join(DATA_DIR, filename);
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;
}

function formatName(value) {
  const cleaned = cleanText(value);
  if (typeof cleaned !== 'string') return cleaned;
  return cleaned
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function normalizeId(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : value;
}

function normalizeRole(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

function parseCalendarDate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  let yyyy;
  let mm;
  let dd;

  let match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    yyyy = Number(match[1]);
    mm = Number(match[2]);
    dd = Number(match[3]);
  } else {
    match = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!match) return null;
    dd = Number(match[1]);
    mm = Number(match[2]);
    yyyy = Number(match[3]);
  }

  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const check = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (
    check.getUTCFullYear() !== yyyy ||
    check.getUTCMonth() !== mm - 1 ||
    check.getUTCDate() !== dd
  ) {
    return null;
  }

  const pad = (n) => String(n).padStart(2, '0');
  return `${yyyy}-${pad(mm)}-${pad(dd)}`;
}

function normalizeDate(value) {
  return parseCalendarDate(value) || (typeof value === 'string' ? value.trim() : value);
}

function getTimePartsInTimezone(date, timeZone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    year: Number(map.year),
    month: map.month,
    day: Number(map.day),
    dayStr: map.day,
    weekday: map.weekday,
    hour: Number(map.hour),
    minute: Number(map.minute),
    dateStr: `${map.year}-${map.month}-${map.day}`,
    mmdd: `${map.month}-${map.day}`,
    yearMonth: `${map.year}-${map.month}`,
  };
}

class DataService {
  constructor() {
    this.reset();
  }

  reset() {
    this.meta = readJson('meta.json');
    this.students = readJson('students.json').map((s) => ({
      ...s,
      student_id: normalizeId(s.student_id),
      coach_id: normalizeId(s.coach_id),
      parent_ids: (s.parent_ids || []).map(normalizeId),
      name: formatName(s.name),
    }));
    this.coaches = readJson('coaches.json').map((c) => ({
      ...c,
      coach_id: normalizeId(c.coach_id),
      student_ids: (c.student_ids || []).map(normalizeId),
    }));
    this.parents = readJson('parents.json').map((p) => ({
      ...p,
      parent_id: normalizeId(p.parent_id),
      student_ids: (p.student_ids || []).map(normalizeId),
    }));
    this.faqs = readJson('faqs.json');
    this.roadmaps = readJson('roadmaps.json').map((r) => ({
      ...r,
      student_id: normalizeId(r.student_id),
    }));
    this.progressLogs = readJson('progress_logs.json').map((e) => ({
      ...e,
      student_id: normalizeId(e.student_id),
      date: normalizeDate(e.date),
    }));
    this.sessions = this._dedupeSessions(readJson('sessions.json'));
    this.rescheduleCounts = new Map();
  }

  _dedupeSessions(rawSessions) {
    const seen = new Map();
    for (const session of rawSessions) {
      const id = normalizeId(session.session_id);
      if (!seen.has(id)) {
        seen.set(id, {
          ...session,
          session_id: id,
          student_id: normalizeId(session.student_id),
          mentor_id: normalizeId(session.mentor_id),
        });
      }
    }
    return Array.from(seen.values());
  }

  normalizeId(value) {
    return normalizeId(value);
  }

  normalizeRole(value) {
    return normalizeRole(value);
  }

  normalizeDate(value) {
    return normalizeDate(value);
  }

  parseCalendarDate(value) {
    return parseCalendarDate(value);
  }

  getTimeZone() {
    return this.meta.timezone || 'Asia/Kolkata';
  }

  getNow() {
    return new Date(this.meta.now);
  }

  getYearMonthInTimezone(date) {
    return getTimePartsInTimezone(date, this.getTimeZone()).yearMonth;
  }

  isWinterBreak(date) {
    const { mmdd } = getTimePartsInTimezone(date, this.getTimeZone());
    return mmdd >= '12-30' || mmdd <= '01-03';
  }

  overlapsWinterBreak(startDate, durationMin = 45) {
    const endDate = new Date(startDate.getTime() + durationMin * 60 * 1000 - 1);
    return this.isWinterBreak(startDate) || this.isWinterBreak(endDate);
  }

  overlapsSaturdayWorkshop(startDate, durationMin = 45) {
    const tz = this.getTimeZone();
    const startParts = getTimePartsInTimezone(startDate, tz);
    if (startParts.weekday !== 'Sat') return false;

    const occurrence = Math.floor((startParts.day - 1) / 7) + 1;
    if (occurrence !== 2 && occurrence !== 4) return false;

    const startMin = startParts.hour * 60 + startParts.minute;
    const endMin = startMin + durationMin;
    // FAQ F009: 2nd and 4th Saturday workshops run 11:00 AM - 1:00 PM IST.
    return startMin < 13 * 60 && endMin > 11 * 60;
  }

  getRescheduleCount(studentId, yearMonth) {
    const key = `${normalizeId(studentId)}:${yearMonth}`;
    return this.rescheduleCounts.get(key) || 0;
  }

  incrementRescheduleCount(studentId, yearMonth) {
    const key = `${normalizeId(studentId)}:${yearMonth}`;
    this.rescheduleCounts.set(key, (this.rescheduleCounts.get(key) || 0) + 1);
  }

  getStudentById(studentId) {
    const id = normalizeId(studentId);
    return this.students.find((s) => s.student_id === id) || null;
  }

  getCoachById(coachId) {
    const id = normalizeId(coachId);
    return this.coaches.find((c) => c.coach_id === id) || null;
  }

  getParentById(parentId) {
    const id = normalizeId(parentId);
    return this.parents.find((p) => p.parent_id === id) || null;
  }

  getStudentsForCaller(role, callerId) {
    const normalizedRole = normalizeRole(role);
    const id = normalizeId(callerId);

    if (normalizedRole === 'teen') {
      return this.students.filter((s) => s.student_id === id);
    }
    if (normalizedRole === 'parent') {
      const parent = this.getParentById(id);
      if (!parent) return [];
      return this.students.filter((s) => parent.student_ids.includes(s.student_id));
    }
    if (normalizedRole === 'coach') {
      const coach = this.getCoachById(id);
      if (!coach) return [];
      return this.students.filter((s) => coach.student_ids.includes(s.student_id));
    }
    return [];
  }
}

module.exports = new DataService();