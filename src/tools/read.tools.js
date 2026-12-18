const dataService = require('../services/data.service');
const { canAccessStudent } = require('../middleware/authorization');
const {
  forbidden,
  notFound,
  invalidRequest,
  resolveStudentId,
  formatSession,
} = require('./helpers');

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'what', 'which', 'who', 'whom', 'whose', 'where', 'when', 'why', 'how',
  'do', 'does', 'did', 'can', 'could', 'will', 'would', 'shall', 'should',
  'may', 'might', 'must', 'have', 'has', 'had', 'in', 'on', 'at', 'to',
  'for', 'of', 'from', 'by', 'with', 'about', 'into', 'onto', 'over',
  'after', 'before', 'between', 'during', 'and', 'or', 'but', 'if', 'as',
  'it', 'its', 'this', 'that', 'these', 'those', 'there', 'here', 'i',
  'me', 'my', 'we', 'our', 'you', 'your', 'they', 'their', 'he', 'him',
  'his', 'she', 'her', 'any', 'all', 'some', 'get', 'got',
]);

const SPELLING_MAP = {
  program: 'programme',
  programs: 'programme',
  instalment: 'instalment',
  installment: 'instalment',
  installments: 'instalment',
  instalments: 'instalment',
  canceled: 'cancel',
  cancelled: 'cancel',
  canceling: 'cancel',
  cancelling: 'cancel',
  aged: 'age',
  ages: 'age',
  fees: 'fee',
  application: 'apply',
  applications: 'apply',
};

function stemToken(token) {
  const lower = token.toLowerCase();
  if (STOP_WORDS.has(lower)) return lower;
  let word = SPELLING_MAP[lower] || lower;

  if (word.endsWith('ies') && word.length >= 6) {
    word = `${word.slice(0, -3)}y`;
  } else if (
    (word.endsWith('sses') ||
      word.endsWith('shes') ||
      word.endsWith('ches') ||
      word.endsWith('xes') ||
      word.endsWith('zes')) &&
    word.length - 2 >= 4
  ) {
    word = word.slice(0, -2);
  } else if (
    word.endsWith('s') &&
    !word.endsWith('ss') &&
    !word.endsWith('us') &&
    !word.endsWith('is') &&
    !word.endsWith('os') &&
    word.length - 1 >= 4
  ) {
    word = word.slice(0, -1);
  }

  if (word.endsWith('ied') && word.length - 3 >= 3) {
    const cand = `${word.slice(0, -3)}y`;
    if (cand.length >= 4) word = cand;
  } else if (word.endsWith('ed') && word.length - 2 >= 4) {
    word = word.slice(0, -2);
  } else if (word.endsWith('ing') && word.length - 3 >= 4) {
    word = word.slice(0, -3);
  }

  if (word.length >= 5 && word.endsWith('e') && !word.endsWith('ee')) {
    word = word.slice(0, -1);
  }

  return word;
}

const GENERIC_TERMS = new Set(
  [
    'alcovia',
    'program',
    'programme',
    'session',
    'student',
    'teen',
    'parent',
    'coach',
    'mentor',
    'app',
    'policy',
  ].map(stemToken)
);

function tokenizeText(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(stemToken);
}

function containsTokenSequence(haystack, needle) {
  if (!needle.length || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let allMatch = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }
  return false;
}

function normalizeForNameMatch(str) {
  return str
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/\s+/g, ' ');
}

function matchesNameFilter(studentName, rawFilter) {
  const filter = normalizeForNameMatch(rawFilter);
  if (!filter) return true;

  const words = normalizeForNameMatch(studentName).split(' ');
  const filterWords = filter.split(' ');

  for (let i = 0; i <= words.length - filterWords.length; i += 1) {
    let allMatch = true;
    for (let j = 0; j < filterWords.length; j += 1) {
      const matches =
        j < filterWords.length - 1
          ? words[i + j] === filterWords[j]
          : words[i + j].startsWith(filterWords[j]);
      if (!matches) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }
  return false;
}

function list_students({ role, caller_id, args = {} }) {
  let students = dataService.getStudentsForCaller(role, caller_id);

  if (args.name !== undefined) {
    students = students.filter((s) => matchesNameFilter(s.name, args.name));
  }

  return {
    ok: true,
    data: {
      students: students.map((s) => ({
        student_id: s.student_id,
        name: s.name,
        grade: s.grade,
        coach_id: s.coach_id,
        status: s.status,
      })),
    },
  };
}

function get_roadmap({ role, caller_id, args = {} }) {
  const resolved = resolveStudentId(role, caller_id, args);
  if (resolved.error) return resolved.error;
  const { student_id } = resolved;

  if (!canAccessStudent(role, caller_id, student_id)) return forbidden();

  const roadmap = dataService.roadmaps.find((r) => r.student_id === student_id);
  if (!roadmap) return notFound(`No roadmap found for ${student_id}.`);

  return {
    ok: true,
    data: {
      student_id: roadmap.student_id,
      updated_at: roadmap.updated_at,
      goals: (roadmap.goals || []).map((g) => ({
        goal_id: g.goal_id,
        title: g.title,
        milestones: (g.milestones || []).map((m) => ({
          milestone_id: m.milestone_id,
          title: m.title,
          status: m.status,
          due_date: m.due_date,
        })),
      })),
    },
  };
}

function list_sessions({ role, caller_id, args = {} }) {
  const resolved = resolveStudentId(role, caller_id, args);
  if (resolved.error) return resolved.error;
  const { student_id } = resolved;

  if (!canAccessStudent(role, caller_id, student_id)) return forbidden();

  const status = args.status ? args.status.trim().toLowerCase() : undefined;
  const nowMs = dataService.getNow().getTime();
  let sessions = dataService.sessions.filter((s) => s.student_id === student_id);

  if (status === 'upcoming') {
    sessions = sessions.filter(
      (s) => s.status === 'scheduled' && new Date(s.start).getTime() >= nowMs
    );
  } else if (status === 'past') {
    sessions = sessions.filter(
      (s) =>
        s.status === 'completed' ||
        (s.status !== 'cancelled' && new Date(s.start).getTime() < nowMs)
    );
  } else if (status === 'cancelled') {
    sessions = sessions.filter((s) => s.status === 'cancelled');
  }

  sessions.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  return {
    ok: true,
    data: {
      sessions: sessions.map((s) => formatSession(s, role)),
    },
  };
}

function get_progress({ role, caller_id, args = {} }) {
  const resolved = resolveStudentId(role, caller_id, args);
  if (resolved.error) return resolved.error;
  const { student_id } = resolved;

  if (!canAccessStudent(role, caller_id, student_id)) return forbidden();

  let from;
  if (args.from !== undefined && args.from !== '') {
    from = dataService.parseCalendarDate(args.from);
    if (!from) {
      return invalidRequest(`Invalid calendar date for from: "${args.from}".`);
    }
  }

  let to;
  if (args.to !== undefined && args.to !== '') {
    to = dataService.parseCalendarDate(args.to);
    if (!to) {
      return invalidRequest(`Invalid calendar date for to: "${args.to}".`);
    }
  }

  if (from && to && from > to) {
    return invalidRequest('from date cannot be after to date.');
  }

  let entries = dataService.progressLogs.filter((e) => e.student_id === student_id);
  if (from) entries = entries.filter((e) => e.date >= from);
  if (to) entries = entries.filter((e) => e.date <= to);

  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return {
    ok: true,
    data: {
      entries: entries.map((e) => ({
        log_id: e.log_id,
        student_id: e.student_id,
        date: e.date,
        text: e.text,
      })),
    },
  };
}

function search_faqs({ role, args = {} }) {
  if (!args.query.trim()) {
    return invalidRequest('query must be a non-empty string.');
  }

  const rawTokens = tokenizeText(args.query);
  const terms = [...new Set(rawTokens.filter((t) => t.length >= 2 && !STOP_WORDS.has(t)))];
  if (!terms.length) {
    return { ok: true, data: { results: [] } };
  }

  const specificTerms = terms.filter((t) => !GENERIC_TERMS.has(t));
  const visibleFaqs = dataService.faqs.filter(
    (f) => f.audience !== 'internal' || role === 'coach'
  );

  const scored = visibleFaqs
    .map((f) => {
      const qTokens = tokenizeText(f.question);
      const qSet = new Set(qTokens);
      const bodySet = new Set(tokenizeText(`${f.question} ${f.answer} ${f.category}`));

      if (specificTerms.length > 0 && !specificTerms.some((t) => bodySet.has(t))) {
        return { faq: f, score: 0 };
      }

      let score = 0;
      if (rawTokens.length > 1 && containsTokenSequence(qTokens, rawTokens)) {
        score += 10;
      }
      for (const term of terms) {
        if (qSet.has(term)) score += 3;
        else if (bodySet.has(term)) score += 1;
      }
      return { faq: f, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.faq.updated_at.localeCompare(a.faq.updated_at);
    });

  return {
    ok: true,
    data: {
      results: scored.map(({ faq }) => ({
        faq_id: faq.faq_id,
        question: faq.question,
        answer: faq.answer,
        updated_at: faq.updated_at,
      })),
    },
  };
}

module.exports = {
  list_students,
  get_roadmap,
  list_sessions,
  get_progress,
  search_faqs,
};
