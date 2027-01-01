import {Link} from '@solidjs/meta';
import {A, useParams} from '@solidjs/router';
import {Typography, Container, Breadcrumbs, Link as LinkUi, Button, Chip, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Stack, TextField, Grid, Box, Checkbox, FormControlLabel} from '@suid/material';
import dayjs from 'dayjs';
import {getAuth} from 'firebase/auth';
import {doc, DocumentReference, getFirestore, setDoc} from 'firebase/firestore';
import {getFunctions, httpsCallable} from 'firebase/functions';
import {getStorage, ref} from 'firebase/storage';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch} from 'solid-js';
import {tippy} from 'solid-tippy';
import styles from './index.module.scss';
import {isGamePublished} from '~/../lib/advent';
import AdventGameInfo from '~/components/AdventGameInfo';
import Collection from '~/components/Collection';
import Doc from '~/components/Doc';
import MarkdownWithMath from '~/components/MarkdownWithMath';
import PageTitle from '~/components/PageTitle';
import ParticipationGate from '~/components/ParticipationGate';
import WorkerStatusAlert from '~/components/WorkerStatusAlert';
import {useStorageBytes} from '~/lib/firebase';
import type {Game, Rule, Score} from '~/lib/schema';
import 'tippy.js/dist/tippy.css';
import useAthlon from '~/lib/useAthlon';
import useGameBySlug from '~/lib/useGameBySlug';
import useParticipation from '~/lib/useParticipation';
import {isWorkerRule} from '~/lib/useWorkerStatus';
import {reset as resetCnnReversing} from '~/routes/arenas/cnn-reversing';
import {reset as resetListeningMath} from '~/routes/arenas/listening-math';
import {reset as resetTypingJapanese} from '~/routes/arenas/typing-japanese';

interface Props {
	onSubmit: (score: number, tiebreakScore: number) => void,
	onClose: () => void,
	open: boolean,
	maxRawScore: number,
	scoreInputNote: string,
	scoreConfigurationType: string,
	defaultValue?: number,
	defaultTiebreakValue?: number,

	/** Also asks for the last AC time (seconds) as tiebreakScore, in addition to the raw score */
	hasElapsedTiebreak?: boolean,
}

declare module 'solid-js' {
	// eslint-disable-next-line @typescript-eslint/no-namespace
	namespace JSX {
		interface Directives {
			tippy: {
				hidden?: boolean,
				disabled?: boolean,
				props?: {
					content?: string | null,
				},
			},
		}
	}
}

const ScoreRecordDialog = (props: Props) => {
	const [score, setScore] = createSignal<number>(props.defaultValue ?? 0);
	const [tiebreakScore, setTiebreakScore] = createSignal<number>(props.defaultTiebreakValue ?? 0);
	const [isSolved, setIsSolved] = createSignal<boolean>(props.defaultValue === props.maxRawScore);

	const handleClickSubmit = () => {
		props.onSubmit(score(), tiebreakScore());
	};

	return (
		<Dialog
			open={props.open}
			onClose={props.onClose}
			aria-labelledby="alert-dialog-title"
			aria-describedby="alert-dialog-description"
		>
			<DialogTitle id="alert-dialog-title">
				スコアを記録する
			</DialogTitle>
			<DialogContent>
				<DialogContentText id="alert-dialog-description">
					<p>{props.scoreInputNote}</p>
					<Switch>
						<Match when={props.scoreConfigurationType === 'timestamp'}>
							<Box>
								<FormControlLabel
									control={
										<Checkbox
											checked={isSolved()}
											onChange={(_event, checked) => {
												setIsSolved(checked);
												if (checked) {
													setScore(props.maxRawScore);
												} else {
													setScore(0);
													setTiebreakScore(0);
												}
											}}
										/>
									}
									label="解けた"
								/>
							</Box>
							<Show when={isSolved()}>
								<input
									class={styles.timestampInput}
									type="time"
									step="1"
									value={dayjs(tiebreakScore() || 0).format('HH:mm:ss')}
									onChange={(event) => {
										const time = event.currentTarget.value;
										const [hours, minutes, seconds] = time.split(':').map((component) => Number.parseInt(component));
										const timeData = dayjs().set('hours', hours).set('minutes', minutes).set('seconds', seconds);

										setTiebreakScore(timeData.valueOf());
									}}
								/>
							</Show>
						</Match>
						<Match when>
							<TextField
								label="Score"
								variant="standard"
								type="number"
								inputProps={{inputMode: 'numeric', pattern: '[0-9]*', max: props.maxRawScore, min: 0}}
								defaultValue={props.defaultValue}
								required
								value={score()}
								onChange={(event, value) => {
									setScore(Number.parseInt(value));
									if (!props.hasElapsedTiebreak) {
										setTiebreakScore(0);
									}
								}}
							/>
							<Show when={props.hasElapsedTiebreak}>
								<Stack direction="row" spacing={2} sx={{mt: 2}}>
									<TextField
										label="最終正解時間 (分)"
										variant="standard"
										type="number"
										inputProps={{inputMode: 'numeric', pattern: '[0-9]*', min: 0}}
										value={Math.floor(tiebreakScore() / 60)}
										onChange={(_event, value) => {
											setTiebreakScore((Number.parseInt(value) || 0) * 60 + tiebreakScore() % 60);
										}}
									/>
									<TextField
										label="(秒)"
										variant="standard"
										type="number"
										inputProps={{inputMode: 'numeric', pattern: '[0-9]*', min: 0, max: 59}}
										value={tiebreakScore() % 60}
										onChange={(_event, value) => {
											const seconds = Math.min(59, Math.max(0, Number.parseInt(value) || 0));
											setTiebreakScore(Math.floor(tiebreakScore() / 60) * 60 + seconds);
										}}
									/>
								</Stack>
							</Show>
						</Match>
					</Switch>
				</DialogContentText>
			</DialogContent>
			<DialogActions>
				<Button onClick={handleClickSubmit}>
					送信
				</Button>
			</DialogActions>
		</Dialog>
	);
};

const ResetDialog = (props: {open: boolean, onClose: () => void, onReset: (userId?: string) => void, isAdmin: boolean}) => {
	const [userId, setUserId] = createSignal('');

	const handleClickReset = () => {
		props.onReset(props.isAdmin && userId().trim() !== '' ? userId().trim() : undefined);
	};

	return (
		<Dialog
			open={props.open}
			onClose={props.onClose}
			aria-labelledby="alert-dialog-title"
			aria-describedby="alert-dialog-description"
		>
			<DialogTitle id="alert-dialog-title">
				進捗をリセットする
			</DialogTitle>
			<DialogContent>
				<DialogContentText id="alert-dialog-description">
					<p>進捗をリセットしますか？</p>
					<p>※この操作は一部のシステムテストコンテストと、競技の管理者のみ実行することができます。</p>
					<Show when={props.isAdmin}>
						<TextField
							label="対象のユーザーID (空欄なら自分)"
							size="small"
							fullWidth
							value={userId()}
							onChange={(_event, value) => setUserId(value)}
						/>
					</Show>
				</DialogContentText>
			</DialogContent>
			<DialogActions>
				<Button onClick={handleClickReset} color="error">
					リセット
				</Button>
			</DialogActions>
		</Dialog>
	);
};

const RuleCategoryChip = (props: {ruleRef: DocumentReference<Rule>}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const ruleData = useFirestore(doc(db, 'rules', props.ruleRef.id) as DocumentReference<Rule>);

	return (
		<Doc data={ruleData}>
			{(rule) => (
				<Chip
					label={rule.name}
					component={A}
					href={`/rules/${props.ruleRef.id}`}
					clickable
				/>
			)}
		</Doc>
	);
};

const ScoreDescriptionSection = (props: {game: Game}) => {
	let containerRef!: HTMLDivElement;

	createEffect(async () => {
		// @ts-expect-error: URL import
		// eslint-disable-next-line import/no-unresolved
		const {default: renderMathInElement} = await import('https://cdn.jsdelivr.net/npm/katex@0.16.10/dist/contrib/auto-render.mjs');
		renderMathInElement(containerRef, {
			delimiters: [
				{left: '$$', right: '$$', display: true},
				{left: '$', right: '$', display: false},
			],
		});
	});

	const descriptionHtml = createMemo(() => {
		const c = props.game.scoreConfiguration;
		const mp = props.game.maxPoint;

		if (c.type === 'score') {
			if (c.scoreWeight === 1) {
				return `<p>配点: ${mp}点満点</p><p>素点がそのまま獲得得点になります。</p>`;
			}
			return `<p>配点: ${mp}点満点</p><p>$$\\text{獲得得点} = \\min(${mp},\\ \\text{素点} \\times ${c.scoreWeight})$$</p>`;
		}

		if (c.type === 'max-ratio') {
			return `<p>配点: ${mp}点満点</p>
<p>参加者の中で最も高い素点を${mp}点としたときの点数が各参加者の獲得得点となります。</p>
<p>$$\\text{獲得得点} = \\frac{\\text{素点}}{\\text{最高素点}} \\times ${mp}$$</p>`;
		}

		if (c.type === 'timestamp') {
			return `<p>配点: ${mp}点満点</p>
<p>問題が解けた場合: $\\text{獲得得点} = ${mp} \\times ${c.attenuationFactor}^{\\text{順位}}$（順位は0-indexed）</p>
<p>問題が解けなかった場合: 0点</p>`;
		}

		const maxRankPoint = Math.round(mp * c.rankRatio);
		const maxScorePoint = mp - maxRankPoint;
		const rankDenominator = c.rankWeight === 1 ? '\\text{順位}' : `\\text{順位} + ${c.rankWeight - 1}`;

		if (c.type === 'log-score-and-rank') {
			return `<p>配点: 素点${maxScorePoint}点 + 順位点${maxRankPoint}点 = ${mp}点満点</p>
<p>この競技は素点が小さいほど上位になります。</p>
<p>$$\\text{素点点数} = ${maxScorePoint} \\times \\frac{${c.scoreWeight}}{\\log_{${c.logarithmBase}}\\left(\\frac{\\text{素点}}{${c.minRawScore}}\\right) + ${c.scoreWeight}}$$</p>
<p>$$\\text{順位点} = ${maxRankPoint} \\times \\frac{${c.rankWeight}}{${rankDenominator}}$$</p>
<p>（順位は1-indexed）</p>`;
		}

		if (c.rankRatio >= 1) {
			return `<p>配点: ${mp}点満点（順位点のみ）</p>
<p>$$\\text{獲得得点} = ${mp} \\times \\frac{${c.rankWeight}}{${rankDenominator}}$$</p>
<p>（順位は1-indexed）</p>`;
		}

		const scoreFormula = c.scoreWeight > 0
			? `<p>$$\\text{素点点数} = \\min(${maxScorePoint},\\ \\text{素点} \\times ${c.scoreWeight})$$</p>`
			: '';
		return `<p>配点: 素点${maxScorePoint}点 + 順位点${maxRankPoint}点 = ${mp}点満点</p>
${scoreFormula}<p>$$\\text{順位点} = ${maxRankPoint} \\times \\frac{${c.rankWeight}}{${rankDenominator}}$$</p>
<p>（順位は1-indexed）</p>`;
	});

	return (
		<div ref={containerRef} class="markdown">
			<h2>獲得得点の計算方法</h2>
			<div innerHTML={descriptionHtml()}/>
		</div>
	);
};

const AthlonGame = () => {
	const param = useParams<{id: string, ruleId: string}>();
	const athlonData = useAthlon(param.id);
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const storage = getStorage(app);
	const auth = getAuth(app);


	const [myScore, setMyScore] = createSignal<string>('N/A');
	const [scoreRecordDialogOpen, setScoreRecordDialogOpen] = createSignal<boolean>(false);
	const [resetDialogOpen, setResetDialogOpen] = createSignal<boolean>(false);

	const {gameData, ruleData} = useGameBySlug(param.id, () => param.ruleId);
	const authState = useAuth(auth);

	// 開始ボタンを押した人だけが参加できる競技 (duration が設定されている競技)
	const participation = useParticipation(() => gameData.data?.[0]?.id, () => gameData.data?.[0]);
	const usesParticipation = createMemo(() => typeof gameData.data?.[0]?.duration === 'number');

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	const scoreRecordErrorMessage = createMemo(() => {
		if (!gameData.data?.[0]?.isScoreUserEditable) {
			return 'この競技はスコアを手動入力できません';
		}

		if (!authState.data?.uid) {
			return 'ログインしてください';
		}

		if (usesParticipation() && !participation.loading()) {
			if (!participation.isStarted()) {
				return '競技を開始してから記録してください';
			}
			if (participation.isFinished()) {
				return '競技は終了しています';
			}
		}

		return null;
	});

	const isUserResettable = createMemo(() => gameData.data?.[0]?.isUserResettable === true);
	const isGameAdmin = createMemo(() => {
		const uid = authState.data?.uid;
		return Boolean(uid) && (gameData.data?.[0]?.admins?.includes(uid as string) ?? false);
	});

	// tahoiya: the registration phase starts before `publishAt`, so the arena can be opened beforehand
	// problem-solving, tsgbot-games-relay: game admins can preview the arena before publication
	const isLinkDisabled = (game: Game) => (
		Boolean(game.publishAt) && !isGamePublished(game, Date.now()) && game.rule.path !== 'gameRules/tahoiya' &&
		!((game.arena === 'problem-solving' || game.rule.path === 'gameRules/tsgbot-games-relay') && isGameAdmin())
	);

	// The run cannot be started before `publishAt`, except by game admins, nor after `endAt`
	const canShowParticipationGate = (game: Game) => {
		if (game.endAt && game.endAt.toMillis() <= now() && !participation.isStarted()) {
			return false;
		}
		return !game.publishAt || isGamePublished(game, now()) || isGameAdmin();
	};

	const scoreRecordTippyProps = createMemo(() => ({
		disabled: scoreRecordErrorMessage() === null,
		hidden: true,
		props: {
			content: scoreRecordErrorMessage(),
		},
	}));

	const isGameEnded = createMemo(() => {
		if (gameData.data?.[0]?.endAt) {
			return dayjs().isAfter(dayjs(gameData.data[0].endAt.toDate()));
		}

		return false;
	});

	// XXX: https://www.solidjs.com/guides/typescript#use___
	// eslint-disable-next-line @typescript-eslint/no-unused-expressions, no-constant-binary-expression
	false && tippy;

	return (
		<main>
			<Link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.10/dist/katex.min.css"/>
			<Doc data={athlonData}>
				{(athlon) => (
					<Doc data={ruleData}>
						{(rule) => (
							<PageTitle>[{athlon.name}] {rule.name}</PageTitle>
						)}
					</Doc>
				)}
			</Doc>
			<div class={styles.header}>
				<Container maxWidth="lg">
					<Breadcrumbs aria-label="breadcrumb" sx={{pt: 3, pb: 3}}>
						<LinkUi component={A} underline="hover" color="inherit" href="/athlons">
							Athlons
						</LinkUi>
						<Doc data={athlonData}>
							{(athlon) => (
								<LinkUi
									underline="hover"
									color="inherit"
									component={A}
									href={`/athlons/${athlon.id}`}
								>
									{athlon.name}
								</LinkUi>
							)}
						</Doc>
						<Doc data={ruleData}>
							{(rule) => (
								<Typography color="text.primary">{rule.name}</Typography>
							)}
						</Doc>
					</Breadcrumbs>
					<Doc data={ruleData}>
						{(rule) => {
							const iconData = useStorageBytes(ref(storage, `assets/icons/${rule.icon}.svg`));
							const textDecoder = new TextDecoder();

							return (
								<Grid
									container
									spacing={2}
									pb={2}
									justifyContent="center"
									alignItems="center"
									flexDirection="row-reverse"
								>
									<Grid item xs={6} md={4} class={styles.ruleIcon}>
										<Show when={iconData.data} keyed>
											{(data) => (
												<div style={{width: '100%', height: '100%'}} innerHTML={textDecoder.decode(data)}/>
											)}
										</Show>
									</Grid>
									<Grid item xs={12} md={8}>
										<Typography
											color="text.primary"
											variant="h3"
											component="h2"
											fontWeight="bold"
										>
											{rule.name}
										</Typography>
										<Typography
											color="text.primary"
											variant="body1"
											my={3}
										>
											{rule.description}
										</Typography>
										<Collection data={gameData}>
											{(game) => (
												<Show when={game.ruleCategories?.length > 0}>
													<Stack direction="row" flexWrap="wrap" gap={1} sx={{mt: 2, mb: 3}}>
														<For each={game.ruleCategories}>
															{(categoryRef) => (
																<RuleCategoryChip ruleRef={categoryRef}/>
															)}
														</For>
													</Stack>
												</Show>
											)}
										</Collection>
										<Stack direction="row" flexWrap="wrap" gap={1}>
											<Collection data={gameData}>
												{(game) => (
													<For each={game.links}>
														{(link) => (
															<Button
																size="large"
																variant={link.isMain ? 'contained' : 'outlined'}
																component="a"
																target="_blank"
																rel="noopener noreferer"
																href={link.url}
																disabled={isLinkDisabled(game)}
															>
																{link.label}
															</Button>
														)}
													</For>
												)}
											</Collection>
											<div use:tippy={scoreRecordTippyProps()}>
												<Button
													size="large"
													variant="contained"
													color="secondary"
													disabled={scoreRecordErrorMessage() !== null}
													onClick={() => setScoreRecordDialogOpen(true)}
												>
													スコアを記録する
												</Button>
											</div>
											{(isUserResettable() || isGameAdmin()) && (
												<Button
													size="large"
													variant="contained"
													color="error"
													onClick={() => setResetDialogOpen(true)}
												>
													進捗をリセットする
												</Button>
											)}
											<div
												use:tippy={{
													disabled: isGameEnded(),
													hidden: true,
													props: {
														content: '競技終了後のみ閲覧できます',
													},
												}}
											>
												<A href="./writeups">
													<Button
														size="large"
														variant="contained"
														color="info"
														disabled={!isGameEnded()}
														onClick={() => setScoreRecordDialogOpen(true)}
													>
														解説を見る
													</Button>
												</A>
											</div>
										</Stack>
										<Typography
											variant="body2"
											my={2}
										>
											Your score: {myScore()}
										</Typography>
										<Box sx={{mb: 3}} >
											<LinkUi component={A} href="./leaderboard">
												ランキングを表示する
											</LinkUi>
										</Box>
									</Grid>
								</Grid>
							);
						}}
					</Doc>
				</Container>
			</div>
			<Container maxWidth="lg">
				<Collection data={gameData}>
					{(game) => (
						<>
							<Doc data={athlonData}>
								{(athlon) => <AdventGameInfo athlon={athlon} game={game}/>}
							</Doc>
							<Show when={isWorkerRule(game.rule.path) && !isGameEnded()}>
								<WorkerStatusAlert/>
							</Show>
							<Show when={usesParticipation() && authState.data?.uid ? canShowParticipationGate(game) : null}>
								<ParticipationGate game={game} participation={participation}/>
							</Show>
							<MarkdownWithMath content={game.description}/>
							<ScoreDescriptionSection game={game}/>
						</>
					)}
				</Collection>
				<Collection data={gameData}>
					{(game) => {
						const uid = authState.data?.uid;
						if (!uid) {
							return null;
						}
						const scoreRef = doc(db, 'games', game.id, 'scores', uid) as DocumentReference<Score>;
						const scoreData = useFirestore(scoreRef);

						const functions = getFunctions();
						const resetGameSubmission = httpsCallable(functions, 'resetGameSubmission');

						const handleScoreSubmit = async (score: number, tiebreakScore: number) => {
							if (athlonData?.data?.id) {
								await setDoc(scoreRef, {
									athlon: doc(db, 'athlons', athlonData?.data?.id),
									rawScore: score,
									user: uid,
									tiebreakScore,
								});
							}
							setScoreRecordDialogOpen(false);
						};

						const handleReset = async (targetUserId?: string) => {
							await resetGameSubmission({
								gameId: game.id,
								...targetUserId === undefined ? {} : {userId: targetUserId},
							});

							// ローカルに保存された進捗は自分自身のリセットのときだけ消す
							if (targetUserId === undefined || targetUserId === uid) {
								if (game.rule.path === 'gameRules/typing-japanese') {
									resetTypingJapanese(game.id);
								}
								if (game.rule.path === 'gameRules/cnn-reversing') {
									resetCnnReversing(game.id);
								}
								if (game.rule.path === 'gameRules/listening-math') {
									resetListeningMath(game.id);
								}
							}

							setResetDialogOpen(false);
						};

						const handleCloseDialog = () => {
							setScoreRecordDialogOpen(false);
							setResetDialogOpen(false);
						};

						createEffect(() => {
							if (typeof scoreData.data?.rawScore === 'number') {
								setMyScore(scoreData.data.rawScore.toString());
							}
						});

						return (
							<>
								<Doc
									data={scoreData}
									fallback={
										<ScoreRecordDialog
											open={scoreRecordDialogOpen()}
											scoreInputNote={game.scoreInputNote}
											scoreConfigurationType={game.scoreConfiguration.type}
											maxRawScore={game.maxRawScore}
											hasElapsedTiebreak={game.rule.path === 'gameRules/atcoder'}
											onSubmit={handleScoreSubmit}
											onClose={handleCloseDialog}
										/>
									}
								>
									{(score) => (
										<ScoreRecordDialog
											open={scoreRecordDialogOpen()}
											scoreInputNote={game.scoreInputNote}
											scoreConfigurationType={game.scoreConfiguration.type}
											maxRawScore={game.maxRawScore}
											hasElapsedTiebreak={game.rule.path === 'gameRules/atcoder'}
											onSubmit={handleScoreSubmit}
											onClose={handleCloseDialog}
											defaultValue={score.rawScore}
											defaultTiebreakValue={score.tiebreakScore}
										/>
									)}
								</Doc>
								<ResetDialog
									open={resetDialogOpen()}
									onClose={handleCloseDialog}
									onReset={handleReset}
									isAdmin={isGameAdmin()}
								/>
							</>
						);
					}}
				</Collection>
			</Container>
		</main>
	);
};

export default AthlonGame;


