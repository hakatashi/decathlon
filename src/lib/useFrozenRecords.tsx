import {collection, CollectionReference, doc, DocumentReference, getFirestore} from 'firebase/firestore';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal} from 'solid-js';
import {getPostFreezeScores, getWeekOfGame} from '~/../lib/advent';
import type {Athlon, AthlonWeek, Game, Score, UseFireStoreReturn} from '~/lib/schema';

export interface FrozenRecords {
	game: Game,
	week: AthlonWeek,

	/** The official records: `games/{gameId}/frozenScores` */
	frozenScores: Score[],

	/** Live scores created or updated after the freeze */
	postFreezeScores: Score[],
}

/**
 * Watches the records of a game whose week has been frozen.
 * The returned accessor gives undefined while loading and null if the week of the game is not frozen.
 */
const useFrozenRecords = (gameId: string) => {
	const db = getFirestore(useFirebaseApp());

	const gameData = useFirestore(doc(db, 'games', gameId) as DocumentReference<Game>);
	const scoresData = useFirestore(collection(db, 'games', gameId, 'scores') as CollectionReference<Score>);
	const frozenScoresData = useFirestore(collection(db, 'games', gameId, 'frozenScores') as CollectionReference<Score>);

	const athlonPath = createMemo(() => gameData.data?.athlon.path);
	const [athlonData, setAthlonData] = createSignal<UseFireStoreReturn<Athlon | null | undefined> | null>(null);
	createEffect(() => {
		const path = athlonPath();
		if (path) {
			setAthlonData(useFirestore(doc(db, path) as DocumentReference<Athlon>));
		}
	});

	return createMemo((): FrozenRecords | null | undefined => {
		const game = gameData.data;
		if (!game) {
			return undefined;
		}
		if (game.week === undefined) {
			return null;
		}
		const athlon = athlonData()?.data;
		if (!athlon) {
			return undefined;
		}
		// `frozen` (rather than `freezeAt`) is used because `frozenScores` is complete only after it has been set.
		const week = getWeekOfGame(athlon, game);
		if (week?.frozen !== true) {
			return null;
		}
		const scores = scoresData.data;
		const frozenScores = frozenScoresData.data;
		if (!scores || !frozenScores) {
			return undefined;
		}
		return {game, week, frozenScores, postFreezeScores: getPostFreezeScores(game.rule.id, scores, frozenScores)};
	});
};

export default useFrozenRecords;
