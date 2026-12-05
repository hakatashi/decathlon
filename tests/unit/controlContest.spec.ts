import {expect, test} from '@playwright/test';
import {getControlContestTimeLimit, parseControlContestCaseOutput, parseControlTraceFile, sortControlContestTestcases, summarizeControlContestResults} from '../../lib/controlContest.js';

const testcase = (name: string, isPublic: boolean, input = '{}') => ({name, isPublic, input});

test('public testcases are run before the hidden ones', () => {
	const sorted = sortControlContestTestcases([
		testcase('H00', false),
		testcase('P00', true),
		testcase('H01', false),
		testcase('P01', true),
	]);
	expect(sorted.map(({name}) => name)).toEqual(['P00', 'P01', 'H00', 'H01']);
});

test('the time limit of the judge is the sum of the per-testcase limits with margins', () => {
	expect(getControlContestTimeLimit([
		testcase('P00', true, JSON.stringify({timeLimit: {total: 4}})),
		testcase('H00', false),
		testcase('H01', false, 'broken'),
	])).toBe((4 + 1) * 1000 + (8 + 1) * 1000 * 2 + 30000);
});

test('the output of the judge is parsed', () => {
	expect(parseControlContestCaseOutput('{"name":"H00","score":512,"failed":false,"error":null,"elapsed":0.1}')).toEqual({
		name: 'H00',
		score: 512,
		failed: false,
		error: null,
		elapsed: 0.1,
	});
	expect(parseControlContestCaseOutput('')).toBeNull();
	expect(parseControlContestCaseOutput('{"score":"1","failed":false}')).toBeNull();
});

const row = (t: number) => ({t, x: 1 - t, v: -1, yx: 1 - t, yv: -1, u: 0.5, applied: 0.5, d: 0.1, friction: 0});

test('result files of the local judge are validated', () => {
	const file = parseControlTraceFile({
		version: 1,
		source: 'public',
		name: 'local',
		cases: [{
			id: 'P00',
			score: 900,
			cost: 0.1,
			costs: {position: 0.1, unknown: 'x'},
			failed: false,
			dt: 0.5,
			n: 2,
			target: 0,
			u_max: 5,
			limit: 10,
			final: {t: 1, x: 0, v: -1},
			rows: [row(0), row(0.5)],
		}],
	});
	expect(file.cases[0].rows).toHaveLength(2);
	expect(file.cases[0].costs).toEqual({position: 0.1});

	// Missing optional fields are filled in
	const minimal = parseControlTraceFile({version: 1, cases: [{id: 'P00', score: 0, dt: 0.5, n: 2, rows: [{t: 0, x: 3, v: 0, u: -2}]}]});
	expect(minimal.cases[0].limit).toBe(3);
	expect(minimal.cases[0].u_max).toBe(2);
	expect(minimal.cases[0].rows[0].d).toBeNaN();

	expect(file.cases[0].kind).toBe('cart');
	expect(file.cases[0].final).toEqual({t: 1, x: 0, v: -1});

	const tank = parseControlTraceFile({
		version: 1,
		cases: [{kind: 'tank', id: 'P00', score: 500, dt: 0.1, n: 2, target: 1, rows: [{t: 0, h: 0.5, y: 0.5, u: 1, out: 0.3}, {t: 0.1, h: 0.6, u: 1}]}],
	});
	expect(tank.cases[0].rows[1].out).toBeNaN();
	expect(tank.cases[0].final).toEqual({t: 0.2, h: 0.6});
	expect(tank.cases[0].limit).toBe(1);
	expect(() => parseControlTraceFile({version: 1, cases: [{kind: 'tank', id: 'P00', score: 0, dt: 0.1, n: 1, rows: [{t: 0, x: 1, v: 0, u: 0}]}]})).toThrow();
	expect(() => parseControlTraceFile({version: 1, cases: [{kind: 'rocket', id: 'P00', score: 0, dt: 0.1, n: 1, rows: []}]})).toThrow();

	expect(() => parseControlTraceFile(null)).toThrow();
	expect(() => parseControlTraceFile({version: 2, cases: []})).toThrow();
	expect(() => parseControlTraceFile({version: 1, cases: [{id: 'P00', score: 0, dt: 0.5, n: 1, rows: [row(0), row(0.5)]}]})).toThrow();
	expect(() => parseControlTraceFile({version: 1, cases: [{id: 'P00', score: 0, dt: 0.5, n: 2, rows: [{t: 0, x: 'a', v: 0, u: 0}]}]})).toThrow();
});

test('results are summarized without disclosing the hidden testcases individually', () => {
	const output = (score: number, failed: boolean, extra = {}) => ({
		stdout: JSON.stringify({score, failed, error: failed ? 'out of bounds' : null, elapsed: 0.0123, ...extra}),
		stderr: '',
		durationMs: 10,
		exitCode: 0,
	});
	const summary = summarizeControlContestResults(
		[testcase('P00', true), testcase('H00', false), testcase('H01', false), testcase('H02', false)],
		[
			output(700, false, {stderr: 'debug', result: {id: 'P00'}}),
			output(800, false),
			output(0, true),
			{stdout: '', stderr: 'Killed', durationMs: 0, exitCode: 137},
		],
	);
	expect(summary.publicScore).toBe(700);
	expect(summary.publicResults).toEqual([{name: 'P00', isPublic: true, score: 700, failed: false, error: null, duration: 12, stderr: 'debug'}]);
	expect(summary.traceCases).toHaveLength(1);
	expect(summary.hiddenScore).toBe(800);
	expect(summary.hiddenCount).toBe(3);
	expect(summary.hiddenFailedCount).toBe(2);
	expect(summary.judgeErrors).toEqual([{name: 'H02', stderr: 'Killed'}]);
});
