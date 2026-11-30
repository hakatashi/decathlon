import {A, useParams} from '@solidjs/router';
import {EmojiEvents} from '@suid/icons-material';
import {Typography, Container, List, ListItem, ListItemAvatar, Avatar, ListItemText, Button, Box} from '@suid/material';
import {collection, CollectionReference, doc, getFirestore, orderBy, query, where} from 'firebase/firestore';
import {floor} from 'remeda';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {For, JSX, Show} from 'solid-js';
import styles from './index.module.css';
import AdventCalendar from '~/components/AdventCalendar';
import Collection from '~/components/Collection';
import Doc from '~/components/Doc';
import MarkdownWithMath from '~/components/MarkdownWithMath';
import PageTitle from '~/components/PageTitle';
import RankingSummary from '~/components/RankingSummary';
import {getAthlonName, getGamePath} from '~/lib/const';
import type {Game, RankingEntry} from '~/lib/schema';
import useAthlon from '~/lib/useAthlon';

const Head = (props: {children: JSX.Element}) => (
	<Typography
		component="h2"
		textAlign="center"
		letterSpacing={30}
		fontSize={20}
		fontWeight="bold"
		mt={5}
		paddingInlineStart={5}
	>
		{props.children}
	</Typography>
);

const Home = () => {
	const param = useParams<{id: string}>();
	const athlonData = useAthlon(param.id);
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gamesData = useFirestore(
		query(
			collection(db, 'games') as CollectionReference<Game>,
			where('athlon', '==', doc(db, 'athlons', param.id)),
			orderBy('order'),
		),
	);
	const athlonRankingsData = useFirestore(
		query(
			collection(db, 'athlons', param.id, 'rankings') as CollectionReference<RankingEntry>,
			orderBy('rank'),
		),
	);

	return (
		<main class={styles.contest}>
			<Doc data={athlonData}>
				{(athlon) => (
					<PageTitle>{athlon.name}</PageTitle>
				)}
			</Doc>
			<div class={styles.athlonHeader}>
				<Doc data={athlonData}>
					{(athlon) => (
						<Typography variant="h1" style={{'font-size': '10vmin'}}>
							{athlon.name}
						</Typography>
					)}
				</Doc>
				<Show when={getAthlonName(gamesData?.data?.length)} keyed>
					{(athlonName) => (
						<Typography variant="h3" component="h2" class={styles.athlonName}>
							<For each={Array.from(athlonName)} >
								{(char) => (
									<span>{char}</span>
								)}
							</For>
						</Typography>
					)}
				</Show>
			</div>
			<Container maxWidth="md">
				<Doc data={athlonData}>
					{(athlon) => (
						<Show
							when={athlon.type === 'advent-calendar'}
							fallback={(
								<>
									<MarkdownWithMath content={athlon.description}/>
									<Head>
										競技一覧
									</Head>
									<List
										sx={{bgcolor: 'background.paper', m: '0 auto'}}
										style={{'max-width': '480px'}}
									>
										<Collection data={gamesData}>
											{(game, index) => {
												const ruleData = useFirestore(game.rule);

												return (
													<ListItem component={A} href={getGamePath(param.id, game)}>
														<ListItemAvatar>
															<Avatar>
																{index() + 1}
															</Avatar>
														</ListItemAvatar>
														<Doc data={ruleData}>
															{(rule) => (
																<ListItemText primary={rule.name} secondary={`${Number(floor(game.maxPoint * (game.weight ?? 1), 2).toFixed(2))}点`}/>
															)}
														</Doc>
													</ListItem>
												);
											}}
										</Collection>
									</List>
								</>
							)}
						>
							<Doc data={gamesData}>
								{(games) => <AdventCalendar athlonId={param.id} athlon={athlon} games={games}/>}
							</Doc>
							<Box mt={5}>
								<MarkdownWithMath content={athlon.description}/>
							</Box>
						</Show>
					)}
				</Doc>
				<Head>
					成績上位者
				</Head>
				<Doc data={athlonRankingsData}>
					{(athlonRankings) => (
						<RankingSummary users={athlonRankings.filter((r) => !r.referenceRecordId).map((rank) => rank.userId)}/>
					)}
				</Doc>
				<Box textAlign="center" my={3}>
					<Button size="large" variant="contained" component={A} href="./leaderboard">
						<EmojiEvents sx={{mr: 1}}/>
						ランキングをすべて表示する
					</Button>
				</Box>
			</Container>
		</main>
	);
};

export default Home;

