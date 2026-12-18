const fs = require('fs');
const { app, request, LOG_FILE, readLogText, expectError, setupResetHooks } = require('./testHelper');

const EXPECTED_TOOLS = [
  'list_students',
  'get_roadmap',
  'list_sessions',
  'get_progress',
  'search_faqs',
  'reschedule_session',
  'escalate_to_coach',
  'log_feedback',
];

describe('Auth, Validation, Discovery & Scoping', () => {
  setupResetHooks();

  describe('Tool Discovery, Reset & Health', () => {
    test('GET /health returns ok', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, status: 'up' });
    });

    test('GET /tools returns all 8 LLM-facing tools with valid schemas and no internal leaks', async () => {
      const res = await request(app).get('/tools');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      const tools = res.body.data?.tools;
      expect(Array.isArray(tools)).toBe(true);
      expect(tools.map((t) => t.name).sort()).toEqual([...EXPECTED_TOOLS].sort());

      for (const tool of tools) {
        expect(typeof tool.description).toBe('string');
        expect(tool.description.trim().length).toBeGreaterThanOrEqual(40);
        expect(tool.description).not.toMatch(/actions_log\.jsonl|logged_by|\bF0\d{2}\b/);
        expect(tool.input_schema).toBeDefined();
        expect(tool.input_schema.type).toBe('object');
        expect(tool.input_schema.additionalProperties).toBe(false);
        expect(typeof tool.input_schema.properties).toBe('object');
      }

      const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
      expect(byName.list_sessions.input_schema.properties.status.enum).toEqual([
        'upcoming',
        'past',
        'cancelled',
      ]);
      expect(byName.get_roadmap.input_schema.required).toContain('student_id');
      expect(byName.search_faqs.input_schema.required).toContain('query');
      expect(byName.reschedule_session.input_schema.required).toEqual(
        expect.arrayContaining(['session_id', 'new_datetime'])
      );
      expect(byName.escalate_to_coach.input_schema.required).toEqual(
        expect.arrayContaining(['student_id', 'reason', 'summary'])
      );
      expect(byName.log_feedback.input_schema.required).toEqual(
        expect.arrayContaining(['student_id', 'text'])
      );
    });

    test('POST /reset restores modified sessions and clears actions_log.jsonl', async () => {
      const moveRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-24T17:30:00+05:30' },
        });
      expect(moveRes.status).toBe(200);
      expect(readLogText().trim().length).toBeGreaterThan(0);

      const resetRes = await request(app).post('/reset');
      expect(resetRes.status).toBe(200);
      expect(resetRes.body.ok).toBe(true);
      expect(readLogText().trim()).toBe('');

      const listRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P014', role: 'parent', args: { student_id: 'ST014', status: 'upcoming' } });
      expect(listRes.status).toBe(200);
      const s005 = listRes.body.data.sessions.find((s) => s.session_id === 'S005');
      expect(s005.start).toBe('2026-12-29T16:30:00+05:30');
    });

    test('POST /reset succeeds even when actions_log.jsonl does not exist', async () => {
      if (fs.existsSync(LOG_FILE)) {
        fs.unlinkSync(LOG_FILE);
      }
      const resetRes = await request(app).post('/reset');
      expect(resetRes.status).toBe(200);
      expect(resetRes.body.ok).toBe(true);
      expect(fs.existsSync(LOG_FILE)).toBe(true);
      expect(readLogText()).toBe('');
    });
  });

  describe('Input Validation, Schema Enforcement & Role Contract', () => {
    test('unknown tool returns not_found', async () => {
      const res = await request(app)
        .post('/tools/nonexistent_tool')
        .send({ caller_id: 'P001', role: 'parent', args: {} });

      expectError(res, 'not_found');
    });

    test('malformed JSON body returns invalid_request JSON (not HTML)', async () => {
      const res = await request(app)
        .post('/tools/list_students')
        .set('Content-Type', 'application/json')
        .send('{bad json');

      expect(res.headers['content-type']).toMatch(/application\/json/i);
      expectError(res, 'invalid_request');
    });

    test('non-string caller_id, missing role, and non-object args fail cleanly', async () => {
      const payloads = [
        { caller_id: 123, role: 'parent', args: {} },
        { caller_id: null, role: 'parent', args: {} },
        { caller_id: 'P001', args: {} },
        { caller_id: 'P001', role: 'parent', args: 'bad' },
        { caller_id: 'P001', role: 'parent', args: [] },
        { caller_id: 'P001', role: 'parent', args: null },
      ];

      for (const payload of payloads) {
        const res = await request(app).post('/tools/list_students').send(payload);
        expectError(res, ['invalid_request', 'forbidden']);
      }
    });

    test('rejects unknown extra keys inside args while ignoring extra top-level metadata', async () => {
      const extraArgRes = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P001', role: 'parent', args: { student_id: 'ST001', extra: true } });
      expectError(extraArgRes, 'invalid_request');

      const extraTopRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'P001', role: 'parent', request_id: 'req-123', args: {} });
      expect(extraTopRes.status).toBe(200);
      expect(extraTopRes.body.data.students.map((s) => s.student_id)).toEqual(['ST001']);
    });

    test('invalid caller_id, unsupported roles, and role/caller mismatches fail closed with forbidden', async () => {
      for (const body of [
        { caller_id: 'FAKE', role: 'parent', args: {} },
        { caller_id: 'M01', role: 'mentor', args: {} },
        { caller_id: 'ST001', role: 'student', args: {} },
        { caller_id: 'P001', role: 'coach', args: {} },
        { caller_id: 'ST001', role: 'parent', args: {} },
        { caller_id: 'C01', role: 'teen', args: {} },
      ]) {
        const res = await request(app).post('/tools/list_students').send(body);
        expectError(res, 'forbidden');
      }
    });

    test('trims whitespace and normalizes casing on role, caller_id, and args.student_id', async () => {
      const res = await request(app)
        .post('/tools/get_roadmap')
        .send({
          caller_id: ' st001 ',
          role: ' Teen ',
          args: { student_id: ' st001 ' },
        });

      expect(res.status).toBe(200);
      expect(res.body.data.student_id).toBe('ST001');
    });

    test('non-string args and missing required fields return invalid_request', async () => {
      const r1 = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P001', role: 'parent', args: { student_id: 123 } });
      expectError(r1, 'invalid_request');

      const r2 = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'C01', role: 'coach', args: { name: 42 } });
      expectError(r2, 'invalid_request');

      const r3 = await request(app)
        .post('/tools/escalate_to_coach')
        .send({ caller_id: 'P001', role: 'parent', args: { student_id: 'ST001', reason: 'schedule' } });
      expectError(r3, 'invalid_request');
    });

    test('whitespace-only text, summary, reason, and query return invalid_request', async () => {
      const cases = [
        {
          tool: 'log_feedback',
          body: { caller_id: 'ST010', role: 'teen', args: { student_id: 'ST010', text: '   ' } },
        },
        {
          tool: 'escalate_to_coach',
          body: {
            caller_id: 'P009',
            role: 'parent',
            args: { student_id: 'ST009', reason: '   ', summary: 'Valid summary.' },
          },
        },
        {
          tool: 'escalate_to_coach',
          body: {
            caller_id: 'P009',
            role: 'parent',
            args: { student_id: 'ST009', reason: 'schedule', summary: '   ' },
          },
        },
        {
          tool: 'search_faqs',
          body: { caller_id: 'P001', role: 'parent', args: { query: '   ' } },
        },
      ];

      for (const c of cases) {
        const res = await request(app).post(`/tools/${c.tool}`).send(c.body);
        expectError(res, 'invalid_request');
      }
    });
  });

  describe('Authorization, Scoping & No Probing', () => {
    test('both parents P006 and P007 can access ST008 roadmap and sessions', async () => {
      for (const parentId of ['P006', 'P007']) {
        const roadmapRes = await request(app)
          .post('/tools/get_roadmap')
          .send({ caller_id: parentId, role: 'parent', args: { student_id: 'ST008' } });
        expect(roadmapRes.status).toBe(200);
        expect(roadmapRes.body.data.student_id).toBe('ST008');

        const sessionsRes = await request(app)
          .post('/tools/list_sessions')
          .send({ caller_id: parentId, role: 'parent', args: { student_id: 'ST008' } });
        expect(sessionsRes.status).toBe(200);
        expect(sessionsRes.body.data.sessions.length).toBeGreaterThan(0);
      }
    });

    test('non-sequential ID mapping: P005 accesses ST004 and P008 accesses ST007', async () => {
      const p005Ok = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P005', role: 'parent', args: { student_id: 'ST004' } });
      expect(p005Ok.status).toBe(200);

      const p005Denied = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P005', role: 'parent', args: { student_id: 'ST005' } });
      expectError(p005Denied, 'forbidden');

      const p008Ok = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P008', role: 'parent', args: { student_id: 'ST007' } });
      expect(p008Ok.status).toBe(200);
    });

    test('cross-parent, cross-coach, and cross-teen access denied', async () => {
      const r1 = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P001', role: 'parent', args: { student_id: 'ST002' } });
      expectError(r1, 'forbidden');

      const r2 = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'C01', role: 'coach', args: { student_id: 'ST003' } });
      expectError(r2, 'forbidden');

      const r3 = await request(app)
        .post('/tools/get_progress')
        .send({ caller_id: 'C02', role: 'coach', args: { student_id: 'ST001' } });
      expectError(r3, 'forbidden');

      const r4 = await request(app)
        .post('/tools/get_progress')
        .send({ caller_id: 'ST001', role: 'teen', args: { student_id: 'ST002' } });
      expectError(r4, 'forbidden');
    });

    test('no existence/state probing: P001 receives forbidden for S009, S006, and ST015', async () => {
      const s009Res = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P001',
          role: 'parent',
          args: { session_id: 'S009', new_datetime: '2026-12-28T17:30:00+05:30' },
        });
      expectError(s009Res, 'forbidden');

      const s006Res = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P001',
          role: 'parent',
          args: { session_id: 'S006', new_datetime: '2026-12-28T17:30:00+05:30' },
        });
      expectError(s006Res, 'forbidden');

      const st015Res = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P001', role: 'parent', args: { student_id: 'ST015' } });
      expectError(st015Res, 'forbidden');
    });
  });

  describe('Needs Clarification for Omitted student_id', () => {
    test('multi-student parent P004 omitting student_id gets needs_clarification', async () => {
      const calls = [
        { tool: 'get_roadmap', args: {} },
        { tool: 'list_sessions', args: {} },
        { tool: 'get_progress', args: {} },
        { tool: 'escalate_to_coach', args: { reason: 'schedule', summary: 'Need help.' } },
        { tool: 'log_feedback', args: { text: 'Good workshop.' } },
      ];

      for (const call of calls) {
        const res = await request(app)
          .post(`/tools/${call.tool}`)
          .send({ caller_id: 'P004', role: 'parent', args: call.args });

        expectError(res, 'needs_clarification');
        expect(res.body.error.message).toContain('ST005');
        expect(res.body.error.message).toContain('ST006');
      }
    });

    test('coach C02 omitting student_id on get_roadmap gets needs_clarification', async () => {
      const res = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'C02', role: 'coach', args: {} });

      expectError(res, 'needs_clarification');
    });

    test('single-student caller omitting student_id on get_roadmap returns error', async () => {
      const res = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'ST001', role: 'teen', args: {} });

      expectError(res, ['invalid_request', 'needs_clarification']);
    });
  });
});
