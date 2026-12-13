import {A, useParams} from '@solidjs/router';
import {Alert, Typography, Container, Breadcrumbs, Link, TableContainer, Paper, Table, TableHead, TableRow, TableCell, TableBody, Stack, Chip} from '@suid/material';
import {blue, grey} from '@suid/material/colors';
import {getAuth} from 'firebase/auth';
import {collection, CollectionReference, getFirestore} from 'firebase/firestore';
import {floor} from 'remeda';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createMemo, For, Show} from 'solid-js';
import {sortScoreRecords} from '~/../lib/advent';
import {calculateGameRanking} from '~/../lib/scores';
import Collection from '~/components/Collection';
import Doc from '~/components/Doc';
import PageTitle from '~/components/PageTitle';
import PostFreezeChip from '~/components/PostFreezeChip';
import Username from '~/components/Username';
import type {RankingEntry, ReferenceRecord, Score} from '~/lib/schema';
import useAthlon from '~/lib/useAthlon';
import useFrozenRecords from '~/lib/useFrozenRecords';
import useGameBySlug from '~/lib/useGameBySlug';

const Leaderboard = () => {
	const param = useParams<{id: string, ruleId: string}>();
	const athlonData = useAthlon(param.id);
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const auth = getAuth(app);


	const {gameData, ruleData, ruleId} = useGameBySlug(param.id, () => param.ruleId);
	const athlonRankingsData = useFirestore(
		collection(db, 'athlons', param.id, 'rankings') as CollectionReference<RankingEntry>,
	);
	const referenceRecordsData = useFirestore(
		collection(db, 'athlons', param.id, 'referenceRecords') as CollectionReference<ReferenceRecord>,
	);
	const authState = useAuth(auth);

	return (
		<main>
			<Doc data={athlonData}>
				{(athlon) => (
					<Doc data={ruleData}>
						{(rule) => (
							<PageTitle>[{athlon.name}] Leaderboard of {rule.name}</PageTitle>
						)}
					</Doc>
				)}
			</Doc>
			<Container maxWidth="lg">
				<Breadcrumbs aria-label="breadcrumb" sx={{pt: 3, pb: 3}}>
					<Link component={A} underline="hover" color="inherit" href="/athlons">
						Athlons
					</Link>
					<Doc data={athlonData}>
						{(athlon) => (
							<>
								<Link
									underline="hover"
									color="inherit"
									component={A}
									href={`/athlons/${athlon.id}`}
								>
									{athlon.name}
								</Link>
								<Doc data={ruleData}>
									{(rule) => (
										<Link
											underline="hover"
											color="inherit"
											component={A}
											href={`/athlons/${athlon.id}/${rule.id}`}
										>
											{rule.name}
										</Link>
									)}
								</Doc>
							</>
						)}
					</Doc>
					<Typography color="text.primary">Leaderboard</Typography>
				</Breadcrumbs>
				<Typography
					component="h1"
					variant="h2"
					my={1}
				>
					Leaderboard
				</Typography>
				<Collection data={gameData}>
					{(game) => {
						const scoresData = useFirestore(
							collection(db, 'games', game.id, 'scores') as CollectionReference<Score>,
						);

						const frozenRecords = useFrozenRecords(game.id);
						// The scores which are ranked and get points. Undefined while loading.
						const officialScores = createMemo(() => {
							const records = frozenRecords();
							if (records === undefined) {
								return undefined;
							}
							return records === null ? scoresData.data : records.frozenScores;
						});
						const postFreezeScores = createMemo(() => sortScoreRecords(
							(frozenRecords()?.postFreezeScores ?? []).filter((score) => !game.authors.includes(score.user)),
							game,
						));
						const hasDecimalRawScore = createMemo(() => (
							[...officialScores() ?? [], ...postFreezeScores()].some((score) => !Number.isInteger(score.rawScore))
						));
						const formatRawScore = (rawScore: number) => (hasDecimalRawScore() ? floor(rawScore, 2).toFixed(2) : rawScore);

						return (
							<>
								<Show when={frozenRecords()}>
									{(records) => (
										<Alert severity="info" sx={{mb: 2}}>
											{records().week.label}は凍結済みです。凍結後に参加または更新した記録は「凍結後」と表示し、順位と得点は付きません。
										</Alert>
									)}
								</Show>
								<Typography variant="body2"><strong>作問者ボーナス</strong> ランキング上位{game.adminBonus.count}名の平均点</Typography>
								<TableContainer component={Paper}>
									<Table>
										<TableHead>
											<TableRow>
												<TableCell>#</TableCell>
												<TableCell>User</TableCell>
												<TableCell align="right">Raw Score</TableCell>
												<TableCell align="right">Tiebreak Score</TableCell>
												<TableCell align="right">Point</TableCell>
											</TableRow>
										</TableHead>
										<TableBody>
											<Show when={officialScores()} keyed>
												{(scores) => {
													// Memoized because Show runs its children untracked and `scores` keeps its identity across snapshots.
													const rankedScores = createMemo(() => calculateGameRanking(game, scores));

													const isGameEnded = createMemo(() => {
														if (!game.endAt) {
															return false;
														}
														return game.endAt.toDate() < new Date();
													});

													const refEntries = createMemo(() => {
														if (!isGameEnded()) {
															return [];
														}
														const rankings = athlonRankingsData.data ?? [];
														const refRecords = referenceRecordsData.data ?? [];
														return rankings
															.filter((r) => r.referenceRecordId)
															.map((r) => {
																const gameEntry = r.games.find((g) => g.gameId === game.id);
																const record = refRecords.find((rec) => rec.id === r.referenceRecordId);
																return {ranking: r, gameEntry, record};
															})
															.filter(({gameEntry}) => gameEntry?.hasScore);
													});

													return (
														<>
															<For each={rankedScores()}>
																{(score) => {
																	const isMe = () => authState?.data?.uid === score.id;

																	return (
																		<TableRow sx={isMe() ? {backgroundColor: blue[50]} : {}}>
																			<TableCell>
																				<Show when={!score.isAuthor}>
																					{score.rank + 1}
																				</Show>
																			</TableCell>
																			<TableCell>
																				<Stack direction="row">
																					<Username userId={score.user}/>
																					<Show when={score.isAuthor}>
																						<Chip label="author" color="primary" variant="outlined" sx={{ml: 1}}/>
																					</Show>
																				</Stack>
																			</TableCell>
																			<TableCell align="right">
																				<Show when={!score.isAuthor}>
																					{formatRawScore(score.rawScore)}
																				</Show>
																			</TableCell>
																			<TableCell align="right">
																				<Show when={!score.isAuthor}>
																					{score.tiebreakScore}
																				</Show>
																			</TableCell>
																			<TableCell align="right">
																				<strong>
																					{floor(score.point, 2).toFixed(2)}
																				</strong>
																			</TableCell>
																		</TableRow>
																	);
																}}
															</For>
															<For each={refEntries()}>
																{({ranking, gameEntry, record}) => (
																	<TableRow sx={{backgroundColor: grey[100]}}>
																		<TableCell>
																			{gameEntry?.rank !== null && gameEntry?.rank !== undefined ? gameEntry.rank + 1 : ''}
																		</TableCell>
																		<TableCell>
																			<Stack direction="row" alignItems="center" gap={1}>
																				<Link
																					component={A}
																					href={`/athlons/${param.id}/referenceRecords/${ranking.referenceRecordId}/${ruleId()}`}
																					underline="hover"
																					color="inherit"
																				>
																					{record?.name ?? ranking.referenceRecordId}
																				</Link>
																				<Chip label="参考" size="small" variant="outlined" color="default"/>
																			</Stack>
																		</TableCell>
																		<TableCell align="right">
																			{gameEntry?.rawScore ?? ''}
																		</TableCell>
																		<TableCell align="right">
																			{gameEntry?.tiebreakScore ?? ''}
																		</TableCell>
																		<TableCell align="right">
																			<strong>
																				{floor(gameEntry?.point ?? 0, 2).toFixed(2)}
																			</strong>
																		</TableCell>
																	</TableRow>
																)}
															</For>
															<For each={postFreezeScores()}>
																{(score) => (
																	<TableRow
																		sx={authState?.data?.uid === score.user ? {backgroundColor: blue[50]} : {}}
																	>
																		<TableCell>—</TableCell>
																		<TableCell>
																			<Stack direction="row" alignItems="center" gap={1}>
																				<Username userId={score.user}/>
																				<PostFreezeChip/>
																			</Stack>
																		</TableCell>
																		<TableCell align="right">{formatRawScore(score.rawScore)}</TableCell>
																		<TableCell align="right">{score.tiebreakScore}</TableCell>
																		<TableCell align="right">—</TableCell>
																	</TableRow>
																)}
															</For>
														</>
													);
												}}
											</Show>
										</TableBody>
									</Table>
								</TableContainer>
							</>
						);
					}}
				</Collection>
			</Container>
		</main>
	);
};

export default Leaderboard;
