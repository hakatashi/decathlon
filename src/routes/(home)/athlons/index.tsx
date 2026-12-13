import {A} from '@solidjs/router';
import {Typography, Container, Divider, Stack} from '@suid/material';
import {collection, collectionGroup, CollectionReference, getFirestore, orderBy, Query, query} from 'firebase/firestore';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createMemo, For, Show} from 'solid-js';
import styles from './index.module.css';
import Collection from '~/components/Collection';
import Doc from '~/components/Doc';
import Username from '~/components/Username';
import {formatTimestamp} from '~/lib/date';
import type {Athlon, AthlonRanking} from '~/lib/schema';

const Athlons = () => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const athlonsData = useFirestore(query(
		collection(db, 'athlons') as CollectionReference<Athlon>,
		orderBy('startAt', 'desc'),
	));
	const athlonRankingsData = useFirestore(
		collectionGroup(db, 'rankings') as Query<AthlonRanking>,
	);

	return (
		<main>
			<Container maxWidth="xl">
				<Typography
					variant="h1"
					fontSize="min(15vmin, 96px)"
					textAlign="center"
					fontWeight="bold"
					letterSpacing={30}
					fontFamily="serif"
					mt={5}
					mb={15}
				>
					Athlons
				</Typography>
				<ul style={{padding: '0', 'text-align': 'center'}}>
					<Collection data={athlonsData}>
						{(athlon, i) => (
							<>
								<Show when={i() !== 0}>
									<Divider sx={{my: 10}}/>
								</Show>
								<A href={`/athlons/${athlon.id}`}>
									<Typography
										variant="h2"
										fontSize="min(10vmin, 64px)"
										textAlign="center"
									>
										{athlon.name}
									</Typography>
									<Typography
										variant="h5"
										component="h3"
										fontSize="min(5vmin, 32px)"
										textAlign="center"
									>
										{formatTimestamp(athlon.startAt)} - {formatTimestamp(athlon.endAt)}
									</Typography>
									<Doc data={athlonRankingsData}>
										{(athlonRankings) => {
											// The collection group also matches the weekly rankings, which are the only entries with `week`.
											// Doc runs its children untracked and the array proxy keeps its identity across snapshots,
											// so the derivation must be a memo to follow later snapshots (e.g. the server one after a cached one).
											const athlonRanking = createMemo(() => athlonRankings
												.filter((ranking) => ranking.athlonId === athlon.id)
												.filter((ranking) => ranking.week === undefined && !ranking.referenceRecordId)
												.sort((a, b) => a.rank - b.rank));

											return (
												<>
													<Stack
														direction="row"
														flexWrap="wrap"
														justifyContent="center"
														sx={{display: 'inline-flex', mt: 5}}
													>
														<For each={athlonRanking().slice(0, 5)}>
															{(rank, j) => (
																<Stack direction="row" px={1}>
																	<Show when={j() === 0}>
																		<img src="/images/crown-solid.svg" style={{width: '36px'}} alt=""/>
																	</Show>
																	<Show when={j() > 0}>
																		<div class={styles.rank}>{j() + 1}</div>
																	</Show>
																	<Username userId={rank.userId} size={48} noIcon sx={{ml: 1}}/>
																</Stack>
															)}
														</For>
													</Stack>
													<Typography
														variant="body2"
														component="p"
														textAlign="center"
													>
														参加者: {athlonRanking().length} 人
													</Typography>
												</>
											);
										}}
									</Doc>
								</A>
							</>
						)}
					</Collection>
				</ul>
			</Container>
		</main>
	);
};

export default Athlons;
