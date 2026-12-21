import {Alert, Chip, FormControl, InputLabel, MenuItem, Paper, Select, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography} from '@suid/material';
import {collection, CollectionReference, getFirestore, query, where} from 'firebase/firestore';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createMemo, createSignal, For, Match, Show, Switch} from 'solid-js';
import styles from './Submissions.module.css';
import {formatEstimathonNumberAuto, getIntervalScore, isInInterval} from '~/../lib/estimathon';
import Username from '~/components/Username';
import {formatTimestamp} from '~/lib/date';
import type {EstimathonConfiguration, EstimathonSubmission} from '~/lib/schema';

const formatScore = (value: number) => (value < 1e15 ? value.toLocaleString('en-US') : value.toExponential(3));

interface SubmissionsProps {
	gameId: string,
	configuration: EstimathonConfiguration,
	uid: string,

	/** Whether the submissions of all the participants are listed. Otherwise only the viewer's own ones are. */
	showAll: boolean,

	/** Whether the viewer sees the submissions of others only as a game admin, before they are revealed */
	isAdminPreview: boolean,
}

/** The list of all the submitted intervals, including resubmissions, newest first */
const Submissions = (props: SubmissionsProps) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);

	const submissionsRef = collection(db, 'games', props.gameId, 'estimathonSubmissions') as CollectionReference<EstimathonSubmission>;
	// Sorted on the client, which avoids a composite index for the query of the own submissions
	const submissionsData = useFirestore(props.showAll ? submissionsRef : query(submissionsRef, where('userId', '==', props.uid)));

	const [problemFilter, setProblemFilter] = createSignal('');

	const problems = createMemo(() => new Map(props.configuration.problems.map((problem, index) => [problem.id, {problem, index}])));

	// The latest submission of each user and problem is the one that counts
	const effectiveSubmissionIds = createMemo(() => {
		const latest = new Map<string, EstimathonSubmission>();
		for (const submission of submissionsData.data ?? []) {
			const key = `${submission.userId}\n${submission.problemId}`;
			const current = latest.get(key);
			if (!current || current.submissionNumber < submission.submissionNumber) {
				latest.set(key, submission);
			}
		}
		return new Set(Array.from(latest.values(), (submission) => submission.id));
	});

	const submissions = createMemo(() => (
		(submissionsData.data ?? [])
			.filter((submission) => problemFilter() === '' || submission.problemId === problemFilter())
			.sort((a, b) => (b.submittedAt?.toMillis() ?? 0) - (a.submittedAt?.toMillis() ?? 0) || b.submissionNumber - a.submissionNumber)
	));

	return (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">提出一覧</Typography>
			<Show when={props.isAdminPreview}>
				<Alert severity="warning">
					競技の管理者として閲覧しています。他の参加者の提出は、自分の競技を終えた参加者と、競技の終了後にすべての参加者に公開されます。
				</Alert>
			</Show>
			<Typography variant="body2" color="text.secondary">
				<Show when={props.showAll} fallback="あなたが提出した区間 (再提出を含む) の一覧です。">
					全参加者が提出した区間 (再提出を含む) の一覧です。
				</Show>
				各問題で最後に提出した区間 (「最終」) のみがスコアの計算に使われます。
			</Typography>
			<FormControl size="small" class={styles.problemFilter}>
				<InputLabel id="estimathon-submissions-problem">問題</InputLabel>
				<Select
					labelId="estimathon-submissions-problem"
					label="問題"
					value={problemFilter()}
					onChange={(event) => setProblemFilter(event.target.value)}
				>
					<MenuItem value="">すべての問題</MenuItem>
					<For each={props.configuration.problems}>
						{(problem, index) => <MenuItem value={problem.id}>{index() + 1}. {problem.title}</MenuItem>}
					</For>
				</Select>
			</FormControl>
			<Switch>
				<Match when={submissionsData.loading}>
					<Skeleton variant="rectangular" height={200}/>
				</Match>
				<Match when={submissionsData.error}>
					{(error) => <Alert severity="error">読み込めませんでした: {String(error())}</Alert>}
				</Match>
				<Match when={submissions().length === 0}>
					<Typography variant="body2" color="text.secondary">提出はありません</Typography>
				</Match>
				<Match when>
					<TableContainer component={Paper} variant="outlined">
						<Table size="small">
							<TableHead>
								<TableRow>
									<TableCell class={styles.nowrap}>提出日時</TableCell>
									<Show when={props.showAll}>
										<TableCell class={styles.nowrap}>ユーザー</TableCell>
									</Show>
									<TableCell>問題</TableCell>
									<TableCell align="right">区間</TableCell>
									<TableCell class={styles.nowrap}>結果</TableCell>
									<TableCell align="right" class={styles.nowrap}>区間のスコア</TableCell>
								</TableRow>
							</TableHead>
							<TableBody>
								<For each={submissions()}>
									{(submission) => {
										const entry = () => problems().get(submission.problemId);
										const isCorrect = () => {
											const answer = entry()?.problem.answer;
											return answer !== undefined && isInInterval(answer, submission);
										};
										return (
											<TableRow selected={props.showAll ? submission.userId === props.uid : false}>
												<TableCell class={styles.nowrap}>
													{submission.submittedAt ? formatTimestamp(submission.submittedAt) : '—'}
												</TableCell>
												<Show when={props.showAll}>
													<TableCell><Username userId={submission.userId} size="small"/></TableCell>
												</Show>
												<TableCell>
													<Show when={entry()} fallback={submission.problemId}>
														{(current) => `${current().index + 1}. ${current().problem.title}`}
													</Show>
												</TableCell>
												<TableCell align="right" class={styles.nowrap}>
													[{formatEstimathonNumberAuto(submission.min)}, {formatEstimathonNumberAuto(submission.max)}]
												</TableCell>
												<TableCell class={styles.nowrap}>
													<Stack direction="row" spacing={0.5}>
														<Chip size="small" label={isCorrect() ? '正解を含む' : '正解を含まない'} color={isCorrect() ? 'success' : 'error'}/>
														<Show when={effectiveSubmissionIds().has(submission.id)}>
															<Chip size="small" variant="outlined" label="最終"/>
														</Show>
													</Stack>
												</TableCell>
												<TableCell align="right">{formatScore(getIntervalScore(submission))}</TableCell>
											</TableRow>
										);
									}}
								</For>
							</TableBody>
						</Table>
					</TableContainer>
				</Match>
			</Switch>
		</Stack>
	);
};

export default Submissions;
