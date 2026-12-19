import assert, {AssertionError} from 'node:assert';
import type {Timestamp, CollectionReference, DocumentReference} from 'firebase-admin/firestore';
import {onDocumentCreated} from 'firebase-functions/firestore';
import {info as logInfo} from 'firebase-functions/logger';
import {firstBy, groupBy, identity, last, reverse, sortBy, sum, zip} from 'remeda';
import type {BitflipProconConfiguration, BitflipProconRanking, BitflipProconSecret, BitflipProconSubmission, BitflipProconSubmissionCode, BitflipProconTestcaseStatus, CodegolfConfiguration, CodegolfSecret, ControlContestRanking, ControlContestSecret, ControlContestSubmission, ControlContestSubmissionTrace, CodegolfJudgeType, GameParticipation, CodegolfRanking, CodegolfSubmission, DiffConfiguration, EsolangBoxLanguage, EsolangConfiguration, EsolangRanking, EsolangSubmission, EsolangTestSubmission, Execution, Game, QuantumComputingConfiguration, QuantumComputingResult, QuantumComputingSubmission, ReversingDiffRanking, ReversingDiffSubmission, Score, SqlResult, SqlSubmission, SqlTestcaseResult} from '~/lib/schema.js';
import {db, storage} from './firebase.js';
import {countBitflips} from './lib/bitflip.js';
import {calculateCodegolfReferenceScore, isCodegolfReferenceScoring} from './lib/codegolf.js';
import {sortControlContestTestcases, summarizeControlContestResults} from './lib/controlContest.js';

const normalizeCodegolfOutput = (text: string, judgeType: CodegolfJudgeType) => {
	if (judgeType === 'ignore-newline-type') {
		return text
			.replaceAll('\r\n', '\n')
			.replace(/\n+$/, '');
	}
	if (judgeType === 'number-sequence-ignore-whitespaces') {
		return text
			.trim()
			.split(/\s+/)
			.map((s) => Number.parseFloat(s).toString())
			.join(' ');
	}
	return text.replaceAll(/\s/g, '');
};

const isTestcaseCorrect = (result: string, expected: string, judgeType: CodegolfJudgeType) => {
	const normalizedResult = normalizeCodegolfOutput(result, judgeType);
	const normalizedExpected = normalizeCodegolfOutput(expected, judgeType);
	return normalizedResult === normalizedExpected;
};

const parseQuantumComputingResult = (result: string, version: 1 | 2) => {
	const normalizedResult = result.trim();
	if (version === 1) {
		return [normalizedResult === 'CORRECT'];
	}
	if (version === 2) {
		const lines = normalizedResult.split('\n').map((line) => line.trim());
		const results: boolean[] = [];
		for (const line of lines) {
			if (line === 'CORRECT') {
				results.push(true);
			} else if (line === 'INCORRECT') {
				results.push(false);
			} else {
				throw new Error(`Invalid result: ${line}`);
			}
		}
		return results;
	}
	throw new AssertionError({message: 'Invalid version'});
};

const updateCodegolfRanking = async (gameId: string, game: Game) => {
	const submissionsRef = db.collection('games').doc(gameId).collection('submissions') as CollectionReference<CodegolfSubmission>;
	const submissionDocs = await submissionsRef.where('status', '==', 'success').get();
	const submissions = submissionDocs.docs.map((submission) => submission.data());

	interface RankedUser {
		id: string,
		size: number,
		score: number,
		rank: number,
		createdAt: Timestamp,
	}

	const config = game.configuration as CodegolfConfiguration;
	const isReferenceScoring = isCodegolfReferenceScoring(config);
	const languageRankings: RankedUser[][] = [];
	const usersSet = new Set<string>();

	for (const language of config.languages) {
		const filteredSubmissions =
			language.id === 'anything'
				? submissions
				: submissions.filter((s) => s.language === language.id);

		if (filteredSubmissions.length === 0) {
			languageRankings.push([]);
			continue;
		}

		const submissionsByUser = groupBy(filteredSubmissions, (submission) => submission.userId);

		const users = Object.entries(submissionsByUser).map(([userId, userSubmissions]) => {
			usersSet.add(userId);
			const shortestSubmission = firstBy(
				userSubmissions,
				[(submission) => submission.size, 'asc'],
				[(submission) => submission.createdAt.toMillis(), 'asc'],
			);
			return {id: userId, size: shortestSubmission.size, createdAt: shortestSubmission.createdAt};
		});
		const sortedUsers = reverse(sortBy(users, (user) => user.size));

		const firstUser = last(sortedUsers);
		assert(firstUser);
		const fullscore = 1 / firstUser.size;

		let previousSize: number | null = null;
		let previousRank = 0;
		const rankedUsers = sortedUsers.map((user, index) => {
			let rank = index;
			if (user.size === previousSize) {
				rank = previousRank;
			} else {
				previousRank = index;
			}

			previousSize = user.size;

			return {
				...user,
				rank,
				// The reference scoring is calculated below from the sizes of all the languages
				score: isReferenceScoring ? 0 : (1 / user.size) / fullscore * game.maxPoint / config.languages.length,
			};
		});

		languageRankings.push(rankedUsers);
	}

	// Games with per-participant runs break ties by the time from the participant's own start, not by the absolute time
	const participationStarts = new Map<string, number>();
	if (typeof game.duration === 'number') {
		const participationsRef = db.collection(`games/${gameId}/participations`) as CollectionReference<GameParticipation>;
		const participationDocs = await participationsRef.get();
		for (const participationDoc of participationDocs.docs) {
			const startedAt = participationDoc.data().startedAt as Timestamp | null;
			if (startedAt) {
				participationStarts.set(participationDoc.id, startedAt.toMillis());
			}
		}
	}

	const batch = db.batch();

	for (const userId of usersSet) {
		const languages = zip(config.languages, languageRankings).map(([language, rankedUsers]) => {
			assert(language && rankedUsers);
			const rankedUser = rankedUsers.find((user) => user.id === userId);
			if (rankedUser) {
				return {
					...rankedUser,
					languageId: language.id,
					hasScore: true,
				};
			}
			return {
				id: userId,
				size: 0,
				score: 0,
				rank: 0,
				languageId: language.id,
				hasScore: false,
				createdAt: null,
			};
		});

		let scoreSum = sum(languages.map(({score}) => score));
		let referenceScoreFields = {};
		if (isReferenceScoring) {
			const referenceScore = calculateCodegolfReferenceScore(
				config,
				languages.map((language) => ({size: language.hasScore ? language.size : null})),
				game.maxPoint,
			);
			for (const [i, language] of languages.entries()) {
				language.score = referenceScore.languages[i]?.point ?? 0;
			}
			scoreSum = referenceScore.total;
			referenceScoreFields = {beatenBytes: referenceScore.beatenBytes, multiplier: referenceScore.multiplier};
		}

		const updatedAt = firstBy(
			languages
				.map(({createdAt}) => createdAt)
				.filter((createdAt): createdAt is Timestamp => createdAt !== null)
				.map((createdAt) => createdAt.toDate()),
			[identity(), 'desc'],
		);

		const startedAt = participationStarts.get(userId);
		const updatedAtMillis = updatedAt?.getTime() ?? 0;
		const tiebreakScore = startedAt === undefined ? updatedAtMillis : Math.max(0, updatedAtMillis - startedAt);

		const rankingRef = db.doc(`games/${gameId}/ranking/${userId}`) as DocumentReference<CodegolfRanking>;
		batch.set(rankingRef, {
			athlon: game.athlon,
			userId,
			score: scoreSum,
			...referenceScoreFields,
			tiebreakScore,
			// @ts-expect-error: Date is compatible
			updatedAt,
			languages: languages.map((l) => ({
				size: l.size,
				score: l.score,
				rank: l.rank,
				hasScore: l.hasScore,
			})),
		});

		const scoreRef = db.doc(`games/${gameId}/scores/${userId}`) as DocumentReference<Score>;
		batch.set(scoreRef, {
			athlon: game.athlon,
			rawScore: scoreSum,
			tiebreakScore,
			user: userId,
		});
	}

	await batch.commit();
};

const updateQuantumComputingScore = async (gameId: string, userId: string, game: Game, submission: QuantumComputingSubmission) => {
	const config = game.configuration as QuantumComputingConfiguration;
	if (config.version === 1) {
		await db.runTransaction(async (transaction) => {
			const scoreRef = db.doc(`games/${gameId}/scores/${userId}`) as DocumentReference<Score>;
			const scoreDoc = await transaction.get(scoreRef);

			if (scoreDoc.exists) {
				return;
			}

			transaction.set(scoreRef, {
				athlon: submission.athlon,
				user: submission.userId,
				rawScore: game.maxRawScore,
				tiebreakScore: submission.createdAt.toMillis(),
			});
		});
	} else if (config.version === 2) {
		await db.runTransaction(async (transaction) => {
			const submissionsRef = db.collection(`games/${gameId}/submissions`) as CollectionReference<QuantumComputingSubmission>;
			const submissionDocs = await transaction.get(
				submissionsRef
					.where('userId', '==', userId)
					.where('status', '==', 'success'),
			);
			const solvedChallenges = new Map<string, number>();
			for (const submissionDoc of submissionDocs.docs) {
				const submissionData = submissionDoc.data();
				if (submissionData.challengeId) {
					const fastestSubmission = solvedChallenges.get(submissionData.challengeId) ?? Infinity;
					solvedChallenges.set(
						submissionData.challengeId,
						Math.min(fastestSubmission, submissionData.createdAt.toMillis()),
					);
				}
			}
			let score = 0;
			for (const challenge of solvedChallenges.keys()) {
				const challengeData = config.challenges.find((c) => c.id === challenge);
				if (challengeData) {
					score += challengeData.score;
				}
			}
			if (score > 0) {
				const scoreRef = db.doc(`games/${gameId}/scores/${userId}`) as DocumentReference<Score>;
				const tiebreakScore = Math.max(...solvedChallenges.values());
				transaction.set(scoreRef, {
					athlon: submission.athlon,
					user: userId,
					rawScore: score,
					tiebreakScore,
				});
			}
		});
	}
};

// --- Trigger 2: score and rank on execution result ---

const processReversingDiffExecution = async (
	game: Game,
	execution: Execution,
) => {
	const submissionRef = db.doc(`games/${execution.gameId}/submissions/${execution.submissionId}`) as DocumentReference<ReversingDiffSubmission>;
	const submissionDoc = await submissionRef.get();
	const submission = submissionDoc.data();
	if (!submission) {
		return;
	}

	const config = game.configuration as DiffConfiguration;
	const result = execution.results[0] ?? null;
	const stdout = result?.stdout ?? '';
	const stderr = result?.stderr ?? '';
	const duration = result?.durationMs ?? null;

	let error: string | null = execution.error;
	if (!error && !result) {
		error = 'No execution result';
	}
	if (!error && !(/^\d+$/).exec(stdout)) {
		error = 'stdout is not a valid format';
	}

	let score = error ? null : Number.parseInt(stdout);
	if (score !== null && !Number.isFinite(score)) {
		score = null;
	}

	await submissionRef.update({
		status: error ? 'error' : 'success',
		...(error ? {errorMessage: error} : {}),
		score,
		duration,
		stderr,
		stdout,
		executedAt: new Date(),
	});

	const submissionDocs = await (db.collection(`games/${execution.gameId}/submissions`) as CollectionReference<ReversingDiffSubmission>)
		.where('status', '==', 'success').get();
	const submissionsByUser = groupBy(submissionDocs.docs, (s) => s.data().userId);

	const mainFile = config.files.find((file) => file.isMain);
	if (!mainFile) {
		throw new AssertionError({message: 'Main file is not found'});
	}

	const [fileMetadata] = await storage.bucket().file(`assets/reversing-diff/${mainFile.filename}`).getMetadata();
	const fileSize = Number.parseInt(String(fileMetadata.size));
	logInfo(`correct file size: ${fileSize}`);

	const batch = db.batch();
	for (const [userId, submissions] of Object.entries(submissionsByUser)) {
		const minScoreSubmission = firstBy(
			submissions,
			[(s) => s.data().score ?? Infinity, 'asc'],
		).data();
		const rankingRef = db.doc(`games/${execution.gameId}/ranking/${minScoreSubmission.userId}`) as DocumentReference<ReversingDiffRanking>;
		batch.set(rankingRef, {
			athlon: submission.athlon,
			userId,
			score: minScoreSubmission.score!,
			createdAt: minScoreSubmission.createdAt,
		});

		const rawScore = Number.isNaN(fileSize) ? 0 : Math.max((fileSize - minScoreSubmission.score!) / fileSize, 0);
		logInfo(`user id: ${minScoreSubmission.userId}`);
		logInfo(`file size: ${fileSize}`);
		logInfo(`min score: ${minScoreSubmission.score}`);
		logInfo(`raw score: ${rawScore}`);

		const scoreRef = db.doc(`games/${execution.gameId}/scores/${minScoreSubmission.userId}`) as DocumentReference<Score>;
		batch.set(scoreRef, {
			athlon: submission.athlon,
			user: userId,
			rawScore,
			tiebreakScore: minScoreSubmission.createdAt.toMillis(),
		});
	}

	await batch.commit();
};

const BITFLIP_PROCON_OUTPUT_LIMIT = 1000;

const toUint8Array = (data: unknown): Uint8Array => {
	if (data instanceof Uint8Array) {
		return data;
	}
	if (data && typeof (data as {toUint8Array?: unknown}).toUint8Array === 'function') {
		return (data as {toUint8Array: () => Uint8Array}).toUint8Array();
	}
	return new Uint8Array(0);
};

const updateBitflipProconRanking = async (gameId: string, athlon: BitflipProconSubmission['athlon']) => {
	const submissionDocs = await (db.collection(`games/${gameId}/submissions`) as CollectionReference<BitflipProconSubmission>)
		.where('status', '==', 'success').get();
	const submissionsByUser = groupBy(submissionDocs.docs.map((s) => s.data()), (s) => s.userId);

	const bestSubmissions = Object.entries(submissionsByUser).flatMap(([userId, submissions]) => {
		const bestSubmission = firstBy(
			submissions,
			[(s) => s.score ?? Infinity, 'asc'],
			[(s) => s.createdAt.toMillis(), 'asc'],
		);
		return typeof bestSubmission.score === 'number' ? [{userId, bestSubmission, score: bestSubmission.score}] : [];
	});

	// The raw score is relative to the minimum bitflip count among all the participants,
	// so the scores of everyone are rewritten whenever a submission is judged.
	const minScore = Math.max(Math.min(...bestSubmissions.map(({score}) => score)), 1);

	const batch = db.batch();
	for (const {userId, bestSubmission, score} of bestSubmissions) {

		const rankingRef = db.doc(`games/${gameId}/ranking/${userId}`) as DocumentReference<BitflipProconRanking>;
		batch.set(rankingRef, {
			athlon,
			userId,
			score,
			createdAt: bestSubmission.createdAt,
		});

		// Fewer bitflips are better: the raw score is (minimum bitflips of all) / (own minimum bitflips), at most 1
		const scoreRef = db.doc(`games/${gameId}/scores/${userId}`) as DocumentReference<Score>;
		batch.set(scoreRef, {
			athlon,
			user: userId,
			rawScore: minScore / Math.max(score, 1),
			tiebreakScore: bestSubmission.createdAt.toMillis(),
		});
	}

	await batch.commit();
};

const processBitflipProconExecution = async (
	game: Game,
	execution: Execution,
) => {
	const submissionRef = db.doc(`games/${execution.gameId}/submissions/${execution.submissionId}`) as DocumentReference<BitflipProconSubmission>;
	const submissionDoc = await submissionRef.get();
	const submission = submissionDoc.data();
	if (!submission) {
		return;
	}

	const config = game.configuration as BitflipProconConfiguration;
	const mainFile = config.files.find((file) => file.isMain);
	if (!mainFile) {
		throw new AssertionError({message: 'Main file is not found'});
	}

	const secretRef = db.doc(`games/${execution.gameId}/secrets/bitflip-procon`) as DocumentReference<BitflipProconSecret>;
	const codeRef = db.doc(`games/${execution.gameId}/submissionCodes/${execution.submissionId}`) as DocumentReference<BitflipProconSubmissionCode>;
	const [secretDoc, codeDoc, [originalBinary]] = await Promise.all([
		secretRef.get(),
		codeRef.get(),
		storage.bucket().file(`assets/bitflip-procon/${mainFile.filename}`).download(),
	]);

	const testcases = secretDoc.data()?.testcases ?? [];
	const bitflips = countBitflips(originalBinary, toUint8Array(codeDoc.data()?.code));

	const testcaseResults: BitflipProconSubmission['testcases'] = testcases.map((testcase, i) => {
		const result = execution.results[i];

		let status: BitflipProconTestcaseStatus;
		if (execution.error || !result || result.exitCode !== 0) {
			status = 'error';
		} else if (isTestcaseCorrect(result.stdout, testcase.output, 'ignore-newline-type')) {
			status = 'success';
		} else {
			status = 'failed';
		}

		return {
			name: testcase.name,
			isSample: testcase.isSample,
			stdout: testcase.isSample && result ? result.stdout.slice(0, BITFLIP_PROCON_OUTPUT_LIMIT) : null,
			stderr: testcase.isSample && result ? result.stderr.slice(0, BITFLIP_PROCON_OUTPUT_LIMIT) : null,
			duration: result?.durationMs ?? null,
			status,
		};
	});

	let totalStatus: BitflipProconTestcaseStatus;
	if (testcaseResults.length === 0 || testcaseResults.some(({status}) => status === 'error')) {
		totalStatus = 'error';
	} else if (testcaseResults.some(({status}) => status === 'failed')) {
		totalStatus = 'failed';
	} else {
		totalStatus = 'success';
	}

	await submissionRef.update({
		status: totalStatus,
		...(execution.error ? {errorMessage: execution.error} : {}),
		bitflips,
		score: totalStatus === 'success' ? bitflips : null,
		testcases: testcaseResults,
		executedAt: new Date(),
	});

	if (totalStatus === 'success') {
		await updateBitflipProconRanking(execution.gameId, submission.athlon);
	}
};

// The best submission of each participant is the one with the highest score (the earliest one among ties)
const updateControlContestRanking = async (gameId: string, athlon: ControlContestSubmission['athlon']) => {
	const submissionDocs = await (db.collection(`games/${gameId}/submissions`) as CollectionReference<ControlContestSubmission>)
		.where('status', '==', 'success').get();
	const submissionsByUser = groupBy(submissionDocs.docs.map((s) => s.data()), (s) => s.userId);

	const batch = db.batch();
	for (const [userId, submissions] of Object.entries(submissionsByUser)) {
		const bestSubmission = firstBy(
			submissions,
			[(s) => s.score ?? -Infinity, 'desc'],
			[(s) => s.createdAt.toMillis(), 'asc'],
		);
		const score = bestSubmission.score;
		if (typeof score !== 'number') {
			continue;
		}

		const rankingRef = db.doc(`games/${gameId}/ranking/${userId}`) as DocumentReference<ControlContestRanking>;
		batch.set(rankingRef, {
			athlon,
			userId,
			score,
			createdAt: bestSubmission.createdAt,
		});

		const scoreRef = db.doc(`games/${gameId}/scores/${userId}`) as DocumentReference<Score>;
		batch.set(scoreRef, {
			athlon,
			user: userId,
			rawScore: score,
			tiebreakScore: bestSubmission.createdAt.toMillis(),
		});
	}

	await batch.commit();
};

const processControlContestExecution = async (
	execution: Execution,
) => {
	const submissionRef = db.doc(`games/${execution.gameId}/submissions/${execution.submissionId}`) as DocumentReference<ControlContestSubmission>;
	const submission = (await submissionRef.get()).data();
	if (!submission) {
		return;
	}

	const secretRef = db.doc(`games/${execution.gameId}/secrets/control-contest`) as DocumentReference<ControlContestSecret>;
	const testcases = sortControlContestTestcases((await secretRef.get()).data()?.testcases ?? []);

	const {publicResults, traceCases, publicScore, hiddenScore, hiddenCount, hiddenFailedCount, judgeErrors} =
		summarizeControlContestResults(testcases, execution.results);
	for (const {name, stderr} of judgeErrors) {
		logInfo(`control-contest: judge failed on ${name}: ${stderr}`);
	}
	const hasJudgeError = judgeErrors.length > 0;

	const status = execution.error || hasJudgeError || testcases.length === 0 ? 'error' : 'success';
	// The ranking uses the hidden testcases. Games without hidden testcases are ranked by the public ones.
	const totalScore = hiddenCount > 0 ? hiddenScore : publicScore;

	const traceRef = db.doc(`games/${execution.gameId}/submissionTraces/${execution.submissionId}`) as DocumentReference<ControlContestSubmissionTrace>;
	await traceRef.set({
		userId: submission.userId,
		trace: JSON.stringify({version: 1, source: 'public', name: execution.submissionId, cases: traceCases}),
	});

	await submissionRef.update({
		status,
		...(execution.error ? {errorMessage: execution.error} : {}),
		...(!execution.error && hasJudgeError ? {errorMessage: 'The judge failed to run some testcases'} : {}),
		score: status === 'success' ? totalScore : null,
		publicScore,
		testcases: publicResults,
		hiddenSummary: {count: hiddenCount, failedCount: hiddenFailedCount},
		executedAt: new Date(),
	});

	if (status === 'success') {
		await updateControlContestRanking(execution.gameId, submission.athlon);
	}
};

const processCodegolfExecution = async (
	game: Game,
	execution: Execution,
) => {
	const submissionRef = db.doc(`games/${execution.gameId}/submissions/${execution.submissionId}`) as DocumentReference<CodegolfSubmission>;
	const submissionDoc = await submissionRef.get();
	const submission = submissionDoc.data();
	if (!submission) {
		return;
	}

	const config = game.configuration as CodegolfConfiguration;

	// A game with a secret judges with all the testcases in it, whose non-sample ones are hidden.
	// Games without it (all the existing ones) use the testcases of the configuration, all of which are public.
	const secretRef = db.doc(`games/${execution.gameId}/secrets/codegolf`) as DocumentReference<CodegolfSecret>;
	const secretTestcases = (await secretRef.get()).data()?.testcases ?? [];
	const hasSecret = secretTestcases.length > 0;
	const testcases = hasSecret
		? secretTestcases
		: config.testcases.map((testcase, i) => ({name: `${i + 1}`, isSample: true, ...testcase}));

	type TestcaseStatus = 'error' | 'failed' | 'success';

	const testcaseResults: CodegolfSubmission['testcases'] = [];

	for (const [i, testcase] of testcases.entries()) {
		const result = execution.results[i] ?? null;

		const stdout = result?.stdout ?? '';
		const stderr = result?.stderr ?? '';
		const duration = result?.durationMs ?? null;

		let status: TestcaseStatus;
		if (execution.error) {
			status = 'error';
		} else if (isTestcaseCorrect(stdout, testcase.output, config.judgeType)) {
			status = 'success';
		} else {
			status = 'failed';
		}

		const isDisclosed = !hasSecret || testcase.isSample;
		testcaseResults.push({
			...(hasSecret ? {name: testcase.name, isSample: testcase.isSample} : {}),
			stdin: isDisclosed ? testcase.input : null,
			stdout: isDisclosed && result ? stdout : null,
			stderr: isDisclosed && result ? stderr : null,
			trace: null,
			duration,
			status,
		});
	}

	let totalStatus: TestcaseStatus;
	if (testcaseResults.some(({status}) => status === 'error')) {
		totalStatus = 'error';
	} else if (testcaseResults.some(({status}) => status === 'failed')) {
		totalStatus = 'failed';
	} else {
		totalStatus = 'success';
	}

	await submissionRef.update({
		status: totalStatus,
		...(execution.error ? {errorMessage: execution.error} : {}),
		testcases: testcaseResults,
		executedAt: new Date(),
	});

	await updateCodegolfRanking(execution.gameId, game);
};

const processQuantumComputingExecution = async (
	game: Game,
	execution: Execution,
) => {
	const submissionRef = db.doc(`games/${execution.gameId}/submissions/${execution.submissionId}`) as DocumentReference<QuantumComputingSubmission>;
	const submissionDoc = await submissionRef.get();
	const submission = submissionDoc.data();
	if (!submission) {
		return;
	}

	const config = game.configuration as QuantumComputingConfiguration;
	const result = execution.results[0] ?? null;
	const stdout = result?.stdout ?? '';
	const stderr = result?.stderr ?? '';
	const duration = result?.durationMs ?? null;

	let error: string | null = execution.error;
	if (!error && !result) {
		error = 'No execution result';
	}

	let isCorrect = false;
	if (!error) {
		try {
			const parseResults = parseQuantumComputingResult(stdout, config.version);
			isCorrect = parseResults.length > 0 && parseResults.every((res) => res === true);
		} catch (parseError) {
			error = `failed to parse stdout: ${parseError}`;
		}
	}

	let status: QuantumComputingResult = 'failed';
	if (error) {
		status = 'error';
	} else if (isCorrect) {
		status = 'success';
	}

	await submissionRef.update({
		status,
		...(error ? {errorMessage: error} : {}),
		duration,
		stderr,
		stdout,
		executedAt: new Date(),
	});

	if (status === 'success') {
		await updateQuantumComputingScore(execution.gameId, submission.userId, game, submission);
	}
};

const processSqlExecution = async (
	game: Game,
	execution: Execution,
) => {
	const submissionRef = db.doc(`games/${execution.gameId}/submissions/${execution.submissionId}`) as DocumentReference<SqlSubmission>;
	const submissionDoc = await submissionRef.get();
	const submission = submissionDoc.data();
	if (!submission) {
		return;
	}

	const result = execution.results[0] ?? null;
	const stdout = result?.stdout ?? '';
	const stderr = result?.stderr ?? '';
	const duration = result?.durationMs ?? null;
	logInfo({stdout, stderr, duration});

	let error: string | null = execution.error;
	if (!error && !result) {
		error = 'No execution result';
	}

	let testcaseResults: SqlTestcaseResult[] = [];
	let isCorrect = false;
	if (!error) {
		try {
			const parsedStdout = JSON.parse(stdout);
			// eslint-disable-next-line no-negated-condition
			if (!Array.isArray(parsedStdout)) {
				error = 'stdout is not a valid format';
			} else {
				testcaseResults = parsedStdout;
				isCorrect = testcaseResults.every((r) => r.status === 'CORRECT');
			}
		} catch {
			error = 'failed to parse stdout';
		}
	}

	let status: SqlResult = 'failed';
	if (error) {
		status = 'error';
	} else if (isCorrect) {
		status = 'success';
	}

	await submissionRef.update({
		status,
		...(error ? {errorMessage: error} : {}),
		duration,
		stderr,
		stdout,
		executedAt: new Date(),
		results: testcaseResults,
	});

	if (status === 'success') {
		db.runTransaction(async (transaction) => {
			const scoreRef = db.doc(`games/${execution.gameId}/scores/${submission.userId}`) as DocumentReference<Score>;
			const scoreDoc = await transaction.get(scoreRef);

			if (scoreDoc.exists) {
				return;
			}

			transaction.set(scoreRef, {
				athlon: submission.athlon,
				user: submission.userId,
				rawScore: game.maxRawScore,
				tiebreakScore: submission.createdAt.toMillis(),
			});
		});
	}
};

const processEsolangTestExecution = async (execution: Execution) => {
	const submissionRef = db.doc(
		`esolangTestSubmissions/${execution.submissionId}`,
	) as DocumentReference<EsolangTestSubmission>;

	const result = execution.results[0] ?? null;

	await submissionRef.update({
		status: execution.error ? 'error' : 'success',
		stdout: result?.stdout ?? null,
		stderr: result?.stderr ?? null,
		duration: result?.durationMs ?? null,
		...(execution.error ? {errorMessage: execution.error} : {}),
	});
};

const updateEsolangScore = async (gameId: string, game: Game, submission: EsolangSubmission) => {
	await db.runTransaction(async (transaction) => {
		const rankingRef = db.doc(`games/${gameId}/ranking/${submission.userId}`) as DocumentReference<EsolangRanking>;
		const rankingDoc = await transaction.get(rankingRef);
		const rankingData = rankingDoc.data();

		if (rankingData?.acquiredCells?.includes(submission.languageIndex)) {
			return;
		}

		const languageRef = db.collection('esolangBoxLanguages').doc(submission.languageId) as DocumentReference<EsolangBoxLanguage>;
		const languageDoc = await transaction.get(languageRef);
		const weight = languageDoc.data()?.weight ?? 1;

		const newScore = (rankingData?.score ?? 0) + weight;
		const newAcquiredCells = [...(rankingData?.acquiredCells ?? []), submission.languageIndex];

		transaction.set(rankingRef, {
			athlon: game.athlon,
			userId: submission.userId,
			score: newScore,
			acquiredCells: newAcquiredCells,
			// @ts-expect-error: Date is compatible with Timestamp
			updatedAt: new Date(),
		});

		const scoreRef = db.doc(`games/${gameId}/scores/${submission.userId}`) as DocumentReference<Score>;
		transaction.set(scoreRef, {
			athlon: game.athlon,
			user: submission.userId,
			rawScore: newScore,
			tiebreakScore: submission.createdAt.toMillis(),
		});
	});
};

const processEsolangExecution = async (game: Game, execution: Execution) => {
	const submissionRef = db.doc(
		`games/${execution.gameId}/submissions/${execution.submissionId}`,
	) as DocumentReference<EsolangSubmission>;
	const submissionDoc = await submissionRef.get();
	const submission = submissionDoc.data();
	if (!submission) {
		return;
	}

	const config = game.configuration as EsolangConfiguration;

	type TestcaseStatus = 'error' | 'failed' | 'success';

	const testcaseResults: {
		stdin: string,
		stdout: string | null,
		stderr: string | null,
		duration: number | null,
		status: TestcaseStatus,
	}[] = [];

	for (const [i, testcase] of config.testcases.entries()) {
		const result = execution.results[i] ?? null;
		const stdout = result?.stdout ?? '';
		const stderr = result?.stderr ?? '';
		const duration = result?.durationMs ?? null;

		let status: TestcaseStatus;
		if (execution.error) {
			status = 'error';
		} else if (isTestcaseCorrect(stdout, testcase.output, config.judgeType)) {
			status = 'success';
		} else {
			status = 'failed';
		}

		testcaseResults.push({
			stdin: testcase.input,
			stdout: result ? stdout : null,
			stderr: result ? stderr : null,
			duration,
			status,
		});
	}

	let totalStatus: TestcaseStatus;
	if (testcaseResults.some(({status}) => status === 'error')) {
		totalStatus = 'error';
	} else if (testcaseResults.some(({status}) => status === 'failed')) {
		totalStatus = 'failed';
	} else {
		totalStatus = 'success';
	}

	await submissionRef.update({
		status: totalStatus,
		...(execution.error ? {errorMessage: execution.error} : {}),
		testcases: testcaseResults,
		executedAt: new Date(),
	});

	if (totalStatus === 'success') {
		await updateEsolangScore(execution.gameId, game, submission);
	}
};

export const onExecutionCreated = onDocumentCreated(
	'executions/{submissionId}',
	async (event) => {
		if (!event.data?.exists) {
			return;
		}

		const execution = event.data.data() as Execution;

		// --- esolang test (no game context) ---
		if (execution.gameId === 'esolang-test') {
			await processEsolangTestExecution(execution);
			return;
		}

		const gameDoc = await db.collection('games').doc(execution.gameId).get();
		const game = gameDoc.data() as Game;

		// --- reversing-diff ---
		if (game.rule.path === 'gameRules/reversing-diff') {
			await processReversingDiffExecution(game, execution);
			return;
		}

		// --- bitflip-procon ---
		if (game.rule.path === 'gameRules/bitflip-procon') {
			await processBitflipProconExecution(game, execution);
			return;
		}

		// --- control-contest ---
		if (game.rule.path === 'gameRules/control-contest') {
			await processControlContestExecution(execution);
			return;
		}

		// --- codegolf ---
		if (game.rule.path === 'gameRules/codegolf') {
			await processCodegolfExecution(game, execution);
			return;
		}

		// --- quantum-computing ---
		if (game.rule.path === 'gameRules/quantum-computing') {
			await processQuantumComputingExecution(game, execution);
			return;
		}

		// --- sql ---
		if (game.rule.path === 'gameRules/sql') {
			await processSqlExecution(game, execution);
			return;
		}

		// --- esolang ---
		if (game.rule.path === 'gameRules/esolang') {
			await processEsolangExecution(game, execution);
		}
	},
);
