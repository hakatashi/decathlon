import {Skeleton, TableCell, TableRow, Typography} from '@suid/material';
import {createMemo, For, JSX, Show} from 'solid-js';
import {sortScoreRecords} from '~/../lib/advent';
import type {Score, UseFireStoreReturn} from '~/lib/schema';
import useFrozenRecords from '~/lib/useFrozenRecords';

export interface ArenaRankingRow<T> {
	userId: string,

	/** null for records after the freeze, which are not ranked */
	rank: number | null,

	/** The entry of `games/{gameId}/ranking`. Missing for an official record which has been replaced after the freeze. */
	ranking: T | undefined,

	/** The official record, set only for ranked rows of a frozen week */
	frozenScore: Score | undefined,

	/** Whether the week of the game is frozen */
	isFrozenWeek: boolean,
}

interface Props<T> {
	gameId: string,
	data: UseFireStoreReturn<T[] | null | undefined>,
	columns: number,
	children: (row: ArenaRankingRow<T>) => JSX.Element,
}

/**
 * Table rows of an in-arena ranking. Once the week of the game is frozen, the records in `frozenScores` are ranked,
 * followed by the unranked records created or updated after the freeze.
 */
const ArenaRankingRows = <T extends {userId: string}>(props: Props<T>) => {
	const records = useFrozenRecords(props.gameId);

	const rows = createMemo((): ArenaRankingRow<T>[] | null => {
		const rankings = props.data.data;
		const frozen = records();
		if (!rankings || frozen === undefined) {
			return null;
		}
		if (frozen === null) {
			return rankings.map((ranking, i) => ({userId: ranking.userId, rank: i + 1, ranking, frozenScore: undefined, isFrozenWeek: false}));
		}
		const postFreezeUsers = new Set(frozen.postFreezeScores.map((score) => score.user));
		const official = sortScoreRecords(frozen.frozenScores, frozen.game.tiebreakOrder).map((score, i) => ({
			userId: score.user,
			rank: i + 1,
			ranking: postFreezeUsers.has(score.user) ? undefined : rankings.find((ranking) => ranking.userId === score.user),
			frozenScore: score,
			isFrozenWeek: true,
		}));
		const postFreeze = rankings
			.filter((ranking) => postFreezeUsers.has(ranking.userId))
			.map((ranking) => ({userId: ranking.userId, rank: null, ranking, frozenScore: undefined, isFrozenWeek: true}));
		return [...official, ...postFreeze];
	});

	return (
		<Show
			when={rows()}
			fallback={
				<TableRow>
					<TableCell colSpan={props.columns}>
						<Show when={props.data.error} fallback={<Skeleton/>}>
							<Typography color="error">{String(props.data.error)}</Typography>
						</Show>
					</TableCell>
				</TableRow>
			}
		>
			{(current) => <For each={current()}>{(row) => props.children(row)}</For>}
		</Show>
	);
};

export default ArenaRankingRows;
