import type {CodegolfConfiguration} from '~/lib/schema.js';

/** The excess size (in bytes) over the reference solution at which the point of a language is halved */
export const CODEGOLF_REFERENCE_DECAY_BYTES = 8;

/** The ratio added to the total point per byte by which the reference solutions are beaten */
export const CODEGOLF_REFERENCE_BONUS_PER_BYTE = 0.05;

/**
 * The size of a submitted code: the UTF-8 byte length if `sizeUnit` is 'bytes',
 * otherwise the JavaScript string length (UTF-16 code units), which all the games before advent-2026 use.
 * Must agree with `isValidCodegolfSubmission` in firestore.rules.
 */
export const getCodegolfCodeSize = (code: string, config: Pick<CodegolfConfiguration, 'sizeUnit'>) => (
	config.sizeUnit === 'bytes' ? new TextEncoder().encode(code).length : code.length
);

/** Whether the game scores each language against the reference solution instead of the shortest code of all the players */
export const isCodegolfReferenceScoring = (config: Pick<CodegolfConfiguration, 'scoring'>) => config.scoring === 'reference';

/**
 * The point of a language in the reference scoring:
 * fullPoint × 8 / (max(0, size − referenceSize) + 8). Reaching the size of the reference solution gives the full point.
 */
export const getCodegolfReferenceLanguagePoint = (size: number, referenceSize: number, fullPoint: number) => (
	fullPoint * CODEGOLF_REFERENCE_DECAY_BYTES / (Math.max(0, size - referenceSize) + CODEGOLF_REFERENCE_DECAY_BYTES)
);

/** The number of bytes by which a code beats the reference solution (0 if it does not) */
export const getCodegolfBeatenBytes = (size: number, referenceSize: number) => Math.max(0, referenceSize - size);

/**
 * The total point in the reference scoring. The sum of the points of the languages is multiplied by
 * 1 + 0.05 × (the total number of bytes by which the reference solutions are beaten), but it never exceeds the maximum point.
 */
export const getCodegolfReferenceTotalPoint = (languagePointSum: number, beatenBytes: number, maxPoint: number) => (
	Math.min(maxPoint, languagePointSum * (1 + CODEGOLF_REFERENCE_BONUS_PER_BYTE * beatenBytes))
);

interface CodegolfLanguageRecord {

	/** The size of the shortest successful code of the language, or null if there is none */
	size: number | null,
}

/**
 * Calculates the points of a player in the reference scoring from the shortest code of each language.
 * A language without `referenceSize` gives the full point to any successful code.
 */
export const calculateCodegolfReferenceScore = (
	config: Pick<CodegolfConfiguration, 'languages'>,
	records: CodegolfLanguageRecord[],
	maxPoint: number,
) => {
	const fullPoint = maxPoint / config.languages.length;
	const languages = config.languages.map((language, i) => {
		const size = records[i]?.size ?? null;
		if (size === null) {
			return {point: 0, beatenBytes: 0};
		}
		const referenceSize = language.referenceSize ?? size;
		return {
			point: getCodegolfReferenceLanguagePoint(size, referenceSize, fullPoint),
			beatenBytes: getCodegolfBeatenBytes(size, referenceSize),
		};
	});
	const pointSum = languages.reduce((total, {point}) => total + point, 0);
	const beatenBytes = languages.reduce((total, language) => total + language.beatenBytes, 0);
	return {
		languages,
		beatenBytes,
		multiplier: 1 + CODEGOLF_REFERENCE_BONUS_PER_BYTE * beatenBytes,
		total: getCodegolfReferenceTotalPoint(pointSum, beatenBytes, maxPoint),
	};
};
