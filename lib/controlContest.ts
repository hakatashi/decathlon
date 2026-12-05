import type {ControlContestSecret, ControlContestTestcaseResult, ControlTraceCase, ControlTraceFile, ControlTraceRow, ExecutionResultItem} from '~/lib/schema.js';

type ControlContestTestcase = ControlContestSecret['testcases'][number];

const DEFAULT_TOTAL_TIME_LIMIT_SECONDS = 8;

/**
 * Orders the testcases as they are run by the judge: the public testcases first.
 * The program could leave information behind for later testcases, and only the public testcases report its stderr,
 * so a hidden testcase must never be run before a public one.
 */
export const sortControlContestTestcases = (testcases: ControlContestTestcase[]) => [
	...testcases.filter((testcase) => testcase.isPublic),
	...testcases.filter((testcase) => !testcase.isPublic),
];

/**
 * Returns the time limit of the whole judge (milliseconds) from the per-testcase time limits in the inputs.
 */
export const getControlContestTimeLimit = (testcases: ControlContestTestcase[]) => {
	let total = 0;
	for (const testcase of testcases) {
		let limit = DEFAULT_TOTAL_TIME_LIMIT_SECONDS;
		try {
			const input = JSON.parse(testcase.input) as {timeLimit?: {total?: unknown}};
			if (typeof input.timeLimit?.total === 'number' && Number.isFinite(input.timeLimit.total)) {
				limit = input.timeLimit.total;
			}
		} catch {
			// The judge reports the broken input as an error
		}
		// Margin for starting the judge and the program
		total += (limit + 1) * 1000;
	}
	return total + 30000;
};

/** The output of the judge for a testcase (see langs/control-contest/judge.py of diff-challenge) */
export interface ControlContestCaseOutput {
	name: string | null,
	score: number,
	failed: boolean,
	error: string | null,
	elapsed: number | null,
	result?: ControlTraceCase,
	stderr?: string,
}

export const parseControlContestCaseOutput = (stdout: string): ControlContestCaseOutput | null => {
	let data: unknown;
	try {
		data = JSON.parse(stdout);
	} catch {
		return null;
	}
	if (typeof data !== 'object' || data === null) {
		return null;
	}
	const output = data as Record<string, unknown>;
	if (typeof output.score !== 'number' || !Number.isFinite(output.score) || typeof output.failed !== 'boolean') {
		return null;
	}
	return {
		name: typeof output.name === 'string' ? output.name : null,
		score: output.score,
		failed: output.failed,
		error: typeof output.error === 'string' ? output.error : null,
		elapsed: typeof output.elapsed === 'number' ? output.elapsed : null,
		...(typeof output.result === 'object' && output.result !== null ? {result: output.result as ControlTraceCase} : {}),
		...(typeof output.stderr === 'string' ? {stderr: output.stderr} : {}),
	};
};

const STDERR_LIMIT = 2000;

/**
 * Aggregates the results of the judge. `testcases` must be in the order of the execution (sortControlContestTestcases).
 * Only the public testcases are reported individually; a testcase whose output cannot be read counts as failed.
 */
export const summarizeControlContestResults = (testcases: ControlContestTestcase[], results: ExecutionResultItem[]) => {
	const publicResults: ControlContestTestcaseResult[] = [];
	const traceCases: ControlTraceCase[] = [];
	const judgeErrors: {name: string, stderr: string}[] = [];
	let publicScore = 0;
	let hiddenScore = 0;
	let hiddenFailedCount = 0;

	for (const [i, testcase] of testcases.entries()) {
		const result = results.at(i);
		const output = result?.exitCode === 0 ? parseControlContestCaseOutput(result.stdout) : null;
		if (output === null) {
			// The judge itself failed (e.g. the time limit of the whole execution was exceeded)
			judgeErrors.push({name: testcase.name, stderr: result?.stderr.slice(0, 500) ?? ''});
		}
		const score = output?.score ?? 0;
		const failed = output?.failed ?? true;

		if (!testcase.isPublic) {
			hiddenScore += score;
			hiddenFailedCount += failed ? 1 : 0;
			continue;
		}

		publicScore += score;
		publicResults.push({
			name: testcase.name,
			isPublic: true,
			score,
			failed,
			error: output === null ? 'judge error' : output.error,
			duration: typeof output?.elapsed === 'number' ? Math.round(output.elapsed * 1000) : null,
			stderr: output?.stderr?.slice(0, STDERR_LIMIT) ?? null,
		});
		if (output?.result) {
			traceCases.push(output.result);
		}
	}

	return {
		publicResults,
		traceCases,
		publicScore,
		hiddenScore,
		hiddenCount: testcases.length - publicResults.length,
		hiddenFailedCount,
		judgeErrors,
	};
};

const ROW_KEYS = ['t', 'x', 'v', 'yx', 'yv', 'u', 'applied', 'd', 'friction'] as const;
const MAX_ROWS = 100000;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const parseRow = (value: unknown): ControlTraceRow | null => {
	if (typeof value !== 'object' || value === null) {
		return null;
	}
	const row = value as Record<string, unknown>;
	if (!isFiniteNumber(row.t) || !isFiniteNumber(row.x) || !isFiniteNumber(row.v) || !isFiniteNumber(row.u)) {
		return null;
	}
	const parsed = {} as ControlTraceRow;
	for (const key of ROW_KEYS) {
		const item = row[key];
		parsed[key] = isFiniteNumber(item) ? item : Number.NaN;
	}
	return parsed;
};

const parseRows = (data: Record<string, unknown>): ControlTraceRow[] | null => {
	if (
		!isFiniteNumber(data.dt) || data.dt <= 0 ||
		!isFiniteNumber(data.n) || data.n <= 0 || data.n > MAX_ROWS ||
		!Array.isArray(data.rows) || data.rows.length > data.n
	) {
		return null;
	}
	const rows: ControlTraceRow[] = [];
	for (const item of data.rows) {
		const row = parseRow(item);
		if (row === null) {
			return null;
		}
		rows.push(row);
	}
	return rows;
};

const parseCosts = (value: unknown) => {
	const costs: Record<string, number> = {};
	if (typeof value === 'object' && value !== null) {
		for (const [key, cost] of Object.entries(value)) {
			if (isFiniteNumber(cost)) {
				costs[key] = cost;
			}
		}
	}
	return costs;
};

const parseFinal = (value: unknown, rows: ControlTraceRow[], dt: number) => {
	const final = value as Record<string, unknown> | undefined;
	if (final && isFiniteNumber(final.x) && isFiniteNumber(final.v) && isFiniteNumber(final.t)) {
		return {t: final.t, x: final.x, v: final.v};
	}
	const last = rows.at(-1);
	return {t: rows.length * dt, x: last?.x ?? 0, v: last?.v ?? 0};
};

const getMaxAbs = (values: number[]) => Math.max(1, ...values.map((value) => Math.abs(value)));

const parseCase = (value: unknown): ControlTraceCase | null => {
	if (typeof value !== 'object' || value === null) {
		return null;
	}
	const data = value as Record<string, unknown>;
	const rows = parseRows(data);
	if (typeof data.id !== 'string' || !isFiniteNumber(data.score) || rows === null) {
		return null;
	}
	const dt = data.dt as number;
	const costs = parseCosts(data.costs);
	return {
		id: data.id,
		...(typeof data.label === 'string' ? {label: data.label} : {}),
		score: data.score,
		cost: isFiniteNumber(data.cost) ? data.cost : Object.values(costs).reduce((a, b) => a + b, 0),
		costs,
		failed: data.failed === true,
		error: typeof data.error === 'string' ? data.error : null,
		dt,
		n: data.n as number,
		target: isFiniteNumber(data.target) ? data.target : 0,
		u_max: isFiniteNumber(data.u_max) ? data.u_max : getMaxAbs(rows.map((row) => row.u)),
		limit: isFiniteNumber(data.limit) ? data.limit : getMaxAbs(rows.map((row) => row.x)),
		final: parseFinal(data.final, rows, dt),
		rows,
	};
};

/**
 * Validates a result file of the local judge (`judge.py --trace`) or a trace of a submission.
 * Throws an error with a message for the participant if the data is not in the expected format.
 */
export const parseControlTraceFile = (data: unknown): ControlTraceFile => {
	if (typeof data !== 'object' || data === null) {
		throw new Error('JSON オブジェクトではありません');
	}
	const file = data as Record<string, unknown>;
	if (file.version !== 1 || !Array.isArray(file.cases) || file.cases.length === 0) {
		throw new Error('ローカル採点器 (judge.py --trace) の出力形式ではありません');
	}
	const cases: ControlTraceCase[] = [];
	for (const item of file.cases) {
		const parsed = parseCase(item);
		if (parsed === null) {
			throw new Error('テストケースの形式が正しくありません');
		}
		cases.push(parsed);
	}
	return {
		version: 1,
		source: 'public',
		name: typeof file.name === 'string' ? file.name : '',
		cases,
	};
};
