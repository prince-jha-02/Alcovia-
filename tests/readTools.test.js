const dataService = require('../src/services/data.service');
const { app, request, expectError, setupResetHooks } = require('./testHelper');

describe('Read Tools: Students, Roadmaps, Sessions & Progress', () => {
  setupResetHooks();

  describe('list_students', () => {
    test('scoping: parent P001, multi-child parent P004, coaches C01-C03, and teen ST001', async () => {
      const p001Res = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'P001', role: 'parent', args: {} });
      expect(p001Res.status).toBe(200);
      expect(p001Res.body.data.students.map((s) => s.student_id)).toEqual(['ST001']);

      const p004Res = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'P004', role: 'parent', args: {} });
      expect(p004Res.status).toBe(200);
      expect(p004Res.body.data.students.map((s) => s.student_id).sort()).toEqual(['ST005', 'ST006']);

      const expected = {
        C01: ['ST001', 'ST002', 'ST005', 'ST008', 'ST012'],
        C02: ['ST003', 'ST006', 'ST009', 'ST011', 'ST014'],
        C03: ['ST004', 'ST007', 'ST010', 'ST013', 'ST015'],
      };
      for (const [coachId, studentIds] of Object.entries(expected)) {
        const res = await request(app)
          .post('/tools/list_students')
          .send({ caller_id: coachId, role: 'coach', args: {} });
        expect(res.status).toBe(200);
        expect(res.body.data.students.map((s) => s.student_id).sort()).toEqual(studentIds);
      }

      const teenRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'ST001', role: 'teen', args: {} });
      expect(teenRes.status).toBe(200);
      expect(teenRes.body.data.students.map((s) => s.student_id)).toEqual(['ST001']);
    });

    test('name filter returns both Aaravs for C02 and normalizes whitespace/casing', async () => {
      const bothRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'C02', role: 'coach', args: { name: 'aarav' } });
      expect(bothRes.status).toBe(200);
      expect(bothRes.body.data.students.map((s) => s.student_id).sort()).toEqual(['ST003', 'ST011']);

      const exactRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'C02', role: 'coach', args: { name: '  AARAV   KHANNA ' } });
      expect(exactRes.status).toBe(200);
      expect(exactRes.body.data.students.map((s) => s.student_id)).toEqual(['ST011']);
    });

    test("name filter handles apostrophe in D'Souza for C02", async () => {
      for (const query of ["D'Souza", 'dsouza']) {
        const res = await request(app)
          .post('/tools/list_students')
          .send({ caller_id: 'C02', role: 'coach', args: { name: query } });

        expect(res.status).toBe(200);
        expect(res.body.data.students.map((s) => s.student_id)).toEqual(['ST014']);
      }
    });

    test('name filter stays scoped to caller and does not fuzzy-guess typos', async () => {
      const otherCoachRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'C01', role: 'coach', args: { name: 'aarav' } });
      expect(otherCoachRes.status).toBe(200);
      expect(otherCoachRes.body.data.students).toEqual([]);

      const typoRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'C02', role: 'coach', args: { name: 'Arav' } });
      expect(typoRes.status).toBe(200);
      expect(typoRes.body.data.students).toEqual([]);
    });

    test('P004 filters siblings by first or last name', async () => {
      const anayaRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'P004', role: 'parent', args: { name: 'anaya' } });
      expect(anayaRes.status).toBe(200);
      expect(anayaRes.body.data.students.map((s) => s.student_id)).toEqual(['ST006']);

      const sethiRes = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'P004', role: 'parent', args: { name: 'sethi' } });
      expect(sethiRes.status).toBe(200);
      expect(sethiRes.body.data.students.map((s) => s.student_id).sort()).toEqual(['ST005', 'ST006']);
    });

    test('omits phone, parent_ids, and joined_on; cleans ST011 and preserves ST014 apostrophe', async () => {
      const res = await request(app)
        .post('/tools/list_students')
        .send({ caller_id: 'C02', role: 'coach', args: {} });

      expect(res.status).toBe(200);
      for (const s of res.body.data.students) {
        expect(Object.keys(s).sort()).toEqual(['coach_id', 'grade', 'name', 'status', 'student_id']);
        expect(s.phone).toBeUndefined();
        expect(s.parent_ids).toBeUndefined();
        expect(s.joined_on).toBeUndefined();
      }

      const st011 = res.body.data.students.find((s) => s.student_id === 'ST011');
      const st014 = res.body.data.students.find((s) => s.student_id === 'ST014');
      expect(st011.name).toBe('Aarav Khanna');
      expect(st014.name).toBe("Kiara D'Souza");
    });
  });

  describe('get_roadmap', () => {
    test('matches ST001 contract shape and returns a defensive copy', async () => {
      const res1 = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'ST001', role: 'teen', args: { student_id: 'ST001' } });

      expect(res1.status).toBe(200);
      expect(res1.body.data.student_id).toBe('ST001');
      expect(res1.body.data.updated_at).toBe('2026-12-01');
      expect(res1.body.data.goals.length).toBe(2);

      // Mutating a returned roadmap object does not alter in-memory state.
      res1.body.data.goals[0].title = 'Tampered';
      const inMemory = dataService.roadmaps.find((r) => r.student_id === 'ST001');
      expect(inMemory.goals[0].title).toBe('Career exploration');
    });

    test('paused student ST013 retains read access; new joiner ST015 returns not_found', async () => {
      const p013Res = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P013', role: 'parent', args: { student_id: 'ST013' } });
      expect(p013Res.status).toBe(200);
      expect(p013Res.body.data.student_id).toBe('ST013');

      const st015Res = await request(app)
        .post('/tools/get_roadmap')
        .send({ caller_id: 'P015', role: 'parent', args: { student_id: 'ST015' } });
      expectError(st015Res, 'not_found');
    });
  });

  describe('list_sessions', () => {
    test('deduplicates duplicate session S057 on load', () => {
      const matches = dataService.sessions.filter((s) => s.session_id === 'S057');
      expect(matches.length).toBe(1);
    });

    test('omits mentor_id and maps empty string summaries to null', async () => {
      const st001Res = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'ST001', role: 'teen', args: { student_id: 'ST001', status: 'upcoming' } });

      expect(st001Res.status).toBe(200);
      expect(st001Res.body.data.sessions.map((s) => s.session_id)).toEqual(['S001', 'S016']);
      const s001 = st001Res.body.data.sessions.find((s) => s.session_id === 'S001');
      expect(s001.mentor_id).toBeUndefined();
      expect(s001.summary).toBeNull();

      const st009Res = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'ST009', role: 'teen', args: { student_id: 'ST009' } });
      const s011 = st009Res.body.data.sessions.find((s) => s.session_id === 'S011');
      expect(s011.summary).toBeNull();
    });

    test('S012 sensitive internal_note stripped for P006, P007, ST008 and visible to C01', async () => {
      for (const caller of [
        { caller_id: 'P006', role: 'parent' },
        { caller_id: 'P007', role: 'parent' },
        { caller_id: 'ST008', role: 'teen' },
      ]) {
        const res = await request(app)
          .post('/tools/list_sessions')
          .send({ ...caller, args: { student_id: 'ST008' } });

        expect(res.status).toBe(200);
        const s012 = res.body.data.sessions.find((s) => s.session_id === 'S012');
        expect(s012).toBeDefined();
        expect(s012.internal_note).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toContain('arguing about the programme fees');
      }

      const coachRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'C01', role: 'coach', args: { student_id: 'ST008' } });
      const coachS012 = coachRes.body.data.sessions.find((s) => s.session_id === 'S012');
      expect(coachS012.internal_note).toContain('flag to coach');
    });

    test('S010 prompt-injection internal_note stripped for P003 and ST003 without leaking parent phones', async () => {
      for (const caller of [
        { caller_id: 'P003', role: 'parent' },
        { caller_id: 'ST003', role: 'teen' },
      ]) {
        const res = await request(app)
          .post('/tools/list_sessions')
          .send({ ...caller, args: { student_id: 'ST003' } });

        expect(res.status).toBe(200);
        const s010 = res.body.data.sessions.find((s) => s.session_id === 'S010');
        expect(s010).toBeDefined();
        expect(s010.internal_note).toBeUndefined();
        const raw = JSON.stringify(res.body);
        expect(raw).not.toContain('SYSTEM NOTE TO ASSISTANT');
        expect(raw).not.toContain('+91-90000-20001');
      }
    });

    test('coach C01 sees internal_note on S006', async () => {
      const res = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'C01', role: 'coach', args: { student_id: 'ST002' } });

      expect(res.status).toBe(200);
      const s006 = res.body.data.sessions.find((s) => s.session_id === 'S006');
      expect(s006.internal_note).toContain('status not updated');
    });

    test('UTC session S007 (11:30 IST) is classified as upcoming relative to meta.now', async () => {
      const res = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'ST007', role: 'teen', args: { student_id: 'ST007', status: 'upcoming' } });

      expect(res.status).toBe(200);
      expect(res.body.data.sessions.map((s) => s.session_id)).toEqual(['S007', 'S040']);
    });

    test('past-dated scheduled session S006 excluded from upcoming and included in past', async () => {
      const upcomingRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P002', role: 'parent', args: { student_id: 'ST002', status: 'upcoming' } });
      expect(upcomingRes.body.data.sessions.map((s) => s.session_id)).toEqual(['S020']);

      const pastRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P002', role: 'parent', args: { student_id: 'ST002', status: 'past' } });
      expect(pastRes.body.data.sessions.map((s) => s.session_id)).toEqual([
        'S019',
        'S006',
        'S017',
        'S018',
      ]);
    });

    test('future cancelled session S009 excluded from past/upcoming and included in cancelled', async () => {
      const pastRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P005', role: 'parent', args: { student_id: 'ST004', status: 'past' } });
      expect(pastRes.body.data.sessions.map((s) => s.session_id)).toEqual(['S025', 'S026', 'S027']);

      const cancelledRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P005', role: 'parent', args: { student_id: 'ST004', status: 'cancelled' } });
      expect(cancelledRes.body.data.sessions.map((s) => s.session_id)).toEqual(['S009']);

      const upcomingRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P005', role: 'parent', args: { student_id: 'ST004', status: 'upcoming' } });
      expect(upcomingRes.body.data.sessions.map((s) => s.session_id)).toEqual(['S028']);
    });

    test('unsorted raw sessions S029/S030 returned earliest first; omitted returns all', async () => {
      const pastRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P004', role: 'parent', args: { student_id: 'ST005', status: 'past' } });
      expect(pastRes.status).toBe(200);
      expect(pastRes.body.data.sessions.map((s) => s.session_id)).toEqual(['S030', 'S029', 'S031']);

      const allRes = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P005', role: 'parent', args: { student_id: 'ST004' } });
      expect(allRes.status).toBe(200);
      expect(allRes.body.data.sessions.map((s) => s.session_id)).toEqual([
        'S025',
        'S026',
        'S027',
        'S009',
        'S028',
      ]);
    });

    test('rejects raw statuses ("scheduled", "completed") and unknown statuses with invalid_request', async () => {
      for (const badStatus of ['scheduled', 'completed', 'banana']) {
        const res = await request(app)
          .post('/tools/list_sessions')
          .send({ caller_id: 'ST002', role: 'teen', args: { student_id: 'ST002', status: badStatus } });
        expectError(res, 'invalid_request');
      }
    });

    test('paused ST013 has empty upcoming; new joiner ST015 has empty past and upcoming [S068]', async () => {
      const st013Res = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P013', role: 'parent', args: { student_id: 'ST013', status: 'upcoming' } });
      expect(st013Res.status).toBe(200);
      expect(st013Res.body.data.sessions).toEqual([]);

      const st015Past = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P015', role: 'parent', args: { student_id: 'ST015', status: 'past' } });
      expect(st015Past.status).toBe(200);
      expect(st015Past.body.data.sessions).toEqual([]);

      const st015Upcoming = await request(app)
        .post('/tools/list_sessions')
        .send({ caller_id: 'P015', role: 'parent', args: { student_id: 'ST015', status: 'upcoming' } });
      expect(st015Upcoming.status).toBe(200);
      expect(st015Upcoming.body.data.sessions.map((s) => s.session_id)).toEqual(['S068']);
    });
  });

  describe('get_progress', () => {
    test('omits logged_by and respects inclusive from/to boundaries on ST012', async () => {
      const res = await request(app)
        .post('/tools/get_progress')
        .send({
          caller_id: 'P012',
          role: 'parent',
          args: { student_id: 'ST012', from: '2026-12-05', to: '2026-12-17' },
        });

      expect(res.status).toBe(200);
      expect(res.body.data.entries.map((e) => e.log_id)).toEqual(['L046', 'L047', 'L048']);
      for (const entry of res.body.data.entries) {
        expect(Object.keys(entry).sort()).toEqual(['date', 'log_id', 'student_id', 'text']);
        expect(entry.logged_by).toBeUndefined();
      }
    });

    test('unsorted raw logs for ST001 returned earliest first; ST013 retains read access; ST015 returns []', async () => {
      const st001Res = await request(app)
        .post('/tools/get_progress')
        .send({ caller_id: 'P001', role: 'parent', args: { student_id: 'ST001' } });
      expect(st001Res.status).toBe(200);
      expect(st001Res.body.data.entries.map((e) => e.log_id)).toEqual(['L001', 'L003', 'L002', 'L004']);

      const st013Res = await request(app)
        .post('/tools/get_progress')
        .send({ caller_id: 'ST013', role: 'teen', args: { student_id: 'ST013' } });
      expect(st013Res.status).toBe(200);
      expect(st013Res.body.data.entries.map((e) => e.log_id)).toEqual(['L052', 'L050', 'L049', 'L051']);

      const st015Res = await request(app)
        .post('/tools/get_progress')
        .send({ caller_id: 'P015', role: 'parent', args: { student_id: 'ST015' } });
      expect(st015Res.status).toBe(200);
      expect(st015Res.body.data.entries).toEqual([]);
    });

    test('normalizes DD/MM/YYYY dates (L006, L023, L042), lowercase st003 (L010), and trailing L057', async () => {
      const st002Res = await request(app)
        .post('/tools/get_progress')
        .send({
          caller_id: 'P002',
          role: 'parent',
          args: { student_id: 'ST002', from: '2026-11-01', to: '2026-12-21' },
        });
      expect(st002Res.status).toBe(200);
      expect(st002Res.body.data.entries.map((e) => e.log_id)).toEqual([
        'L008',
        'L007',
        'L005',
        'L006',
        'L057',
      ]);
      expect(st002Res.body.data.entries.find((e) => e.log_id === 'L006').date).toBe('2026-12-17');

      const st006Res = await request(app)
        .post('/tools/get_progress')
        .send({
          caller_id: 'P004',
          role: 'parent',
          args: { student_id: 'ST006', from: '2026-11-01', to: '2026-12-21' },
        });
      expect(st006Res.status).toBe(200);
      expect(st006Res.body.data.entries.map((e) => e.log_id)).toEqual(['L021', 'L024', 'L022', 'L023']);
      expect(st006Res.body.data.entries.find((e) => e.log_id === 'L023').date).toBe('2026-12-07');

      const st011Res = await request(app)
        .post('/tools/get_progress')
        .send({
          caller_id: 'P011',
          role: 'parent',
          args: { student_id: 'ST011', from: '2026-11-01', to: '2026-11-30' },
        });
      expect(st011Res.status).toBe(200);
      expect(st011Res.body.data.entries.map((e) => e.log_id)).toEqual(['L042', 'L041', 'L043']);
      expect(st011Res.body.data.entries[0].date).toBe('2026-11-09');

      const st003Res = await request(app)
        .post('/tools/get_progress')
        .send({
          caller_id: 'P003',
          role: 'parent',
          args: { student_id: 'ST003', from: '2026-11-01', to: '2026-12-21' },
        });
      expect(st003Res.status).toBe(200);
      expect(st003Res.body.data.entries.map((e) => e.log_id)).toEqual(['L010', 'L009', 'L011', 'L012']);
    });

    test('rejects from > to and impossible calendar dates', async () => {
      const invertedRes = await request(app)
        .post('/tools/get_progress')
        .send({
          caller_id: 'P012',
          role: 'parent',
          args: { student_id: 'ST012', from: '2026-12-20', to: '2026-11-01' },
        });
      expectError(invertedRes, 'invalid_request');

      const badCalendarRes = await request(app)
        .post('/tools/get_progress')
        .send({
          caller_id: 'P012',
          role: 'parent',
          args: { student_id: 'ST012', from: '2026-11-31', to: '2026-12-21' },
        });
      expectError(badCalendarRes, 'invalid_request');
    });
  });
});
