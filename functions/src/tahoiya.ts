import {FieldValue} from 'firebase-admin/firestore';
import type {CollectionReference, DocumentReference, Transaction} from 'firebase-admin/firestore';
import {HttpsError, onCall} from 'firebase-functions/https';
import type {
	Athlon,
	Game,
	Score,
	TahoiyaConfiguration,
	TahoiyaGuess,
	TahoiyaGuessView,
	TahoiyaMeaning,
	TahoiyaOverview,
	TahoiyaSecret,
	TahoiyaState,
} from '~/lib/schema.js';
import {db} from './firebase.js';
import {isGamePublished} from './lib/advent.js';
import {
	aggregateVotes,
	buildChoices,
	calculateTahoiyaRawScore,
	DEFAULT_MAX_DECOYS,
	getMeaningId,
	getRegistrationEndAt,
	gradeAnswers,
	selectDecoys,
} from './lib/tahoiya.js';

const getRefs = (gameId: string, uid: string) => ({
	game: db.collection('games').doc(gameId) as DocumentReference<Game>,
	secret: db.doc(`games/${gameId}/secrets/tahoiya`) as DocumentReference<TahoiyaSecret>,
	guess: db.doc(`games/${gameId}/tahoiyaGuesses/${uid}`) as DocumentReference<TahoiyaGuess>,
	state: db.doc(`games/${gameId}/tahoiyaState/state`) as DocumentReference<TahoiyaState>,
	meanings: db.collection(`games/${gameId}/tahoiyaMeanings`) as CollectionReference<TahoiyaMeaning>,
	guesses: db.collection(`games/${gameId}/tahoiyaGuesses`) as CollectionReference<TahoiyaGuess>,
});

const parseRequest = (data: unknown, uid: string | undefined) => {
	if (typeof uid !== 'string') {
		throw new HttpsError('unauthenticated', 'ログインしてください');
	}
	const {gameId} = (data ?? {}) as {gameId?: unknown};
	if (typeof gameId !== 'string' || gameId === '') {
		throw new HttpsError('invalid-argument', 'gameId is required');
	}
	return {gameId, uid};
};

const loadGame = async (transaction: Transaction, gameRef: DocumentReference<Game>) => {
	const game = (await transaction.get(gameRef)).data();
	if (!game || game.rule.path !== 'gameRules/tahoiya') {
		throw new HttpsError('not-found', '競技が見つかりません');
	}
	const athlon = (await transaction.get(db.doc(game.athlon.path) as DocumentReference<Athlon>)).data();
	if (!athlon) {
		throw new HttpsError('not-found', '競技が見つかりません');
	}
	return {game, athlon, config: game.configuration as TahoiyaConfiguration};
};

/** Throws unless the guessing phase is open: the game is published, registration is closed and the game has not ended */
const assertGuessingOpen = (game: Game, athlon: Athlon, now: number) => {
	const config = game.configuration as TahoiyaConfiguration;
	const registrationEndAt = getRegistrationEndAt(config);
	if (!isGamePublished(game, now) || registrationEndAt === null || now < registrationEndAt) {
		throw new HttpsError('failed-precondition', 'まだ意味を当てるフェーズではありません');
	}
	if ((game.endAt && game.endAt.toMillis() <= now) || athlon.endAt.toMillis() <= now) {
		throw new HttpsError('failed-precondition', '競技は終了しています');
	}
};

const buildView = (
	guess: TahoiyaGuess,
	{config, secret, state}: {config: TahoiyaConfiguration, secret: TahoiyaSecret | undefined, state: TahoiyaState | undefined},
): TahoiyaGuessView => {
	const rubyOf = (wordId: string) => config.words.find((word) => word.id === wordId)?.ruby ?? '';

	if (guess.answers === null) {
		return {
			status: 'answering',
			questions: guess.questions.map((question) => ({
				wordId: question.wordId,
				ruby: rubyOf(question.wordId),
				choices: question.choices.map((choice) => choice.text),
			})),
		};
	}

	const answers = guess.answers;
	return {
		status: 'answered',
		correctCount: guess.correctCount ?? 0,
		pickedCount: state?.pickedCounts?.[guess.userId] ?? 0,
		results: guess.questions.map((question, index) => {
			const secretWord = secret?.words.find((word) => word.id === question.wordId);
			return {
				wordId: question.wordId,
				ruby: rubyOf(question.wordId),
				word: secretWord?.word ?? '',
				meaning: secretWord?.meaning ?? '',
				source: secretWord?.source ?? '',
				sourceUrl: secretWord?.sourceUrl ?? null,
				answer: answers[index],
				choices: question.choices,
			};
		}),
	};
};

/**
 * Returns the questions of the guessing phase for the caller, or their results if they have already answered.
 * With `create: true`, the questions are created if they do not exist yet (this fixes the decoys shown to the caller).
 * Returns null if the caller has not started and `create` is not set.
 */
export const getTahoiyaGuess = onCall((request): Promise<TahoiyaGuessView | null> => {
	const {gameId, uid} = parseRequest(request.data, request.auth?.uid);
	const create = (request.data as {create?: unknown}).create === true;
	const refs = getRefs(gameId, uid);

	return db.runTransaction(async (transaction) => {
		const {game, athlon, config} = await loadGame(transaction, refs.game);
		const secret = (await transaction.get(refs.secret)).data();
		const state = (await transaction.get(refs.state)).data();
		const guessSnapshot = await transaction.get(refs.guess);
		const existingGuess = guessSnapshot.data();

		if (existingGuess) {
			return buildView(existingGuess, {config, secret, state});
		}
		if (!create) {
			return null;
		}

		assertGuessingOpen(game, athlon, Date.now());
		if (!secret) {
			throw new HttpsError('failed-precondition', '問題が準備されていません');
		}

		const meanings = await transaction.get(refs.meanings);
		const exposures = {...state?.exposures};
		const maxDecoys = config.maxDecoys ?? DEFAULT_MAX_DECOYS;

		const questions: TahoiyaGuess['questions'] = [];
		for (const word of config.words) {
			const secretWord = secret.words.find(({id}) => id === word.id);
			if (!secretWord) {
				continue;
			}
			const candidates = meanings.docs
				.filter((meaning) => meaning.data().wordId === word.id && meaning.data().userId !== uid)
				.map((meaning) => ({id: meaning.id, userId: meaning.data().userId, meaning: meaning.data().meaning}));
			const decoys = selectDecoys(candidates, {exposures, trueMeaning: secretWord.meaning, maxDecoys});
			for (const decoy of decoys) {
				exposures[decoy.id] = (exposures[decoy.id] ?? 0) + 1;
			}
			questions.push({wordId: word.id, choices: buildChoices(secretWord.meaning, decoys)});
		}

		const guess: TahoiyaGuess = {
			userId: uid,
			questions,
			answers: null,
			correctCount: null,
			createdAt: FieldValue.serverTimestamp() as TahoiyaGuess['createdAt'],
			answeredAt: null,
		};
		transaction.set(refs.guess, guess);
		transaction.set(refs.state, {exposures}, {merge: true});

		return buildView(guess, {config, secret, state});
	});
});

/**
 * Grades the answers of the caller, updates the scores of the caller and of the authors of the picked meanings,
 * and returns the results.
 */
export const submitTahoiyaGuess = onCall((request): Promise<TahoiyaGuessView> => {
	const {gameId, uid} = parseRequest(request.data, request.auth?.uid);
	const {answers} = request.data as {answers?: unknown};
	const refs = getRefs(gameId, uid);

	return db.runTransaction(async (transaction) => {
		const {game, athlon, config} = await loadGame(transaction, refs.game);
		const secret = (await transaction.get(refs.secret)).data();
		const state = (await transaction.get(refs.state)).data();
		const guess = (await transaction.get(refs.guess)).data();

		if (!guess) {
			throw new HttpsError('failed-precondition', '回答を開始していません');
		}
		if (guess.answers !== null) {
			throw new HttpsError('already-exists', '既に回答済みです');
		}
		assertGuessingOpen(game, athlon, Date.now());

		if (
			!Array.isArray(answers) ||
			answers.length !== guess.questions.length ||
			!answers.every((answer, index) => Number.isInteger(answer) && answer >= 0 && answer < guess.questions[index].choices.length)
		) {
			throw new HttpsError('invalid-argument', 'すべての単語について選択肢を選んでください');
		}

		const {correctCount, pickedUserIds} = gradeAnswers(guess.questions, answers as number[]);

		const correctCounts = {...state?.correctCounts, [uid]: correctCount};
		const pickedCounts = {...state?.pickedCounts};
		for (const pickedUserId of pickedUserIds) {
			pickedCounts[pickedUserId] = (pickedCounts[pickedUserId] ?? 0) + 1;
		}

		const answeredGuess: TahoiyaGuess = {
			...guess,
			answers: answers as number[],
			correctCount,
			answeredAt: FieldValue.serverTimestamp() as TahoiyaGuess['answeredAt'],
		};
		transaction.set(refs.guess, answeredGuess);
		transaction.set(refs.state, {correctCounts, pickedCounts}, {merge: true});

		for (const userId of new Set([uid, ...pickedUserIds])) {
			const scoreRef = db.doc(`games/${gameId}/scores/${userId}`) as DocumentReference<Score>;
			transaction.set(scoreRef, {
				athlon: game.athlon,
				rawScore: calculateTahoiyaRawScore(correctCounts[userId] ?? 0, pickedCounts[userId] ?? 0),
				tiebreakScore: 0,
				user: userId,
			});
		}

		return buildView(answeredGuess, {config, secret, state: {exposures: state?.exposures ?? {}, correctCounts, pickedCounts}});
	});
});

/**
 * Returns all the registered meanings and who picked which choice.
 * Available to participants who have answered, to game admins and to everyone after the game has ended.
 */
export const getTahoiyaOverview = onCall(async (request): Promise<TahoiyaOverview> => {
	const {gameId, uid} = parseRequest(request.data, request.auth?.uid);
	const refs = getRefs(gameId, uid);

	const game = (await refs.game.get()).data();
	if (!game || game.rule.path !== 'gameRules/tahoiya') {
		throw new HttpsError('not-found', '競技が見つかりません');
	}
	const athlon = (await (db.doc(game.athlon.path) as DocumentReference<Athlon>).get()).data();
	const config = game.configuration as TahoiyaConfiguration;

	const now = Date.now();
	const isGameAdmin = game.admins?.includes(uid) === true;
	const isEnded = Boolean(game.endAt && game.endAt.toMillis() <= now) || (athlon !== undefined && athlon.endAt.toMillis() <= now);
	if (!isGameAdmin && !isEnded) {
		const ownGuess = (await refs.guess.get()).data();
		if (!ownGuess || ownGuess.answers === null) {
			throw new HttpsError('permission-denied', '回答を送信すると閲覧できます');
		}
	}

	const [secretSnapshot, stateSnapshot, meaningsSnapshot, guessesSnapshot] = await Promise.all([
		refs.secret.get(),
		refs.state.get(),
		refs.meanings.get(),
		refs.guesses.get(),
	]);
	const secret = secretSnapshot.data();
	const exposures = stateSnapshot.data()?.exposures ?? {};
	const guesses = guessesSnapshot.docs.map((guess) => guess.data());

	const votes = aggregateVotes(
		config.words.map((word) => word.id),
		meaningsSnapshot.docs.map((meaning) => meaning.data()),
		guesses,
	);

	return {
		answeredCount: guesses.filter((guess) => guess.answers !== null).length,
		words: config.words.map((word) => {
			const secretWord = secret?.words.find(({id}) => id === word.id);
			const wordVotes = votes.get(word.id);
			return {
				wordId: word.id,
				ruby: word.ruby,
				word: secretWord?.word ?? '',
				meaning: secretWord?.meaning ?? '',
				source: secretWord?.source ?? '',
				sourceUrl: secretWord?.sourceUrl ?? null,
				trueVoterIds: wordVotes?.trueVoterIds ?? [],
				meanings: (wordVotes?.meanings ?? []).map((meaning) => ({
					...meaning,
					exposureCount: exposures[getMeaningId(meaning.userId, word.id)] ?? 0,
				})),
			};
		}),
	};
});
