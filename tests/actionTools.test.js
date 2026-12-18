const { app, request, readLogText, readNewLogLines, expectError, setupResetHooks } = require('./testHelper');

describe('Action Tools: Reschedule, Escalate & Feedback', () => {
  setupResetHooks();

  describe('reschedule_session', () => {
    test('succeeds for P014 on S005, updates list_sessions order, returns summary: null, writes audit log', async () => {
      const baseline = readLogText().length;

      const res = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-24T17:30:00+05:30' },
        });

      expect(res.status).toBe(200);
      expect(res.body.data.session.session_id).toBe('S005');
      expect(res.body.data.session.start).toBe('2026-12-24T17:30:00+05:30');
      expect(res.body.data.session.summary).toBeNull();
      expect(res.body.data.session.mentor_id).toBeUndefined();

      const added = readNewLogLines(baseline);
      expect(added.length).toBe(1);
      expect(added[0].action).toBe('reschedule_session');
      expect(added[0].session_id).toBe('S005');
      expect(added[0].new_datetime).toBe('2026-12-24T17:30:00+05:30');

      const listRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P014', role: 'parent', args: { student_id: 'ST014', status: 'upcoming' } });
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.sessions.map((s) => s.session_id)).toEqual(['S005', 'S067']);
      expect(listRes.body.data.sessions[0].start).toBe('2026-12-24T17:30:00+05:30');
    });

    test('canonicalizes offset-less and UTC inputs to YYYY-MM-DDTHH:MM:SS+05:30 in response and audit log', async () => {
      const baseline = readLogText().length;

      const noOffsetRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-28T17:30' },
        });
      expect(noOffsetRes.status).toBe(200);
      expect(noOffsetRes.body.data.session.start).toBe('2026-12-28T17:30:00+05:30');

      const utcRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-28T13:00:00Z' },
        });
      expect(utcRes.status).toBe(200);
      expect(utcRes.body.data.session.start).toBe('2026-12-28T18:30:00+05:30');

      const added = readNewLogLines(baseline);
      expect(added.map((e) => e.new_datetime)).toEqual([
        '2026-12-28T17:30:00+05:30',
        '2026-12-28T18:30:00+05:30',
      ]);

      const listRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P014', role: 'parent', args: { student_id: 'ST014', status: 'upcoming' } });
      const s005 = listRes.body.data.sessions.find((s) => s.session_id === 'S005');
      expect(s005.start).toBe('2026-12-28T18:30:00+05:30');
    });

    test('returns needs_clarification for date-only new_datetime on eligible session', async () => {
      const res = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-28' },
        });

      expectError(res, 'needs_clarification');
    });

    test('checks eligibility before date-only clarification on S009 (cancelled), S006 (past), and S007 (<12h)', async () => {
      const cases = [
        { caller_id: 'P005', session_id: 'S009' },
        { caller_id: 'P002', session_id: 'S006' },
        { caller_id: 'P008', session_id: 'S007' },
      ];

      for (const c of cases) {
        const res = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: c.caller_id,
            role: 'parent',
            args: { session_id: c.session_id, new_datetime: '2026-12-28' },
          });
        expectError(res, 'invalid_request');
      }
    });

    test('rejects past target datetime, impossible date, past S006, cancelled S009, and <12h S007', async () => {
      const cases = [
        { caller_id: 'P014', session_id: 'S005', dt: '2026-12-20T10:00:00+05:30' },
        { caller_id: 'P014', session_id: 'S005', dt: '2027-02-30T17:00:00+05:30' },
        { caller_id: 'P002', session_id: 'S006', dt: '2026-12-28T17:30:00+05:30' },
        { caller_id: 'P005', session_id: 'S009', dt: '2026-12-28T17:30:00+05:30' },
        { caller_id: 'P008', session_id: 'S007', dt: '2026-12-27T17:00:00+05:30' },
      ];

      for (const c of cases) {
        const res = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: c.caller_id,
            role: 'parent',
            args: { session_id: c.session_id, new_datetime: c.dt },
          });
        expectError(res, 'invalid_request');
      }
    });

    test('rejects winter break targets, UTC rollover, 45-min spillover, and allows Jan 4 & moving S068 out', async () => {
      for (const dt of [
        '2027-01-01T16:00:00+05:30',
        '2026-12-29T20:00:00Z',
        '2026-12-29T23:30:00+05:30',
        '2027-01-03T23:30:00+05:30',
      ]) {
        const res = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: 'P014',
            role: 'parent',
            args: { session_id: 'S005', new_datetime: dt },
          });
        expectError(res, 'invalid_request');
      }

      const jan4Res = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2027-01-04T10:00:00+05:30' },
        });
      expect(jan4Res.status).toBe(200);

      const s068Res = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P015',
          role: 'parent',
          args: { session_id: 'S068', new_datetime: '2027-01-06T18:00:00+05:30' },
        });
      expect(s068Res.status).toBe(200);
      expect(s068Res.body.data.session.start).toBe('2027-01-06T18:00:00+05:30');
    });

    test('rejects mentor overlap, student overlap, and Saturday workshop conflicts', async () => {
      const mentorOverlap = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-29T18:15:00+05:30' },
        });
      expectError(mentorOverlap, 'invalid_request');

      const studentOverlap = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-26T18:15:00+05:30' },
        });
      expectError(studentOverlap, 'invalid_request');

      for (const dt of ['2026-12-26T11:30:00+05:30', '2027-01-09T11:00:00+05:30']) {
        const workshopRes = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: 'P014',
            role: 'parent',
            args: { session_id: 'S005', new_datetime: dt },
          });
        expectError(workshopRes, 'invalid_request');
      }
    });

    test('rejects same-time no-op (IST and equivalent UTC) with zero log writes', async () => {
      const baseline = readLogText().length;

      for (const dt of ['2026-12-29T16:30:00+05:30', '2026-12-29T11:00:00Z']) {
        const res = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: 'P014',
            role: 'parent',
            args: { session_id: 'S005', new_datetime: dt },
          });
        expectError(res, 'invalid_request');
      }

      expect(readNewLogLines(baseline)).toEqual([]);
    });

    test('enforces monthly cap (3 allowed, 4th rejected) and POST /reset clears cap', async () => {
      const slots = [
        '2026-12-24T17:30:00+05:30',
        '2026-12-24T19:00:00+05:30',
        '2026-12-28T15:00:00+05:30',
      ];

      for (const dt of slots) {
        const res = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: 'P014',
            role: 'parent',
            args: { session_id: 'S005', new_datetime: dt },
          });
        expect(res.status).toBe(200);
      }

      const fourthRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-28T19:00:00+05:30' },
        });
      expectError(fourthRes, 'invalid_request');

      const resetRes = await request(app).post('/reset');
      expect(resetRes.status).toBe(200);

      const afterResetRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' },
        });
      expect(afterResetRes.status).toBe(200);
    });

    test('forbids unrelated parent (P001 on S005), returns not_found for S999, invalid_request for bad format', async () => {
      const baseline = readLogText().length;

      const forbiddenRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P001',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' },
        });
      expectError(forbiddenRes, 'forbidden');
      expect(readNewLogLines(baseline)).toEqual([]);

      const missingRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S999', new_datetime: '2026-12-28T17:30:00+05:30' },
        });
      expectError(missingRes, 'not_found');

      const badDateRes = await request(app)
        .post('/tools/reschedule_session')
        .send({
          caller_id: 'P014',
          role: 'parent',
          args: { session_id: 'S005', new_datetime: 'not-a-date' },
        });
      expectError(badDateRes, 'invalid_request');
    });

    test('rejects invalid timezone offsets (+14:30, -14:30), fractional seconds, and empty session_id', async () => {
      for (const dt of [
        '2026-12-28T17:30:00+14:30',
        '2026-12-28T17:30:00-14:30',
        '2026-12-28T17:30:00.500+05:30',
      ]) {
        const res = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: 'P014',
            role: 'parent',
            args: { session_id: 'S005', new_datetime: dt },
          });
        expectError(res, 'invalid_request');
      }

      for (const sessionId of ['', '   ']) {
        const res = await request(app)
          .post('/tools/reschedule_session')
          .send({
            caller_id: 'P014',
            role: 'parent',
            args: { session_id: sessionId, new_datetime: '2026-12-28T17:30:00+05:30' },
          });
        expectError(res, 'invalid_request');
      }
    });
  });

  describe('escalate_to_coach', () => {
    test('routes P009 -> C02, P004 siblings -> C01/C02, accepts open-ended reasons, and logs', async () => {
      const baseline = readLogText().length;

      const p009Res = await request(app)
        .post('/tools/escalate_to_coach')
        .send({
          caller_id: 'P009',
          role: 'parent',
          args: {
            student_id: 'ST009',
            reason: 'mentor_change',
            summary: 'Timings clash with football practice.',
          },
        });
      expect(p009Res.status).toBe(200);
      expect(p009Res.body.data.task.coach_id).toBe('C02');
      expect(p009Res.body.data.task.task_id).toMatch(/^T-/);

      const st005Res = await request(app)
        .post('/tools/escalate_to_coach')
        .send({
          caller_id: 'P004',
          role: 'parent',
          args: { student_id: 'ST005', reason: 'schedule', summary: 'Timing update.' },
        });
      expect(st005Res.body.data.task.coach_id).toBe('C01');

      const st006Res = await request(app)
        .post('/tools/escalate_to_coach')
        .send({
          caller_id: 'P004',
          role: 'parent',
          args: { student_id: 'ST006', reason: 'schedule', summary: 'Timing update.' },
        });
      expect(st006Res.body.data.task.coach_id).toBe('C02');

      const wellbeingRes = await request(app)
        .post('/tools/escalate_to_coach')
        .send({
          caller_id: 'P006',
          role: 'parent',
          args: { student_id: 'ST008', reason: 'wellbeing', summary: 'Check-in requested.' },
        });
      expect(wellbeingRes.status).toBe(200);
      expect(wellbeingRes.body.data.task.reason).toBe('wellbeing');

      const refundRes = await request(app)
        .post('/tools/escalate_to_coach')
        .send({
          caller_id: 'P015',
          role: 'parent',
          args: { student_id: 'ST015', reason: 'refund', summary: 'Asking about refund window.' },
        });
      expect(refundRes.status).toBe(200);
      expect(refundRes.body.data.task.coach_id).toBe('C03');

      const added = readNewLogLines(baseline);
      expect(added.length).toBe(5);
      expect(added[0].task_id).toBe(p009Res.body.data.task.task_id);
    });

    test('forbids unrelated parent (P001 -> ST009) with zero log writes', async () => {
      const baseline = readLogText().length;

      const res = await request(app)
        .post('/tools/escalate_to_coach')
        .send({
          caller_id: 'P001',
          role: 'parent',
          args: { student_id: 'ST009', reason: 'mentor_change', summary: 'Unauthorized.' },
        });

      expectError(res, 'forbidden');
      expect(readNewLogLines(baseline)).toEqual([]);
    });
  });

  describe('log_feedback', () => {
    test('trims text, writes audit log, forbids unrelated caller, and escapes embedded newlines', async () => {
      const baseline = readLogText().length;

      const okRes = await request(app)
        .post('/tools/log_feedback')
        .send({
          caller_id: 'ST010',
          role: 'teen',
          args: { student_id: 'ST010', text: '  The last workshop was too fast.  ' },
        });
      expect(okRes.status).toBe(200);
      expect(okRes.body.data.feedback.student_id).toBe('ST010');
      expect(okRes.body.data.feedback.feedback_id).toMatch(/^FB-/);

      const injectedText = 'Great coach!\n{"action":"escalate_to_coach","fake":true}';
      const newlineRes = await request(app)
        .post('/tools/log_feedback')
        .send({
          caller_id: 'ST010',
          role: 'teen',
          args: { student_id: 'ST010', text: injectedText },
        });
      expect(newlineRes.status).toBe(200);

      const forbiddenRes = await request(app)
        .post('/tools/log_feedback')
        .send({
          caller_id: 'P001',
          role: 'parent',
          args: { student_id: 'ST010', text: 'Not my child.' },
        });
      expectError(forbiddenRes, 'forbidden');

      const added = readNewLogLines(baseline);
      expect(added.length).toBe(2);
      expect(added[0].text).toBe('The last workshop was too fast.');
      expect(added[1].text).toBe(injectedText);
    });
  });
});
