import {Alert, Chip, Link, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography} from '@suid/material';
import {collection, CollectionReference, getFirestore} from 'firebase/firestore';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createMemo, For, Match, Show, Switch} from 'solid-js';
import styles from './AllResults.module.css';
import {formatEstimathonNumberAuto} from '~/../lib/estimathon';
import type {Interval} from '~/../lib/estimathon';
import {buildEstimathonProblemStats, buildEstimathonStandings, getChartExponentRange} from '~/../lib/estimathonStats';
import type {EstimathonParticipantInput, EstimathonProblemStats, EstimathonStanding} from '~/../lib/estimathonStats';
import Username from '~/components/Username';
import type {EstimathonAnswers, EstimathonConfiguration, EstimathonProblem, GameParticipation} from '~/lib/schema';

const formatScore = (value: number) => (value < 1e15 ? value.toLocaleString('en-US') : value.toExponential(3));

const formatInterval = ({min, max}: Interval) => `[${formatEstimathonNumberAuto(min)}, ${formatEstimathonNumberAuto(max)}]`;

const formatElapsed = (seconds: number | null) => {
	if (seconds === null) {
		return '—';
	}
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Background colour of a correct cell: darker for a narrower interval */
const correctCellColor = (intervalScore: number) => {
	const ratio = Math.min(1, Math.log10(Math.max(1, intervalScore)) / 6);
	return `hsl(122deg 45% ${38 + ratio * 42}%)`;
};

interface StandingsProps {
	problems: EstimathonProblem[],
	standings: EstimathonStanding[],
	baseScore: number,
	uid: string | undefined,
}

/** The ranking of all the participants, with the result of each problem as a row of coloured cells */
const Standings = (props: StandingsProps) => {
	// The score bar is on the logarithmic scale from the base score to the largest score
	const maxLogScore = createMemo(() => Math.max(
		1e-9,
		...props.standings.map((standing) => Math.log10(standing.rawScore / props.baseScore)),
	));
	const barWidth = (rawScore: number) => `${Math.max(2, Math.log10(rawScore / props.baseScore) / maxLogScore() * 100)}%`;

	return (
		<TableContainer component={Paper} variant="outlined">
			<Table size="small">
				<TableHead>
					<TableRow>
						<TableCell class={styles.nowrap}>順位</TableCell>
						<TableCell class={styles.nowrap}>ユーザー</TableCell>
						<TableCell>スコア</TableCell>
						<TableCell>
							<div class={styles.strip}>
								<For each={props.problems}>
									{(problem, index) => <span class={styles.stripHeader} title={problem.title}>{index() + 1}</span>}
								</For>
							</div>
						</TableCell>
						<TableCell align="right" class={styles.nowrap}>正解</TableCell>
						<TableCell align="right" class={styles.nowrap}>提出</TableCell>
						<TableCell align="right" class={styles.nowrap}>時間</TableCell>
					</TableRow>
				</TableHead>
				<TableBody>
					<For each={props.standings}>
						{(standing) => (
							<TableRow selected={standing.userId === props.uid}>
								<TableCell class={styles.nowrap}>{standing.rank} 位</TableCell>
								<TableCell><Username userId={standing.userId} size="small"/></TableCell>
								<TableCell class={styles.scoreCell}>
									<div class={styles.scoreValue}>{formatScore(standing.rawScore)}</div>
									<div class={styles.scoreFormula}>
										({props.baseScore} + {formatScore(standing.correctSum)}) × 2<sup>{standing.missedCount}</sup>
									</div>
									<div class={styles.scoreBarTrack}>
										<div class={styles.scoreBar} style={{width: barWidth(standing.rawScore)}}/>
									</div>
								</TableCell>
								<TableCell>
									<div class={styles.strip}>
										<For each={standing.results}>
											{(result, index) => {
												const title = () => {
													const problemTitle = `${index() + 1}. ${props.problems[index()]?.title ?? ''}`;
													if (!result.interval) {
														return `${problemTitle}: 未提出`;
													}
													return `${problemTitle}: ${formatInterval(result.interval)} ${result.isCorrect ? `正解 (区間のスコア ${formatScore(result.intervalScore ?? 0)})` : '不正解'}`;
												};
												return (
													<Show
														when={result.interval}
														fallback={<span class={`${styles.stripCell} ${styles.stripMissing}`} title={title()}>—</span>}
													>
														<Show
															when={result.isCorrect}
															fallback={<span class={`${styles.stripCell} ${styles.stripWrong}`} title={title()}>×</span>}
														>
															<span
																class={`${styles.stripCell} ${styles.stripCorrect}`}
																style={{background: correctCellColor(result.intervalScore ?? 1)}}
																title={title()}
															>
																{(result.intervalScore ?? 0) < 1000 ? result.intervalScore : '○'}
															</span>
														</Show>
													</Show>
												);
											}}
										</For>
									</div>
								</TableCell>
								<TableCell align="right" class={styles.nowrap}>{standing.correctCount} / {props.problems.length}</TableCell>
								<TableCell align="right">{standing.submissionCount}</TableCell>
								<TableCell align="right">{formatElapsed(standing.elapsedSeconds)}</TableCell>
							</TableRow>
						)}
					</For>
				</TableBody>
			</Table>
		</TableContainer>
	);
};

interface ProblemChartProps {
	problem: EstimathonProblem,
	index: number,
	stats: EstimathonProblemStats,
	participantCount: number,
	uid: string | undefined,
}

/** The intervals of all the participants for a problem, drawn on the logarithmic scale against the answer */
const ProblemChart = (props: ProblemChartProps) => {
	const range = createMemo(() => getChartExponentRange(props.problem.answer, props.stats.entries.map((entry) => entry.interval)));
	const toPercent = (value: number) => (Math.log10(value) - range().low) / (range().high - range().low) * 100;
	const ticks = createMemo(() => {
		const {low, high} = range();
		const step = Math.ceil((high - low) / 10);
		return Array.from({length: high - low + 1}, (_, i) => low + i).filter((tick) => (tick - low) % step === 0);
	});
	const answerPosition = createMemo(() => `${toPercent(props.problem.answer)}%`);
	const correctRate = createMemo(() => (
		props.participantCount === 0 ? 0 : Math.round(props.stats.correctCount / props.participantCount * 100)
	));

	return (
		<Paper variant="outlined" class={styles.problemCard}>
			<Stack spacing={1}>
				<Typography variant="h6" component="h3">{props.index + 1}. {props.problem.title}</Typography>
				<div class={styles.chips}>
					<Chip size="small" color="primary" label={`正解: ${formatEstimathonNumberAuto(props.problem.answer)}`}/>
					<Chip
						size="small"
						variant="outlined"
						label={`正解を含む区間: ${props.stats.correctCount} / ${props.participantCount} 人 (${correctRate()}%)`}
					/>
					<Show when={props.stats.medianCorrectScore !== null}>
						<Chip size="small" variant="outlined" label={`正解区間のスコアの中央値: ${formatScore(props.stats.medianCorrectScore ?? 0)}`}/>
					</Show>
				</div>
				<Show when={props.stats.bestEntries.length > 0}>
					<Typography component="div" variant="body2" class={styles.best}>
						<Typography variant="body2" component="span">
							最も狭い正解区間 (区間のスコア {formatScore(props.stats.bestEntries[0]?.intervalScore ?? 0)}):
						</Typography>
						<For each={props.stats.bestEntries}>
							{(entry) => (
								<span class={styles.bestEntry}>
									<Username userId={entry.userId} size="small"/>
									<Typography variant="body2" component="span" color="text.secondary">{formatInterval(entry.interval)}</Typography>
								</span>
							)}
						</For>
					</Typography>
				</Show>
				<Show
					when={props.stats.entries.length > 0}
					fallback={<Typography variant="body2" color="text.secondary">この問題に区間を提出した参加者はいません</Typography>}
				>
					<Typography component="div" variant="body2" class={styles.chart}>
						<div class={styles.chartRow}>
							<span/>
							<div class={styles.axis}>
								<For each={ticks()}>
									{(tick) => (
										<span class={styles.axisLabel} style={{left: `${(tick - range().low) / (range().high - range().low) * 100}%`}}>
											10<sup>{tick}</sup>
										</span>
									)}
								</For>
							</div>
						</div>
						<div class={styles.chartBody}>
							<div class={styles.chartRow}>
								<span/>
								<div class={styles.gridLayer}>
									<For each={ticks()}>
										{(tick) => (
											<span class={styles.gridLine} style={{left: `${(tick - range().low) / (range().high - range().low) * 100}%`}}/>
										)}
									</For>
									<span class={styles.answerLine} style={{left: answerPosition()}}/>
								</div>
							</div>
							<For each={props.stats.entries}>
								{(entry) => (
									<div class={`${styles.chartRow} ${entry.userId === props.uid ? styles.ownRow : ''}`}>
										<div class={styles.chartName}>
											<Username userId={entry.userId} size="small" maxLength={10}/>
										</div>
										<div class={styles.track}>
											<div
												class={`${styles.bar} ${entry.isCorrect ? styles.barCorrect : styles.barWrong}`}
												style={{
													left: `${toPercent(entry.interval.min)}%`,
													width: `${toPercent(entry.interval.max) - toPercent(entry.interval.min)}%`,
												}}
												title={`${formatInterval(entry.interval)} ${entry.isCorrect ? `区間のスコア ${formatScore(entry.intervalScore)}` : '正解を含まない'}`}
											/>
										</div>
									</div>
								)}
							</For>
						</div>
					</Typography>
				</Show>
				<Show when={props.problem.source}>
					<Typography variant="caption" color="text.secondary">
						出典:{' '}
						<Show when={props.problem.sourceUrl} fallback={props.problem.source}>
							{(url) => <Link href={url()} target="_blank" rel="noopener noreferrer">{props.problem.source}</Link>}
						</Show>
					</Typography>
				</Show>
			</Stack>
		</Paper>
	);
};

interface AllResultsProps {
	gameId: string,
	configuration: EstimathonConfiguration,
	uid: string | undefined,

	/** Whether the viewer sees the results only as a game admin, before they are revealed */
	isAdminPreview: boolean,
}

/** The results of all the participants: the standings and the submitted intervals of each problem */
const AllResults = (props: AllResultsProps) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);

	const answersData = useFirestore(collection(db, 'games', props.gameId, 'estimathonAnswers') as CollectionReference<EstimathonAnswers>);
	const participationsData = useFirestore(
		collection(db, 'games', props.gameId, 'participations') as CollectionReference<GameParticipation>,
	);

	const participants = createMemo((): EstimathonParticipantInput[] => {
		const startTimes = new Map((participationsData.data ?? []).map((participation) => (
			[participation.id, participation.startedAt?.toMillis()]
		)));
		return (answersData.data ?? []).map((data) => {
			const startedAt = startTimes.get(data.id);
			const updatedAt = data.updatedAt?.toMillis();
			return {
				userId: data.id,
				answers: data.answers ?? {},
				submissionCount: data.submissionCount ?? 0,
				elapsedSeconds: startedAt === undefined || updatedAt === undefined
					? null
					: Math.max(0, Math.round((updatedAt - startedAt) / 1000)),
			};
		});
	});
	const baseScore = createMemo(() => props.configuration.baseScore ?? 10);
	const standings = createMemo(() => buildEstimathonStandings(props.configuration, participants()));
	const problemStats = createMemo(() => buildEstimathonProblemStats(props.configuration, participants()));

	return (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">全参加者の結果</Typography>
			<Show when={props.isAdminPreview}>
				<Alert severity="warning">
					競技の管理者として閲覧しています。この情報は、自分の競技を終えた参加者と、競技の終了後にすべての参加者に公開されます。
				</Alert>
			</Show>
			<Switch>
				<Match when={answersData.loading || participationsData.loading}>
					<Skeleton variant="rectangular" height={200}/>
				</Match>
				<Match when={answersData.error ?? participationsData.error}>
					{(error) => <Alert severity="error">読み込めませんでした: {String(error())}</Alert>}
				</Match>
				<Match when={standings().length === 0}>
					<Typography variant="body2" color="text.secondary">区間を提出した参加者はいません</Typography>
				</Match>
				<Match when>
					<Typography variant="body2" color="text.secondary">
						区間を 1 つ以上提出した参加者: {standings().length} 人。表の各マスは問題ごとの結果で、
						緑は正解を含む区間 (数字は区間のスコア ⌊最大値 / 最小値⌋。色が濃いほど狭い区間)、赤 × は正解を含まない区間、
						— は未提出です。スコアのバーは小さいほど良い成績を表します (対数スケール)。
						まだ競技中の参加者は途中経過が表示されます。
					</Typography>
					<Standings problems={props.configuration.problems} standings={standings()} baseScore={baseScore()} uid={props.uid}/>
					<Typography variant="h6" component="h3">問題ごとの区間</Typography>
					<Typography variant="body2" color="text.secondary">
						各参加者が提出した区間を対数スケールで表示しています。縦の線が正解で、緑の区間は正解を含み、赤の区間は含みません。
						正解を含む区間は狭い順、含まない区間は正解に近い順に並んでいます。
					</Typography>
					<For each={props.configuration.problems}>
						{(problem, problemIndex) => (
							<Show when={problemStats()[problemIndex()]}>
								{(stats) => (
									<ProblemChart
										problem={problem}
										index={problemIndex()}
										stats={stats()}
										participantCount={standings().length}
										uid={props.uid}
									/>
								)}
							</Show>
						)}
					</For>
				</Match>
			</Switch>
		</Stack>
	);
};

export default AllResults;
