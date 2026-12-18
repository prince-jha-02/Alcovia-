const TOOL_DEFINITIONS = [
  {
    name: 'list_students',
    description:
      'List the students the authenticated caller can access (teens see only themselves; parents see their linked children; coaches see assigned students). Call this first when a caller refers to a student by name instead of student_id, or to resolve ambiguity when a parent or coach manages multiple students. Optionally filter by partial or full name (case-insensitive, ignores apostrophes and extra spaces). Returns an empty list if no permitted student matches—never guess an ID. Errors: forbidden (invalid caller or role), invalid_request (non-string name).',
    input_schema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Optional partial or full student name to filter permitted students.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_roadmap',
    description:
      'Get a student’s personal roadmap, including goals, milestones, statuses, and due dates. Call when asked what goals are planned, in progress, completed, or left. Requires student_id (call list_students first if you only have a name). Errors: needs_clarification (multi-student caller omitted student_id—ask which student they mean), forbidden (caller cannot access this student—stop and do not retry another ID), not_found (student has no roadmap yet, e.g., a newly onboarded student—report this honestly rather than guessing), invalid_request (missing or invalid arguments).',
    input_schema: {
      type: 'object',
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID, e.g. ST001.',
        },
      },
      required: ['student_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_sessions',
    description:
      'List mentor and check-in sessions for a student, ordered earliest first. Use status "upcoming" for future scheduled sessions, "past" for completed or past-dated non-cancelled sessions, "cancelled" for cancelled sessions, or omit status to return all sessions. Internal coach notes are included only when the caller is a coach. Errors: needs_clarification (multi-student caller omitted student_id—ask the user to clarify), forbidden (caller cannot access this student—stop and do not retry another ID), invalid_request (invalid status value or malformed arguments).',
    input_schema: {
      type: 'object',
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID, e.g. ST001.',
        },
        status: {
          type: 'string',
          enum: ['upcoming', 'past', 'cancelled'],
          description: 'Optional filter: "upcoming", "past", or "cancelled". Omit to return all sessions.',
        },
      },
      required: ['student_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_progress',
    description:
      'Fetch dated progress log entries for a student, sorted earliest first, with optional inclusive from and to calendar date filters (YYYY-MM-DD or DD/MM/YYYY). Returns an empty entries list when no logs match (do not fabricate progress). Errors: needs_clarification (multi-student caller omitted student_id—ask which student is meant), forbidden (caller cannot access this student—stop), invalid_request (invalid calendar date, from after to, or malformed arguments).',
    input_schema: {
      type: 'object',
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID, e.g. ST012.',
        },
        from: {
          type: 'string',
          description: 'Optional inclusive start date in YYYY-MM-DD or DD/MM/YYYY format.',
        },
        to: {
          type: 'string',
          description: 'Optional inclusive end date in YYYY-MM-DD or DD/MM/YYYY format.',
        },
      },
      required: ['student_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_faqs',
    description:
      'Search Alcovia program FAQs and policies using keywords or a natural-language question. Automatically prioritizes newer policy revisions over older ones and restricts internal coach policies to coaches. If results are empty, the knowledge base does not cover that topic—say so instead of guessing or extrapolating. Errors: forbidden (invalid caller or role), invalid_request (blank or non-string query).',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Question or keywords to look up in the program FAQ.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'reschedule_session',
    description:
      'Move an existing future scheduled session to a new ISO 8601 datetime (offset-less datetimes default to IST +05:30). Call list_sessions first if you need the session_id. Enforces program scheduling rules: requires at least 12 hours notice, caps reschedules at 3 per student per month, rejects cancelled, completed, or past sessions and same-time no-ops, and blocks times overlapping winter break (30 December–3 January IST), 2nd/4th Saturday workshops (11 AM–1 PM IST), or existing student/mentor sessions. Changes take effect immediately for subsequent calls. Errors: forbidden (caller cannot access this session—stop), not_found (unknown session_id—verify via list_sessions), needs_clarification (only a date was given without a time of day—ask the user for a specific IST time), invalid_request (policy violation, ineligible session, or invalid datetime—explain the reason to the user).',
    input_schema: {
      type: 'object',
      properties: {
        session_id: {
          type: 'string',
          description: 'ID of the scheduled session to move, e.g. S005.',
        },
        new_datetime: {
          type: 'string',
          description: 'Target ISO 8601 datetime with time of day, e.g. 2026-12-28T17:30:00+05:30.',
        },
      },
      required: ['session_id', 'new_datetime'],
      additionalProperties: false,
    },
  },
  {
    name: 'escalate_to_coach',
    description:
      'Create an action task routed to the student’s assigned coach. Use this when a caller needs human follow-up or a policy exception—such as mentor changes, repeated scheduling conflicts, wellbeing concerns, program pauses, or refund requests—rather than general feedback. Recorded permanently in the audit log; sends no external notifications. Errors: needs_clarification (multi-student caller omitted student_id—ask which student is meant), forbidden (caller cannot access this student—stop), invalid_request (blank or missing fields).',
    input_schema: {
      type: 'object',
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID, e.g. ST009.',
        },
        reason: {
          type: 'string',
          description: 'Short category or reason, e.g. "mentor_change", "schedule", "wellbeing", or "refund".',
        },
        summary: {
          type: 'string',
          description: 'Concise, actionable summary of the request for the coach.',
        },
      },
      required: ['student_id', 'reason', 'summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'log_feedback',
    description:
      'Record feedback or a complaint about a student’s experience (e.g., workshop pace, session quality) in the audit log. Use escalate_to_coach instead when the caller expects the coach to take action or respond. Recorded permanently; sends no external notifications. Errors: needs_clarification (multi-student caller omitted student_id—ask which student is meant), forbidden (caller cannot access this student—stop), invalid_request (blank or non-string text).',
    input_schema: {
      type: 'object',
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID, e.g. ST010.',
        },
        text: {
          type: 'string',
          description: 'Feedback or complaint text to record.',
        },
      },
      required: ['student_id', 'text'],
      additionalProperties: false,
    },
  },
];

module.exports = TOOL_DEFINITIONS;
