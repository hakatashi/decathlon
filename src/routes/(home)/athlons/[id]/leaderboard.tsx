import {A, useParams, useSearchParams} from '@solidjs/router';
import {ElectricBolt, Star} from '@suid/icons-material';
import {Chip, Typography, Container, Breadcrumbs, Link, TableContainer, Paper, Table, TableHead, TableRow, TableCell, TableBody, Stack, FormControlLabel, Switch as SwitchControl, Box, ButtonGroup, Button} from '@suid/material';
import {blue, grey, orange, red, yellow} from '@suid/material/colors';
import dayjs from 'dayjs';
import {getAuth} from 'firebase/auth';
import {collection, CollectionReference, doc, getFirestore, orderBy, query, where} from 'firebase/firestore';
import {floor, filter} from 'remeda';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createMemo, createSignal, For, Match, onCleanup, Show, Switch} from 'solid-js';
import AdventLeaderboard from '~/components/AdventLeaderboard';
import Collection from '~/components/Collection';
import Doc from '~/components/Doc';
import PageTitle from '~/components/PageTitle';
import Username from '~/components/Username';
import {getGamePath} from '~/lib/const';
import type {Game, RankingEntry, ReferenceRecord, User} from '~/lib/schema';
import useAthlon from '~/lib/useAthlon';

const transpose = <T, >(array: T[][]): T[][] => (
	array.length === 0 ? [] : array[0].map((_, i) => array.map((row) => row[i]))
);

const isUserIdNewerThanOrEqualTo = (userId: string, thresholdUserId: string) => {
	const userIdNumber = Number.parseInt(userId.slice(1), 36);
	const thresholdUserIdNumber = Number.parseInt(thresholdUserId.slice(1), 36);

	return userIdNumber >= thresholdUserIdNumber;
};

interface RankingTableProps {
	ranking: RankingEntry[],
	athlonId: string,
	rookieThresholdId: string | null,
	thresholdId: string | null,
	showRawScore: boolean,
	referenceRecords: ReferenceRecord[],
	isAthlonEnded: boolean,
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- Type compatibility with useParams
type Params = {
	id: string;
	ruleId: string;
};

const RankingTable = (props: RankingTableProps) => {
	const param = useParams<Params>();
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const auth = getAuth(app);

	const gamesData = useFirestore(
		query(
			collection(db, 'games') as CollectionReference<Game>,
			where('athlon', '==', doc(db, 'athlons', param.id)),
			orderBy('order'),
		),
	);

	const usersData = useFirestore(
		collection(db, 'users') as CollectionReference<User>,
	);

	const ranking = createMemo<(RankingEntry & {originalRank?: number})[]>(() => {
		const allRanking = [...props.ranking].sort((a, b) => b.point - a.point);
		const thresholdId = props.thresholdId;

		if (thresholdId) {
			const usersInfoData = usersData.data;
			if (!usersInfoData) {
				return allRanking.filter((r) => !r.referenceRecordId);
			}

			let rankCounter = 0;
			return allRanking
				.filter((user) => {
					if (user.referenceRecordId) {
						return false;
					}
					const userInfo = usersInfoData.find((u) => u.id === user.userId);
					if (!userInfo) {
						return false;
					}
					return isUserIdNewerThanOrEqualTo(userInfo.slackId, thresholdId);
				})
				.map((user) => {
					const newRank = rankCounter;
					rankCounter++;
					return {
						...user,
						rank: newRank,
						originalRank: user.rank,
					};
				});
		}

		if (!props.isAthlonEnded) {
			return allRanking.filter((r) => !r.referenceRecordId);
		}
		return allRanking;
	});

	const participants = createMemo(() => (
		transpose(
			ranking().filter((r) => !r.referenceRecordId).map((user) => (
				user.games.map((game) => game.hasScore && game.point > 0 && !game.isAuthor)
			)),
		).map((users) => filter(users, (user) => user === true).length)
	));

	const authState = useAuth(auth);
	return (
		<TableContainer component={Paper}>
			<Table>
				<TableHead>
					<TableRow>
						<TableCell>#</TableCell>
						<TableCell>User</TableCell>
						<Collection data={gamesData}>
							{(game) => {
								const ruleData = useFirestore(game.rule);
								return (
									<TableCell align="right">
										<Doc data={ruleData}>
											{(rule) => (
												<Link
													underline="hover"
													color="inherit"
													component={A}
													href={getGamePath(props.athlonId, game)}
												>
													{rule.name}
												</Link>
											)}
										</Doc>
									</TableCell>
								);
							}}
						</Collection>
						<TableCell align="right">Point</TableCell>
					</TableRow>
				</TableHead>
				<TableBody>
					<For each={ranking()}>
						{(userEntry) => {
							const isRef = () => Boolean(userEntry.referenceRecordId);
							const isMe = () => !isRef() && authState?.data?.uid === userEntry.userId;

							const isRookie = createMemo(() => {
								if (isRef() || !props.rookieThresholdId) {
									return false;
								}

								const userInfo = usersData.data?.find((u) => u.id === userEntry.userId);
								if (!userInfo) {
									return false;
								}
								return isUserIdNewerThanOrEqualTo(userInfo.slackId, props.rookieThresholdId);
							});

							const refName = createMemo(() => {
								if (!userEntry.referenceRecordId) {
									return null;
								}
								return props.referenceRecords.find((r) => r.id === userEntry.referenceRecordId)?.name ?? userEntry.referenceRecordId;
							});

							const getRowBg = () => {
								if (isRef()) {
									return grey[100];
								}
								if (isMe()) {
									return blue[50];
								}
								return undefined;
							};
							return (
								<TableRow sx={getRowBg() !== undefined ? {backgroundColor: getRowBg()} : {}}>
									<TableCell>
										<strong>
											{userEntry.rank + 1}
										</strong>
										<Show when={userEntry.originalRank}>
											{(originalRank) => (
												<small>
													&nbsp;({originalRank() + 1})
												</small>
											)}
										</Show>
									</TableCell>
									<TableCell>
										<Stack direction="row" alignItems="center" gap={1}>
											<Show
												when={isRef()}
												fallback={
													<Stack direction="row" alignItems="center">
														<Username userId={userEntry.userId}/>
														<Show when={isRookie()}>
															🔰
														</Show>
													</Stack>
												}
											>
												<Link
													component={A}
													href={`/athlons/${props.athlonId}/referenceRecords/${userEntry.referenceRecordId}`}
													underline="hover"
													color="inherit"
												>
													{refName()}
												</Link>
												<Chip label="参考" size="small" variant="outlined" color="default"/>
											</Show>
										</Stack>
									</TableCell>
									<For each={userEntry.games}>
										{(game) => {
											const getScore = () => {
												if (!game.hasScore) {
													return '';
												}

												if (props.showRawScore) {
													return game.rawScore.toString();
												}

												return floor(game.point, 2).toFixed(2);
											};

											return (
												<TableCell align="right">
													<Stack direction="row" justifyContent="flex-end">
														<Switch>
															<Match when={game.isAuthor}>
																<ElectricBolt
																	sx={{
																		color: blue[500],
																		width: '16px',
																		height: '16px',
																		mr: 0.3,
																	}}
																/>
															</Match>
															<Match when={game.rank === 0}>
																<Star
																	sx={{
																		color: red[600],
																		width: '16px',
																		height: '16px',
																		mr: 0.3,
																	}}
																/>
															</Match>
															<Match when={game.rank !== null && game.rank > 0 && game.rank < 5}>
																<Star
																	sx={{
																		color: orange[200],
																		width: '16px',
																		height: '16px',
																		mr: 0.3,
																	}}
																/>
															</Match>
														</Switch>
														<span>{getScore()}</span>
													</Stack>
												</TableCell>
											);
										}}
									</For>
									<TableCell align="right">
										<strong>
											{floor(userEntry.point, 2).toFixed(2)}
										</strong>
									</TableCell>
								</TableRow>
							);
						}}
					</For>
					<TableRow sx={{backgroundColor: yellow[50]}}>
						<TableCell size="small"><strong>参加者数</strong></TableCell>
						<TableCell size="small"/>
						<For each={participants()}>
							{(participant) => (
								<TableCell size="small" align="right"><strong>{participant}</strong></TableCell>
							)}
						</For>
						<TableCell size="small" align="right"><strong>{ranking().length}</strong></TableCell>
					</TableRow>
				</TableBody>
			</Table>
		</TableContainer>
	);
};

const Leaderboard = () => {
	const param = useParams<Params>();
	const athlonData = useAthlon(param.id);
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const athlonRankingsData = useFirestore(
		query(
			collection(db, 'athlons', param.id, 'rankings') as CollectionReference<RankingEntry>,
			orderBy('rank'),
		),
	);
	const adventGamesData = useFirestore(
		query(
			collection(db, 'games') as CollectionReference<Game>,
			where('athlon', '==', doc(db, 'athlons', param.id)),
			orderBy('order'),
		),
	);
	const referenceRecordsData = useFirestore(
		collection(db, 'athlons', param.id, 'referenceRecords') as CollectionReference<ReferenceRecord>,
	);

	const [showRawScore, setShowRawScore] = createSignal<boolean>(false);
	const [now, setNow] = createSignal<number>(Date.now());
	const [searchParams, setSearchParams] = useSearchParams();

	const intervalId = setInterval(() => {
		setNow(Date.now());
	}, 1000);
	onCleanup(() => {
		clearInterval(intervalId);
	});

	const endAt = createMemo(() => athlonData?.data && dayjs(athlonData.data.endAt.toDate()));
	const isEnded = createMemo(() => endAt()?.isBefore(now()));

	return (
		<main>
			<Doc data={athlonData}>
				{(athlon) => (
					<PageTitle>[{athlon.name}] Leaderboard</PageTitle>
				)}
			</Doc>
			<Container maxWidth={false}>
				<Breadcrumbs aria-label="breadcrumb" sx={{pt: 3, pb: 3}}>
					<Link component={A} underline="hover" color="inherit" href="/athlons">
						Athlons
					</Link>
					<Doc data={athlonData}>
						{(athlon) => (
							<Link
								underline="hover"
								color="inherit"
								component={A}
								href={`/athlons/${athlon.id}`}
							>
								{athlon.name}
							</Link>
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
				<Doc data={athlonData}>
					{(athlon) => (
						<Show when={athlon.rookieThresholdId !== null}>
							<Box textAlign="center" my={1}>
								<ButtonGroup variant="outlined" size="large">
									<Button
										variant={searchParams.mode !== 'rookie' ? 'contained' : 'outlined'}
										onClick={() => setSearchParams({mode: 'general'})}
									>
										総合ランキング
									</Button>
									<Button
										variant={searchParams.mode === 'rookie' ? 'contained' : 'outlined'}
										onClick={() => setSearchParams({mode: 'rookie'})}
									>
										新入部員ランキング
									</Button>
								</ButtonGroup>
							</Box>
						</Show>
					)}
				</Doc>
				<Show when={isEnded() && endAt()} keyed>
					{(day) => (
						<Typography
							component="p"
							variant="body2"
							my={1}
						>
							コンテスト終了時 ({day.format('YYYY/MM/DD HH:mm:ss')}) のランキングを表示しています。
						</Typography>
					)}
				</Show>
				<FormControlLabel
					control={
						<SwitchControl
							checked={showRawScore()}
							onChange={(_event, value) => {
								setShowRawScore(value);
							}}
						/>
					}
					label="Show Raw Score"
				/>
				<Doc data={athlonRankingsData}>
					{(athlonRankings) => (
						<Doc data={athlonData}>
							{(athlon) => (
								<Show
									when={athlon.type === 'advent-calendar'}
									fallback={(
										<RankingTable
											ranking={athlonRankings}
											athlonId={param.id}
											rookieThresholdId={athlon.rookieThresholdId}
											thresholdId={searchParams.mode === 'rookie' ? athlon.rookieThresholdId : null}
											showRawScore={showRawScore()}
											referenceRecords={referenceRecordsData.data ?? []}
											isAthlonEnded={isEnded() === true}
										/>
									)}
								>
									<Doc data={adventGamesData}>
										{(games) => (
											<AdventLeaderboard
												athlonId={param.id}
												athlon={athlon}
												games={games}
												ranking={athlonRankings}
												referenceRecords={referenceRecordsData.data ?? []}
												showRawScore={showRawScore()}
											/>
										)}
									</Doc>
								</Show>
							)}
						</Doc>
					)}
				</Doc>
			</Container>
		</main>
	);
};

export default Leaderboard;

