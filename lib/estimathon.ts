import type {EstimathonConfiguration} from '~/lib/schema.js';

export const DEFAULT_BASE_SCORE = 10;

/** The range of the slider, in powers of ten */
export const SLIDER_MIN_EXPONENT = 0;
export const SLIDER_MAX_EXPONENT = 15;

export interface Interval {
	min: number,
	max: number,
}

/** Whether a value can be an end of an interval: a positive integer */
export const isValidEnd = (value: number) => Number.isInteger(value) && value >= 1;

export const isValidInterval = ({min, max}: Interval) => isValidEnd(min) && isValidEnd(max) && max >= min;

/**
 * The score of an interval: floor(max / min).
 * A ratio within a rounding error of an integer counts as that integer, so that 0.3 / 0.1 (2.9999999999999996 in floating point) is 3.
 */
export const getIntervalScore = ({min, max}: Interval) => {
	const ratio = max / min;
	const rounded = Math.round(ratio);
	return Math.abs(ratio - rounded) <= rounded * 1e-12 ? rounded : Math.floor(ratio);
};

export const isInInterval = (value: number, {min, max}: Interval) => min <= value && value <= max;

export interface EstimathonProblemResult {
	problemId: string,
	interval: Interval | null,
	isCorrect: boolean,
	intervalScore: number | null,
}

/**
 * Calculates the score of estimathon: (baseScore + sum of floor(max / min) of the correct intervals) * 2^(number of the
 * problems whose interval is wrong or missing). Lower is better.
 */
export const calculateEstimathonScore = (
	configuration: Pick<EstimathonConfiguration, 'problems' | 'baseScore'>,
	answers: Record<string, Interval | undefined>,
) => {
	const results: EstimathonProblemResult[] = configuration.problems.map((problem) => {
		const answer = answers[problem.id];
		const interval = answer && isValidInterval(answer) ? {min: answer.min, max: answer.max} : null;
		const isCorrect = interval !== null && isInInterval(problem.answer, interval);
		return {problemId: problem.id, interval, isCorrect, intervalScore: interval === null ? null : getIntervalScore(interval)};
	});
	const correctSum = results.reduce((total, result) => total + (result.isCorrect ? result.intervalScore ?? 0 : 0), 0);
	const missedCount = results.filter((result) => !result.isCorrect).length;
	const baseScore = configuration.baseScore ?? DEFAULT_BASE_SCORE;
	return {
		rawScore: (baseScore + correctSum) * 2 ** missedCount,
		correctSum,
		missedCount,
		results,
	};
};

/** Rounds a value to the given number of significant digits */
export const roundToSignificantDigits = (value: number, digits = 3) => {
	if (!Number.isFinite(value) || value === 0) {
		return value;
	}
	return Number(value.toPrecision(digits));
};

/** The value at a position of the slider: an integer of about 3 significant digits */
export const exponentToValue = (exponent: number) => Math.round(roundToSignificantDigits(10 ** exponent));

export const valueToExponent = (value: number) => Math.min(SLIDER_MAX_EXPONENT, Math.max(SLIDER_MIN_EXPONENT, Math.log10(value)));

export type NumberNotation = 'standard' | 'scientific';

/**
 * Formats a positive number for display and editing.
 * `standard` writes all the digits (e.g. 1200000, 0.000015), `scientific` uses the exponent (e.g. 1.2e+6, 1.5e-5).
 */
export const formatEstimathonNumber = (value: number, notation: NumberNotation) => {
	if (!Number.isFinite(value)) {
		return '';
	}
	if (notation === 'scientific') {
		return value.toExponential();
	}
	return value.toLocaleString('en-US', {useGrouping: false, maximumSignificantDigits: 15});
};

/** Formats a number for display: in the standard notation if it is not too large or small, otherwise in the scientific notation */
export const formatEstimathonNumberAuto = (value: number) => (
	value === 0 || (Math.abs(value) >= 1e-4 && Math.abs(value) < 1e9)
		? formatEstimathonNumber(value, 'standard')
		: formatEstimathonNumber(value, 'scientific')
);

/** Parses a number written in either notation. Commas, underscores and spaces are ignored. Returns null if invalid. */
export const parseEstimathonNumber = (text: string): number | null => {
	const normalized = text.normalize('NFKC').replaceAll(/[\s,_]/g, '').replace(/[×x*]10\^/i, 'e');
	if (normalized === '' || !(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i).test(normalized)) {
		return null;
	}
	const value = Number(normalized);
	return Number.isFinite(value) ? value : null;
};

/**
 * Splits a positive number into the mantissa n (1 <= n < 10) and the exponent m of n × 10^m, as strings for editing.
 * The mantissa is rounded to 15 significant digits to hide floating point errors.
 */
export const splitScientific = (value: number) => {
	if (!Number.isFinite(value) || value <= 0) {
		return {mantissa: '', exponent: ''};
	}
	const [mantissa, exponent] = value.toExponential().split('e');
	return {mantissa: String(Number(Number(mantissa).toPrecision(15))), exponent: String(Number(exponent))};
};

/** Joins the mantissa and the exponent written as n × 10^m. Returns null if either is invalid. The exponent must be an integer. */
export const joinScientific = (mantissaText: string, exponentText: string): number | null => {
	const mantissa = parseEstimathonNumber(mantissaText);
	const exponent = exponentText.normalize('NFKC').replaceAll(/\s/g, '').replace(/^[−ー]/, '-');
	if (mantissa === null || !(/^[+-]?\d+$/).test(exponent)) {
		return null;
	}
	// Building the literal avoids the rounding error of mantissa * 10 ** exponent
	const value = Number(`${mantissa}e${Number(exponent)}`);
	return Number.isFinite(value) ? value : null;
};
